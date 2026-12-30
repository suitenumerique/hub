import base64
import enum
import hashlib
import logging
import string.templatelib
import urllib.parse
from typing import Optional

import httpx2
from pydantic import TypeAdapter

from core.matrix.api.models import (
    Address,
    ClientEvent,
    IdentityHashDetailResponse,
    IdentityLookupRequest,
    IdentityLookupResponse,
)
from core.matrix.specification import (
    EventIdentifier,
    EventKind,
    Identifier,
    RoomIdentifier,
    UserIdentifier,
)

from hub.configuration import MatrixHomeserverConfig

logger = logging.getLogger(__name__)

# Filter sent with every /sync request: we only care about the room state
# events that let the Hub follow the room lifecycle (creation, membership,
# power levels, naming and tombstones). Timeline, ephemeral and account data
# are deliberately emptied to keep the sync payload light.
SYNC_FILTER = {
    "room": {
        "state": {
            "types": [
                "m.room.create",
                "m.room.member",
                "m.room.power_levels",
                "m.room.name",
                "m.room.canonical_alias",
                "m.room.tombstone",
            ]
        },
        "timeline": {"limit": 0},
        "ephemeral": {"types": []},
        "account_data": {"types": []},
    },
    "presence": {"types": []},
    "account_data": {"types": []},
    "to_device": {"types": []},
}


class RoomVisibility:
    """Matrix room visibility options."""

    PUBLIC = "public"
    PRIVATE = "private"


class MatrixClientError(Exception):
    """A failure while talking to the Matrix homeserver."""


class MatrixRoomCreateError(MatrixClientError):
    """A failure while creating a room on the Matrix homeserver."""


class MatrixSyncError(MatrixClientError):
    """A failure while syncing with the Matrix homeserver."""


class MatrixClient:
    """Client class for interacting with a Matrix homeserver."""

    def __init__(self, homeserver_config: MatrixHomeserverConfig):
        self.homeserver_config = homeserver_config
        self.http_client = httpx2.Client(
            base_url=self.homeserver_config.url,
            headers={"Authorization": f"Bearer {self.homeserver_config.access_token}"},
            timeout=self.homeserver_config.timeout,
        )

    def _request(
        self, method: str, url: string.templatelib.Template | str, **kwargs
    ) -> httpx2.Response:
        quoted_url = url if isinstance(url, str) else self.quote_path_params(url)
        try:
            return self.http_client.request(
                method=method, url=quoted_url, **kwargs
            ).raise_for_status()
        except httpx2.HTTPStatusError as e:
            logger.error(
                f"Matrix API error: method={e.request.method} url={e.request.url} status_code={e.response.status_code} error={e.response.json()}"
            )
            raise e

    @staticmethod
    def quote_path_params(path: string.templatelib.Template) -> str:
        quoted_parts = []
        for part in path:
            match part:
                case str(text):
                    quoted_parts.append(text)
                case string.templatelib.Interpolation(value, _, _, _):
                    if isinstance(value, enum.Enum):
                        value = str(value.value)
                    elif isinstance(value, Identifier):
                        value = str(value)
                    quoted_parts.append(urllib.parse.quote(value, safe=""))
        return "".join(quoted_parts)

    def create_room(  # noqa: PLR0913, PLR0917
        self,
        room_alias_name: Optional[str] = None,
        room_name: Optional[str] = None,
        is_direct: bool = False,
        creation_content: Optional[dict] = None,
        initial_state: Optional[list] = None,
        invite: Optional[list] = None,
        power_level_content_override: Optional[dict] = None,
        preset: Optional[str] = None,
        room_version: Optional[str] = None,
        topic: Optional[str] = None,
        visibility: Optional[str] = None,
    ) -> RoomIdentifier:
        """
        Create a new room on the Matrix homeserver, as Hub bot user.

        creation_content, CreationContent:
            Extra keys, such as m.federate, to be added to the content of the m.room.create event.
            The server will overwrite the following keys: creator, room_version.
            Future versions of the specification may allow the server to overwrite other keys.

            When using the trusted_private_chat preset, the server SHOULD combine
            additional_creators specified here and the invite array into the eventual
            m.room.create event’s additional_creators, deduplicating between the two parameters.

        initial_state, StateEvent:
            A list of state events to set in the new room.
            This allows the user to override the default state events set in the new room.
            The expected format of the state events are an object with type, state_key
            and content keys set.

            Takes precedence over events set by preset, but gets overridden by name and topic keys.

        invite, User ID:
            A list of user IDs to invite to the room.
            This will tell the server to invite everyone in the list to the newly created room.

        invite_3pid, Invite3pid:
            A list of objects representing third-party IDs to invite into the room.
            Not implemented yet.

        is_direct, boolean:
            This flag makes the server set the is_direct flag on the m.room.member
            events sent to the users in invite and invite_3pid.

        name, string:
            If this is included, an m.room.name event will be sent into the room to indicate
            the name for the room. This overwrites any m.room.name event in initial_state.

        power_level_content_override, Power Level Event Content:
            The power level content to override in the default power level event.
            This object is applied on top of the generated m.room.power_levels event
            content prior to it being sent to the room. Defaults to overriding nothing.

        preset, string:
            Convenience parameter for setting various default state events based on a preset.

            If unspecified, the server should use the visibility to determine which preset to use.
            A visibility of public equates to a preset of public_chat and private visibility
            equates to a preset of private_chat.

            One of: [private_chat, public_chat, trusted_private_chat].

        room_alias_name, string:
            The desired room alias local part. If this is included, a room alias will be created
            and mapped to the newly created room. The alias will belong on the same homeserver
            which created the room. For example, if this was set to “foo” and sent to the
            homeserver “example.com” the complete room alias would be #foo:example.com.

            The complete room alias will become the canonical alias for the room and an
            m.room.canonical_alias event will be sent into the room.

        room_version, string:
            The room version to set for the room. If not provided, the homeserver
            is to use its configured default. If provided, the homeserver will
            return a 400 error with the errcode M_UNSUPPORTED_ROOM_VERSION if it
            does not support the room version.

        topic, string:
            If this is included, an m.room.topic event with a text/plain mimetype
            will be sent into the room to indicate the topic for the room.
            This overwrites any m.room.topic event in initial_state.

        visibility, string:
            The room’s visibility in the server’s published room directory.
            Defaults to private.

            One of: [public, private].
        """

        payload = {
            "creation_content": creation_content or {},
            "initial_state": initial_state or [],
            "invite": invite or [],
            "preset": preset or "private_chat",
            "is_direct": is_direct,
            "visibility": visibility or RoomVisibility.PRIVATE,
        }
        if room_name:
            payload["name"] = room_name
        if room_alias_name:
            payload["room_alias_name"] = room_alias_name
        if room_version:
            payload["room_version"] = room_version
        if power_level_content_override:
            payload["power_level_content_override"] = power_level_content_override
        if topic:
            payload["topic"] = topic

        return RoomIdentifier.parse(
            self._request(
                "POST",
                "/_matrix/client/v3/createRoom",
                json=payload,
                headers={
                    "Authorization": f"Bearer {self.homeserver_config.access_token}"
                },
                timeout=self.homeserver_config.timeout,
            ).json()["room_id"]
        )

    # def resolve_room_alias(self, room_alias: str) -> Optional[str]:
    #     """Resolve a local room alias to its opaque Matrix room id."""
    #     encoded = quote(room_alias, safe="")
    #     url = self.get_url(f"/_matrix/client/v3/directory/room/{encoded}")
    #     try:
    #         response = requests.get(
    #             url,
    #             headers={
    #                 "Authorization": f"Bearer {self.homeserver_config.access_token}"
    #             },
    #             timeout=self.homeserver_config.timeout,
    #         )
    #     except requests.RequestException as error:
    #         raise MatrixClientError(
    #             f"Matrix homeserver unreachable ({self.homeserver_config.hrid}): {error}"
    #         ) from error
    #
    #     if not response.ok:
    #         if response.status_code != 404:
    #             raise MatrixClientError(
    #                 f"Matrix /directory/room failed ({self.homeserver_config.hrid}): "
    #                 f"{response.status_code} {response.text[:200]}"
    #             )
    #         return None
    #
    #     try:
    #         return response.json()["room_id"]
    #     except (json.decoder.JSONDecodeError, KeyError) as error:
    #         raise MatrixClientError(
    #             f"Matrix /directory/room returned invalid response ({self.homeserver_config.hrid}): {error}"
    #         ) from error

    def room_state(self, room_id: RoomIdentifier) -> list[ClientEvent]:
        """Read the current room state."""
        response = self._request(
            "GET",
            t"/_matrix/client/v3/rooms/{room_id}/state",
            headers={
                "Authorization": f"Bearer {self.homeserver_config.access_token}",
            },
            timeout=self.homeserver_config.timeout,
        )
        return TypeAdapter(list[ClientEvent]).validate_json(response.content)

    def room_state_event_put(
        self,
        room_id: RoomIdentifier,
        event_type: EventKind,
        state_key: str,
        *,
        content: dict,
    ) -> EventIdentifier:
        return EventIdentifier(
            self._request(
                "PUT",
                t"/_matrix/client/v3/rooms/{room_id}/state/{event_type}/{state_key}",
                json=content,
            )
            .raise_for_status()
            .json()["event_id"]
        )

    def invite(self, room_id: RoomIdentifier, user_id: UserIdentifier, reason=""):
        response = self._request(
            "POST",
            t"/_matrix/client/v3/rooms/{room_id}/invite",
            json={
                "user_id": str(user_id),
                "reason": reason,
            },
        )

    def kick(self, room_id: RoomIdentifier, user_id: UserIdentifier, reason=""):
        self._request(
            "POST",
            t"/_matrix/client/v3/rooms/{room_id}/kick",
            json={
                "user_id": str(user_id),
                "reason": reason,
            },
        )

    def lookup(self, addresses: list[Address]) -> dict[Address, UserIdentifier | None]:
        # FIXME: Call /.well-known/matrix/client for `m.identity_server`

        response = self._request(
            "GET",
            "/_matrix/identity/v2/hash_details",
            headers={
                "Authorization": f"Bearer {self.homeserver_config.access_token}",
            },
            timeout=self.homeserver_config.timeout,
        )
        hash_detail = IdentityHashDetailResponse.model_validate_json(response.content)

        addresses_by_hashes = {
            base64.urlsafe_b64encode(
                hashlib.sha256(
                    " ".join(
                        [
                            address.address,
                            address.medium.value,
                            hash_detail.lookup_pepper,
                        ]
                    )
                    .strip()
                    .encode(),
                ).digest(),
                # padded=False,  # FIXME: Python 3.15
            )
            .rstrip(b"=")  # FIXME: Python 3.15
            .decode(): address
            for address in addresses
        }

        response = self._request(
            "POST",
            "/_matrix/identity/v2/lookup",
            json=IdentityLookupRequest(
                addresses=list(addresses_by_hashes.keys()),
                algorithm="sha256",  # sha256 MUST be supported and is the preferred algorithm for lookups.
                pepper=hash_detail.lookup_pepper,
            ).model_dump_json(),
            headers={
                "Authorization": f"Bearer {self.homeserver_config.access_token}",
            },
            timeout=self.homeserver_config.timeout,
        )
        lookup_response = IdentityLookupResponse.model_validate_json(response.content)

        return {
            address: lookup_response.mappings.get(address_hash)
            for address_hash, address in addresses_by_hashes.items()
        }

    # def create_account(self, username: str) -> Tuple[str, bool]:
    #     """
    #     Register for an account on this homeserver.
    #     """
    #     try:
    #         response = requests.post(
    #             self.get_url("/_matrix/client/v3/register"),
    #             params={"user_id": self.homeserver_config.application_service_bot_mxid},
    #             json={"type": "m.login.application_service", "username": username},
    #             headers={
    #                 "Authorization": f"Bearer {self.homeserver_config.access_token}",
    #                 "Content-Type": "application/json",
    #             },
    #             timeout=self.homeserver_config.timeout,
    #         )
    #     except requests.RequestException as error:
    #         raise MatrixClientError(
    #             f"Matrix homeserver unreachable ({self.homeserver_config.hrid}): {error}"
    #         ) from error
    #
    #     if not response.ok:
    #         if response.status_code == 400:
    #             error_data = response.json()
    #             if error_data.get("errcode") == "M_USER_IN_USE":
    #                 logger.warning(
    #                     "Matrix /register failed (%s): user %s already in use",
    #                     self.homeserver_config.hrid,
    #                     username,
    #                 )
    #                 return f"@{username}:{self.homeserver_config.server_name}", False
    #         raise MatrixClientError(
    #             f"Matrix /register failed ({self.homeserver_config.hrid}): "
    #             f"{response.status_code} {response.text[:200]}"
    #         )
    #
    #     return response.json()["user_id"], True
    #
    # def sync_next_batch(self, since: Optional[str] = None):
    #     """Fetch the next sync batch for one homeserver and return the ``next_batch`` token.
    #
    #     ``self.homeserver_config`` is one entry of
    #     ``settings.MESSAGING_BACKEND_CONFIG[*].matrix_homeservers``.
    #     The request blocks server-side (long-polling) up to
    #     ``self.homeserver_config.sync_timeout`` seconds and returns the new ``next_batch``
    #     token (``since`` for the next call as soon as the server answers). A transient
    #     HTTP failure raises :class:`MatrixSyncError`.
    #
    #     ref: https://spec.matrix.org/v1.19/client-server-api/#syncing
    #     """
    #     url = self.get_url("/_matrix/client/v3/sync")
    #     params = {
    #         "user_id": self.homeserver_config.bot_mxid,
    #         "timeout": int(
    #             self.homeserver_config.sync_timeout * 1000
    #         ),  # in milliseconds
    #         "org.matrix.msc4222.use_state_after": "true",
    #         "filter": json.dumps(
    #             SYNC_FILTER  # TODO: use ID of a filter created using the filter API
    #         ),
    #     }
    #     if since:
    #         params["since"] = since
    #     try:
    #         response = requests.get(
    #             url,
    #             params=params,
    #             headers={
    #                 "Authorization": f"Bearer {self.homeserver_config.access_token}"
    #             },
    #             timeout=self.homeserver_config.sync_timeout
    #             + 1,  # XXX should be sync_timeout ?
    #         )
    #     except requests.RequestException as error:
    #         raise MatrixSyncError(
    #             f"Matrix homeserver unreachable ({self.homeserver_config.hrid}): {error}"
    #         ) from error
    #
    #     if not response.ok:
    #         raise MatrixSyncError(
    #             f"Matrix /sync failed ({self.homeserver_config.hrid}): "
    #             f"{response.status_code} {response.text[:200]}"
    #         )
    #
    #     try:
    #         return response.json()
    #     except json.decoder.JSONDecodeError as error:
    #         raise MatrixSyncError(
    #             f"Matrix /sync returned invalid response ({self.homeserver_config.hrid}): {error}"
    #         ) from error
