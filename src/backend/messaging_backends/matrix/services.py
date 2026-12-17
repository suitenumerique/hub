import copy
import datetime
import json
import logging
import re
from typing import Optional, Self, Tuple
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from lasuite.drf.models.choices import RoleChoices

from core.models import Group, GroupUserAccess

from hub.configuration import (
    MatrixHomeserverConfig,
    MessagingBackendConfig,
    MessagingBackendKind,
)
from messaging_backends.matrix.models import (
    MatrixRoom,
    MatrixRoomState,
    MatrixSyncState,
    MatrixUser,
)

from .client import MatrixClient, MatrixClientError

logger = logging.getLogger(__name__)


class MatrixServiceError(Exception):
    """A failure during Matrix service operations."""


def _check_invitees_same_homeserver(actor_mxid: str, invitees: list[str]) -> bool:
    """Enforce the selected external-guest policy against MXID domains."""
    actor_domain = actor_mxid.rsplit(":", 1)[-1]
    return not any(mxid.rsplit(":", 1)[-1] != actor_domain for mxid in invitees)


class MatrixService:
    """Service class for interacting with a Matrix homeserver."""

    @classmethod
    def from_homeserver_hrid(cls, hrid: str, *, backend_hrid: str | None = None) -> Self:
        """Create a MatrixService instance from a homeserver HRID."""
        matrix_backends = {
            backend.hrid: {
                homeserver.hrid: homeserver for homeserver in backend.matrix_homeservers
            }
            for backend in settings.MESSAGING_BACKEND_CONFIG
            if backend.kind is MessagingBackendKind.MATRIX
        }

        if backend_hrid is None and len(matrix_backends) >= 2:
            raise RuntimeError("Ambiguous Matrix messaging backend")

        if backend_hrid is None and len(matrix_backends) == 1:
            homeservers = list(matrix_backends.values())[0]
        else:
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

        return cls(homeserver_config)

    def __init__(self, homeserver_config: MatrixHomeserverConfig):
        self.config = homeserver_config
        self.client = MatrixClient(homeserver_config)

    def _get_user_matrix_identifier(
        self, user: settings.AUTH_USER_MODEL, user_access_token: str
    ):
        """Update or create a MatrixUser entry for the given Hub user."""
        try:
            mx_user = MatrixUser.objects.get(
                user=user, homeserver_hrid=self.config.hrid
            )
        except MatrixUser.DoesNotExist:
            mx_user = None

        if not mx_user or mx_user.updated_at < (
            timezone.now() - datetime.timedelta(days=7)
        ):
            user_matrix_identifier = self.client.whoami(user_access_token)

            mx_user, _updated = MatrixUser.objects.update_or_create(
                user=user,
                homeserver_hrid=self.config.hrid,
                defaults={
                    "matrix_identifier": user_matrix_identifier,
                },
            )

            logger.info(
                "user=%s, homeserver=%s, mx_user=%s, matrix_identifier=%s, action=matrix-updated-matrix-id",
                user.pk,
                self.config.hrid,
                mx_user.pk,
                user_matrix_identifier,
            )

        return mx_user.matrix_identifier

    def get_or_create_control_room(self) -> Tuple[str, bool]:
        """Ensure the control room exists and return its room ID."""
        control_room_alias_id = self.client.resolve_room_alias(
            self.config.control_room_alias,
        )

        if control_room_alias_id is None:
            creation_data = self.client.create_room(
                room_alias_name=self.config.control_room_alias_localpart,
                is_direct=False,
                creation_content={
                    "m.federate": False,
                    "type": "fr.gouv.lasuite.hub.control",
                },
                initial_state=[
                    {
                        "type": "m.room.join_rules",
                        "state_key": "",
                        "content": {"join_rule": "invite"},
                    },
                    {
                        "type": "m.room.history_visibility",
                        "state_key": "",
                        "content": {"history_visibility": "joined"},
                    },
                ],
                preset="private_chat",
            )

            return creation_data["room_id"], True

        return control_room_alias_id, False

    @transaction.atomic
    def create_room_for_group(  # noqa: PLR0913, PLR0917
        self,
        user: settings.AUTH_USER_MODEL,
        user_access_token: str,
        name: str,
        invitees: Optional[list[str]] = None,
        is_encrypted: bool = False,
        emoji: Optional[str] = None,
    ) -> Group:
        """
        Create a new Matrix room for a group and store it in the database.

        Steps:
        1. Validate the invitees against the external guest policy.
        2. Create the room on the Matrix homeserver with the specified parameters.
           The creator is the user.
           The room as a control room which only contains the bot, which makes
           the bot able to join without invitation.
        3. The bot joins the room.

        params:
            user: The Hub user creating the room.
            user_access_token: The access token of the Hub user for Matrix authentication.
            name: The name of the room to be created.
            invitees: A list of Matrix IDs to invite to the room.
        """
        user_matrix_identifier = self._get_user_matrix_identifier(
            user, user_access_token
        )


        # Create room
        initial_state = self._group_initial_state(
            emoji=emoji,
            is_encrypted=is_encrypted,
        )

        room_id = self.client.create_room(
            room_name=name,
            is_direct=False,
            creation_content={
                "m.federate": True,
                "type": "fr.gouv.lasuite.hub.group",
            },
            initial_state=initial_state,
            invite=invitees,
            power_level_content_override={
                "users": {
                    user_matrix_identifier: 100,
                    self.config.bot_mxid: 110,
                },
                "users_default": 0,
                "events_default": 0,
                "state_default": 100,
                "invite": 50,
                "kick": 50,
                "ban": 50,
                "redact": 50,
                "events": {
                    "m.room.name": 50,
                    "fr.gouv.lasuite.hub.group.metadata": 50,
                    # This is deliberately reachable by the level-75 owner so an
                    # upgrade made from any Matrix client reaches the AppService.
                    "m.room.tombstone": 75,
                },
            },
            preset="private_chat",
            topic=None,
            auth_user=user_matrix_identifier,
            auth_access_token=user_access_token,
        )["room_id"]

        # Make the bot join the room
        self.client.join(
            room_id,
            user_mxid=self.config.bot_mxid,
            user_access_token=self.config.access_token,
            via=[self.config.server_name],
        )

        # Store the group & room in the database
        group = Group.objects.create(  # XXX: manage privacy
            created_by=user,
            name=name,
            emoji=emoji,
        )
        MatrixRoom.objects.create(
            group=group,
            matrix_identifier=room_id,
            homeserver_hrid=self.config.hrid,
            state=MatrixRoomState.ACTIVE,
        )

        GroupUserAccess.objects.create(
            group=group,
            user=user,
            role=RoleChoices.ADMIN,
        )

        # Other objects (invitees) will be added by /sync when they accept invitation.
        return group

    def _group_initial_state(
        self,
        *,
        emoji: Optional[str],
        is_encrypted: bool,
    ) -> list[dict]:
        """Build the initial room state for a Hub group room."""
        control_room_id = self.client.resolve_room_alias(
            self.config.control_room_alias
        )
        if not control_room_id:
            # control room is missing, need to run the dedicated management command to create it
            raise MatrixServiceError(
                "Control room alias %s is not set for this homeserver: %s.",
                self.config.control_room_alias,
                self.config.hrid,
            )

        initial_state = [
            {
                "type": "fr.gouv.lasuite.hub.group.metadata",
                "state_key": "",
                "content": {
                    "emoji": emoji,
                },
            },
            {
                "type": "m.room.join_rules",
                "state_key": "",
                "content": {
                    "join_rule": "restricted",
                    "allow": [
                        {
                            "type": "m.room_membership",
                            "room_id": control_room_id,
                        }
                    ],
                },
            },
            {
                "type": "m.room.history_visibility",
                "state_key": "",
                "content": {"history_visibility": "shared"},
            },
        ]
        if is_encrypted:
            initial_state.append(
                {
                    "type": "m.room.encryption",
                    "state_key": "",
                    "content": {"algorithm": "m.megolm.v1.aes-sha2"},
                }
            )
        return initial_state

    def _state_event(self, state: list, event_type: str) -> dict:
        """Return one complete empty-key state event from a room state list."""
        return next(
            (
                event
                for event in state
                if event.get("type") == event_type and event.get("state_key", "") == ""
            ),
            {},
        )

    def _state_by_type(self, state: list, event_type: str) -> dict:
        """Return the content of one empty-key state event from a room state list."""
        return self._state_event(state, event_type).get("content", {})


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
