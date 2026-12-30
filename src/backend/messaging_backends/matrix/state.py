import dataclasses
import logging
from typing import Self

from core.matrix.api.client import MatrixClient
from core.matrix.api.models import ClientEvent
from core.matrix.specification import EventKind, RoomIdentifier, UserIdentifier

from messaging_backends.matrix.models import MatrixRoom, MatrixUser, RoomKind

logger = logging.getLogger(__name__)


@dataclasses.dataclass(frozen=True, kw_only=True, slots=True)
class RoomState:
    room_id: RoomIdentifier
    name: str
    kind: RoomKind
    members: set[UserIdentifier]
    # TODO: m.room.join_rules, m.room.guest_access, m.room.history_visibility
    # TODO: m.room.power_levels
    # TODO: m.room.encryption
    # TODO: m.room.server_acl

    @classmethod
    def from_database(cls, room: MatrixRoom, members: list[MatrixUser]) -> Self:
        return cls(
            room_id=RoomIdentifier(room.matrix_identifier),
            name=room.workgroup.name,
            kind=RoomKind.LASUITE_WORKGROUP,
            members={UserIdentifier(m.matrix_identifier) for m in members},
        )

    @classmethod
    def from_state_events(cls, events: list[ClientEvent]) -> Self:
        if not events:
            raise ValueError("Can't compute the Room state with empty events")

        room_id, name, kind, members = events[0].room_id, "", RoomKind.NONE, set()
        for event in events:
            print(event)
            if event.room_id != room_id:
                raise ValueError(
                    f"Events can not be for different Rooms: {room_id} != {event.room_id}"
                )

            match event.kind:
                case EventKind.ROOM_CREATE:
                    kind = RoomKind(event.content.get("type"))
                case EventKind.ROOM_NAME:
                    name = event.content["name"]
                case EventKind.ROOM_MEMBER:
                    if event.state_key:
                        members.add(UserIdentifier.parse(event.state_key))
                case _:
                    pass
        return cls(
            room_id=room_id,
            name=name,
            kind=kind,
            members=members,
        )


class RoomStateDiffer:
    def __init__(
        self,
        room: MatrixRoom,
        client: MatrixClient,
        current: RoomState,
        wanted: RoomState,
    ) -> None:
        room_ids = {
            RoomIdentifier.parse(room.matrix_identifier),
            current.room_id,
            wanted.room_id,
        }
        if len(room_ids) != 1:
            raise ValueError(f"Room IDs doesn't matches: {room_ids}")
        if current.kind != wanted.kind:
            raise ValueError(f"Changing the room kind is not currently supported")

        self.room = room
        self.client = client
        self.current = current
        self.wanted = wanted

    def bring_to_state(self, extra_members: set[UserIdentifier] | None = None):
        room_id = RoomIdentifier.parse(self.room.matrix_identifier)
        # Room name
        if self.current.name != self.wanted.name:
            logger.info(
                "State 'name' for room=%s of workgroup=%s is not correct: current=%s wanted=%s",
                room_id,
                self.room.workgroup.pk,
                self.current.name,
                self.wanted.name,
            )
            self.client.room_state_event_put(
                room_id,
                EventKind.ROOM_NAME,
                state_key="",
                content={"name": self.wanted.name},
            )
        else:
            logger.info(
                "State 'name' for room=%s of workgroup=%s is correct",
                room_id,
                self.room.workgroup.pk,
            )

        # Members
        wanted_members = self.wanted.members | (extra_members or set())
        missing_members = wanted_members - self.current.members
        extraneous_members = self.current.members - wanted_members

        if missing_members or extraneous_members:
            logger.info(
                "State 'members' for room=%s of workgroup=%s is not correct: current=%s wanted=%s",
                room_id,
                self.room.workgroup.pk,
                self.current.members,
                wanted_members,
            )

            for member in missing_members:
                logger.info(
                    "Invite member=%s to room=%s as it is a member of workgroup=%s",
                    member,
                    room_id,
                    self.room.workgroup.pk,
                )
                self.client.invite(
                    room_id,
                    member,
                    reason=f"Member of workgroup={self.room.workgroup.pk}",
                )

            for member in extraneous_members:
                logger.info(
                    "Kick member=%s from room=%s as it is not member of workgroup=%s",
                    member,
                    room_id,
                    self.room.workgroup.pk,
                )
                self.client.kick(
                    room_id,
                    member,
                    reason=f"Not a member of workgroup={self.room.workgroup.pk}",
                )
        else:
            logger.info(
                "State 'members' for room=%s of workgroup=%s is correct",
                room_id,
                self.room.workgroup.pk,
            )
