import dataclasses
from typing import Self

from core.matrix.api.client import MatrixClient
from core.matrix.api.models import ClientEvent, EventKind, MatrixIdentifier

from messaging_backends.matrix.models import MatrixRoom, MatrixUser


@dataclasses.dataclass(frozen=True, kw_only=True, slots=True)
class RoomState:
    room_id: MatrixIdentifier  # TODO: RoomID(MatrixIdentifier)
    name: str
    kind: str
    members: list[MatrixIdentifier]
    # TODO: m.room.join_rules, m.room.guest_access, m.room.history_visibility
    # TODO: m.room.power_levels
    # TODO: m.room.encryption
    # TODO: m.room.server_acl

    @classmethod
    def from_database(cls, room: MatrixRoom, members: list[MatrixUser]) -> Self:
        return cls(
            room_id=MatrixIdentifier(room.matrix_identifier),
            name=room.workgroup.name,
            kind="fr.gouv.numerique.lasuite.workgroup",  # FIXME: Use a constant
            members=[MatrixIdentifier(m.matrix_identifier) for m in members],
        )

    @classmethod
    def from_state_events(cls, events: list[ClientEvent]) -> Self:
        room_id, name, kind, members = None, None, None, []
        for event in events:
            # FIXME: Check that every events have the same room_id?
            room_id = MatrixIdentifier(event.room_id)
            match event.type:
                case EventKind.ROOM_CREATE:
                    kind = event.content.get("type")
                case EventKind.ROOM_NAME:
                    name = event.content["name"]
                case EventKind.ROOM_MEMBER:
                    members.append(event.state_key)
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
        if (
            len(
                {
                    MatrixIdentifier(room.matrix_identifier),
                    current.room_id,
                    wanted.room_id,
                }
            )
            != 1
        ):
            raise ValueError(
                f"Room IDs doesn't matches: {[room.matrix_identifier, current.room_id, wanted.room_id]}"
            )
        if current.kind != wanted.kind:
            raise ValueError(f"Changing the room kind is not currently supported")

        self.room = room
        self.client = client
        self.current = current
        self.wanted = wanted

    def bring_to_state(self):
        room_id = MatrixIdentifier(self.room.matrix_identifier)
        if self.current.name != self.wanted.name:
            self.client.room_state_event_put(
                room_id,
                EventKind.ROOM_NAME,
                state_key="",
                content={"name": self.wanted.name},
            )
        if self.current.members != self.wanted.members:
            missing_members = set(self.wanted.members) - set(self.current.members)
            for member in missing_members:
                self.client.invite(
                    room_id,
                    member,
                    reason=f"Member of workgroup={self.room.workgroup.pk}",
                )

            extraneous_members = set(self.current.members) - set(self.wanted.members)
            for member in extraneous_members:
                self.client.kick(
                    room_id,
                    member,
                    reason=f"Not a member of workgroup={self.room.workgroup.pk}",
                )
