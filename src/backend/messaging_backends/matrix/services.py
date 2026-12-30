import enum
import logging
from typing import Optional, Self, Tuple

from django.conf import settings
from django.db import transaction

from core.matrix.api.client import MatrixClient, RoomVisibility
from core.matrix.api.models import Address
from core.matrix.specification import (
    Identifier,
    RoomIdentifier,
    ThirdPartyIdentifierMedium,
)
from core.models import User, WorkGroup

from hub.configuration import (
    MatrixHomeserverConfig,
    MessagingBackendKind,
)
from messaging_backends.matrix.models import (
    MatrixRoom,
    MatrixSyncState,
    MatrixUser,
    RoomKind,
)
from messaging_backends.matrix.state import RoomState, RoomStateDiffer

logger = logging.getLogger(__name__)


class PowerLevel(enum.IntEnum):
    NONE = 0
    MEMBER = 10
    ADMIN = 100
    SUPERADMIN = 150


class MatrixServiceError(Exception):
    """A failure during Matrix service operations."""


def _check_invitees_same_homeserver(actor_mxid: str, invitees: list[str]) -> bool:
    """Enforce the selected external-guest policy against MXID domains."""
    actor_domain = actor_mxid.rsplit(":", 1)[-1]
    return not any(mxid.rsplit(":", 1)[-1] != actor_domain for mxid in invitees)


class MatrixService:
    """Service class for interacting with a Matrix homeserver."""

    @classmethod
    def from_hrid(cls, hrid: str, *, backend_hrid: str | None = None) -> Self:
        """Create a MatrixService instance from a homeserver HRID."""
        matrix_backends = {
            backend.hrid: {
                homeserver.hrid: homeserver for homeserver in backend.matrix_homeservers
            }
            for backend in settings.MESSAGING_BACKEND_CONFIG
            if backend.kind is MessagingBackendKind.MATRIX
        }
        if backend_hrid is None and len(matrix_backends) == 1:
            backend_hrid = list(matrix_backends.keys())[0]

        try:
            homeservers = matrix_backends[backend_hrid]
        except KeyError:
            raise ValueError(
                f"Matrix messaging backend {backend_hrid!r} doesn't exists"
            ) from None

        try:
            homeserver_config = homeservers[hrid]
        except KeyError:
            raise ValueError(
                f"Matrix homeserver {hrid!r} for backend {backend_hrid!r} doesn't exists"
            ) from None

        return cls(backend_hrid, homeserver_config)

    def __init__(self, backend_hrid, homeserver_config: MatrixHomeserverConfig):
        self.backend_hrid = backend_hrid
        self.config = homeserver_config
        self.client = MatrixClient(homeserver_config)

    def reconcile(self, workgroups: list[WorkGroup]):
        for workgroup in workgroups:
            matrix_workgroup = self.reconcile_workgroup(workgroup)

    def _build_room_initial_state(self, workgroup: MatrixRoom) -> list[dict]:
        """Build the initial room state for a Hub group room."""

        initial_state = [
            {
                "type": "fr.gouv.numerique.lasuite.workgroup.metadata",
                "state_key": "",
                "content": {
                    "emoji": workgroup.emoji,
                },
            },
            {
                "type": "m.room.join_rules",
                "state_key": "",
                "content": {
                    "join_rule": "invite",
                },
            },
            {
                "type": "m.room.history_visibility",
                "state_key": "",
                "content": {"history_visibility": "shared"},
            },
        ]
        # TODO: Decide if we want to encrypt (or not) by default or if it's based on user choice.
        # if workgroup.is_encrypted:
        #     initial_state.append(
        #         {
        #             "type": "m.room.encryption",
        #             "state_key": "",
        #             "content": {
        #                 # Default taken from https://spec.matrix.org/v1.20/client-server-api/#mroomencryption
        #                 "algorithm": "m.megolm.v1.aes-sha2",
        #                 "rotation_period_ms": 604800000,
        #                 "rotation_period_msgs": 100
        #             },
        #         }
        #     )
        return initial_state

    # def _create_room(self, workgroup: MatrixRoom) -> str:
    #     response = self.client.create_room(
    #         creation_content={
    #             "m.federate": True,
    #             "type": "fr.gouv.numerique.lasuite.workgroup",
    #         },
    #         initial_state=self._build_room_initial_state(workgroup),
    #         is_direct=False,
    #         room_name=workgroup.name,
    #         power_level_content_override={
    #             "users": {
    #                 # FIXME: Compatibility for v1-v11 room,
    #                 #  in v12 room the creator is given infinite PL and cannot be specified.
    #                 # self.config.bot_mxid: PowerLevel.SUPERADMIN,
    #             },
    #             # No PL by default, everyone will be listed in "users" based on `WorkGroupUserAccess.role`.
    #             "users_default": PowerLevel.NONE,
    #             "events_default": PowerLevel.MEMBER,
    #             "state_default": PowerLevel.ADMIN,  # TODO: Should we set it to SUPERADMIN then allow on case-by-case?
    #             # TODO: Check if those actions are reserved for ADMIN or could be delegated
    #             "invite": PowerLevel.ADMIN,
    #             "kick": PowerLevel.ADMIN,
    #             "ban": PowerLevel.ADMIN,
    #             "redact": PowerLevel.ADMIN,
    #             "events": {
    #                 "m.room.name": PowerLevel.ADMIN,  # TODO: Probably not required because of "state_default"
    #                 # This is deliberately reachable by the level-75 owner so an
    #                 # upgrade made from any Matrix client reaches the AppService.
    #                 # FIXME: Not sure about the comment, we probably don't want people to tombstone a room,
    #                 #  especially since in v12 a room creator (so the user sending the tombstone) get infinite PL.
    #                 "m.room.tombstone": PowerLevel.SUPERADMIN,
    #                 "fr.gouv.numerique.lasuite.workgroup.metadata": PowerLevel.ADMIN,
    #             },
    #         },
    #         preset="private_chat",
    #         room_version="12",  # TODO: Check it works in all envs
    #         topic=None,
    #         visibility=RoomVisibility.PRIVATE,
    #     )
    #     return response["room_id"]

    def _create_bare_room(self) -> RoomIdentifier:
        return self.client.create_room(
            creation_content={
                "type": RoomKind.LASUITE_WORKGROUP.value,
            },
            is_direct=False,
            preset="private_chat",
            room_version="12",  # TODO: Check it works in all envs
            topic=None,
            visibility=RoomVisibility.PRIVATE,
        )

    def reconcile_workgroup(
        self, workgroup: WorkGroup
    ) -> tuple[MatrixRoom, list[MatrixUser]]:
        # Get the Matrix Room, or create it
        room, _ = (
            MatrixRoom.objects.select_related("workgroup")
            .prefetch_related("workgroup__members")
            .get_or_create(
                backend_hrid=self.backend_hrid,
                workgroup=workgroup,
                defaults={"matrix_identifier": self._create_bare_room},
            )
        )
        # We need the members' Matrix User ID to compute the wanted state
        members = self.reconcile_users(room.workgroup.members.all())

        current_state = RoomState.from_state_events(
            self.client.room_state(Identifier(room.matrix_identifier))
        )
        wanted_state = RoomState.from_database(room, members)
        if current_state != wanted_state:
            differ = RoomStateDiffer(room, self.client, current_state, wanted_state)
            differ.bring_to_state(
                extra_members={self.config.application_service_bot_mxid}
            )

        return room, members

    # def _get_user_matrix_identifier(
    #     self, user: settings.AUTH_USER_MODEL, user_access_token: str
    # ):
    #     """Update or create a MatrixUser entry for the given Hub user."""
    #     try:
    #         mx_user = MatrixUser.objects.get(user=user, backend_hrid=self.config.hrid)
    #     except MatrixUser.DoesNotExist:
    #         mx_user = None
    #
    #     if not mx_user or mx_user.updated_at < (
    #         timezone.now() - datetime.timedelta(days=7)
    #     ):
    #         user_matrix_identifier = self.client.whoami(user_access_token)
    #
    #         mx_user, _updated = MatrixUser.objects.update_or_create(
    #             user=user,
    #             backend_hrid=self.config.hrid,
    #             defaults={
    #                 "matrix_identifier": user_matrix_identifier,
    #             },
    #         )
    #
    #         logger.info(
    #             "user=%s, homeserver=%s, mx_user=%s, matrix_identifier=%s, action=matrix-updated-matrix-id",
    #             user.pk,
    #             self.config.hrid,
    #             mx_user.pk,
    #             user_matrix_identifier,
    #         )
    #
    #     return mx_user.matrix_identifier

    def reconcile_users(self, users: list[User]) -> list[MatrixUser]:
        matrix_users = set(
            MatrixUser.objects.select_related("user").filter(user__in=users)
        )
        already_reconciled = {mu.user for mu in matrix_users}

        if to_reconcile := set(users) - already_reconciled:
            users_by_address = {
                Address(
                    medium=ThirdPartyIdentifierMedium.EMAIL, address=user.email
                ): user
                for user in to_reconcile
            }
            lookups = self.client.lookup(addresses=list(users_by_address.keys()))
            reconciled = {
                MatrixUser.objects.create(
                    backend_hrid=self.backend_hrid,
                    user=users_by_address[address],
                    matrix_identifier=matrix_id,
                )
                for address, matrix_id in lookups.items()
                if matrix_id is not None
            }
        else:
            reconciled = set()

        return list(matrix_users | reconciled)

    # def get_or_create_control_room(self) -> Tuple[str, bool]:
    #     """Ensure the control room exists and return its room ID."""
    #     control_room_alias_id = self.client.resolve_room_alias(
    #         self.config.control_room_alias,
    #     )
    #
    #     if control_room_alias_id is None:
    #         creation_data = self.client.create_room(
    #             room_alias_name=self.config.control_room_alias_localpart,
    #             is_direct=False,
    #             creation_content={
    #                 "m.federate": False,
    #                 "type": "fr.gouv.lasuite.hub.control",
    #             },
    #             initial_state=[
    #                 {
    #                     "type": "m.room.join_rules",
    #                     "state_key": "",
    #                     "content": {"join_rule": "invite"},
    #                 },
    #                 {
    #                     "type": "m.room.history_visibility",
    #                     "state_key": "",
    #                     "content": {"history_visibility": "joined"},
    #                 },
    #             ],
    #             preset="private_chat",
    #         )
    #
    #         return creation_data["room_id"], True
    #
    #     return control_room_alias_id, False

    # def create_room_for_group(
    #     self,
    #     user: settings.AUTH_USER_MODEL,
    #     name: str,
    #     invitees: Optional[list[str]] = None,
    #     is_encrypted: bool = False,
    #     emoji: Optional[str] = None,
    # ) -> WorkGroup:
    #     """
    #     Create a new Matrix room for a group and store it in the database.
    #
    #     Steps:
    #     1. Validate the invitees against the external guest policy.
    #     2. Create the room on the Matrix homeserver with the specified parameters.
    #        The creator is the user.
    #        The room as a control room which only contains the bot, which makes
    #        the bot able to join without invitation.
    #     3. The bot joins the room.
    #
    #     params:
    #         user: The Hub user creating the room.
    #         name: The name of the room to be created.
    #         invitees: A list of Matrix IDs to invite to the room.
    #     """
    #     user_matrix_identifier = user.matrix_user.matrix_identifier
    #
    #     # Create room
    #     initial_state = self._group_initial_state(
    #         emoji=emoji,
    #         is_encrypted=is_encrypted,
    #     )
    #
    #     room_id = self.client.create_room(
    #         room_name=name,
    #         is_direct=False,
    #         creation_content={
    #             "m.federate": True,
    #             "type": "fr.gouv.lasuite.hub.group",
    #         },
    #         initial_state=initial_state,
    #         invite=invitees,
    #         power_level_content_override={
    #             "users": {
    #                 user_matrix_identifier: 100,
    #                 self.config.bot_mxid: 110,
    #             },
    #             "users_default": 0,
    #             "events_default": 0,
    #             "state_default": 100,
    #             "invite": 50,
    #             "kick": 50,
    #             "ban": 50,
    #             "redact": 50,
    #             "events": {
    #                 "m.room.name": 50,
    #                 "fr.gouv.lasuite.hub.group.metadata": 50,
    #                 # This is deliberately reachable by the level-75 owner so an
    #                 # upgrade made from any Matrix client reaches the AppService.
    #                 "m.room.tombstone": 75,
    #             },
    #         },
    #         preset="private_chat",
    #         topic=None,
    #         auth_user=user_matrix_identifier,
    #         # auth_access_token="mat_rPMpfcmND7tMTqAf8X20PmBHwfevpN_0YcaHN",
    #         # auth_user=self.config.bot_mxid,
    #         auth_access_token=self.config.access_token,
    #     )["room_id"]
    #
    #     # Make the bot join the room
    #     self.client.join(
    #         room_id,
    #         user_mxid=self.config.bot_mxid,
    #         user_access_token=self.config.access_token,
    #         via=[self.config.server_name],
    #     )
    #
    #     MatrixRoom.objects.create(
    #         group=group,
    #         matrix_identifier=room_id,
    #         backend_hrid=self.config.hrid,
    #     )
    #
    #     return group
    #
    # def _group_initial_state(
    #     self,
    #     *,
    #     emoji: Optional[str],
    #     is_encrypted: bool,
    # ) -> list[dict]:
    #     """Build the initial room state for a Hub group room."""
    #     control_room_id = self.client.resolve_room_alias(self.config.control_room_alias)
    #     if not control_room_id:
    #         # control room is missing, need to run the dedicated management command to create it
    #         raise MatrixServiceError(
    #             "Control room alias %s is not set for this homeserver: %s.",
    #             self.config.control_room_alias,
    #             self.config.hrid,
    #         )
    #
    #     initial_state = [
    #         {
    #             "type": "fr.gouv.lasuite.hub.group.metadata",
    #             "state_key": "",
    #             "content": {
    #                 "emoji": emoji,
    #             },
    #         },
    #         {
    #             "type": "m.room.join_rules",
    #             "state_key": "",
    #             "content": {
    #                 "join_rule": "restricted",
    #                 "allow": [
    #                     {
    #                         "type": "m.room_membership",
    #                         "room_id": control_room_id,
    #                     }
    #                 ],
    #             },
    #         },
    #         {
    #             "type": "m.room.history_visibility",
    #             "state_key": "",
    #             "content": {"history_visibility": "shared"},
    #         },
    #     ]
    #     if is_encrypted:
    #         initial_state.append(
    #             {
    #                 "type": "m.room.encryption",
    #                 "state_key": "",
    #                 "content": {"algorithm": "m.megolm.v1.aes-sha2"},
    #             }
    #         )
    #     return initial_state

    @transaction.atomic
    def sync(self, since: Optional[str] = None):
        """Fetch the next sync batch for one homeserver and return the ``next_batch`` token.

        This method is a wrapper around :class:`MatrixClient.sync_next_batch` and can be
        extended to include additional logic for processing the sync data.

        params:
            since: The token to start syncing from.
                If None, the last known token from the database will be used.
                If "", a full sync will be performed.
        """

        # Manage last sync token from the database
        try:
            # Lock the row for this homeserver to prevent race conditions in concurrent syncs
            # (which should not happen in a single worker, but just in case)
            sync_state = MatrixSyncState.objects.select_for_update().get(
                homeserver_hrid=self.config.hrid
            )
        except MatrixSyncState.DoesNotExist:
            sync_state = None

        if since is None and sync_state:
            since = sync_state.last_sync_token

        sync_data = self.client.sync_next_batch(since=since)

        logger.info(
            "homeserver=%s, last_sync_token=%s, next_sync_token=%s, action=matrix-sync",
            self.config.hrid,
            since,
            sync_data,
        )

        # Process data
        # TODO: Implement data processing logic
        # TODO: - Add user who accepted invitation to the Group object
        # TODO: - Update MatrixRoom (existing one if state changed, create new one) for Group

        # Update last sync token in the database
        if sync_state is None:
            sync_state = MatrixSyncState(homeserver_hrid=self.config.hrid)
        sync_state.last_sync_token = sync_data["next_batch"]
        sync_state.save()


class ProvisioningService(MatrixService):
    """Service class for provisioning purposes."""

    def provision_hub_bot_user(self) -> Tuple[str, bool]:
        """Provision a Matrix account for the Hub bot user and return their Matrix ID."""
        return self.client.create_account(self.config.bot_localpart)
