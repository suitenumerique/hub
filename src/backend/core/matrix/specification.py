import enum
from functools import cached_property, singledispatchmethod
from typing import Literal, Self, overload, override


@enum.verify(enum.UNIQUE)
class EventKind(enum.Enum):
    """List of events (non-exhaustive)

    https://spec.matrix.org/latest/client-server-api/#room-events
    https://spec.matrix.org/latest/client-server-api/#events-{1..25}
    """

    # https://spec.matrix.org/latest/client-server-api/#mroomcreate
    ROOM_CREATE = "m.room.create"
    # https://spec.matrix.org/latest/client-server-api/#mroomencryption
    ROOM_ENCRYPTION = "m.room.encryption"
    # https://spec.matrix.org/latest/client-server-api/#mroomguest_access
    ROOM_GUEST_ACCESS = "m.room.guest_access"
    # https://spec.matrix.org/latest/client-server-api/#mroomhistory_visibility
    ROOM_HISTORY_VISIBILITY = "m.room.history_visibility"
    # https://spec.matrix.org/latest/client-server-api/#mroomjoin_rules
    ROOM_JOIN_RULES = "m.room.join_rules"
    # https://spec.matrix.org/latest/client-server-api/#mroommember
    ROOM_MEMBER = "m.room.member"
    # https://spec.matrix.org/latest/client-server-api/#mroomname
    ROOM_NAME = "m.room.name"
    # https://spec.matrix.org/latest/client-server-api/#mroompower_levels
    ROOM_POWER_LEVELS = "m.room.power_levels"


@enum.verify(enum.UNIQUE)
class ThirdPartyIdentifierMedium(enum.Enum):
    """https://spec.matrix.org/latest/appendices/#3pid-types"""

    EMAIL = "email"
    PSTN_PHONE_NUMBER = "msisdn"


@enum.verify(enum.UNIQUE)
class IdentifierKind(enum.Enum):
    """https://spec.matrix.org/latest/appendices/#common-identifier-format"""

    ALIAS = "#"
    EVENT = "$"
    ROOM = "!"
    USER = "@"


class Identifier:
    """https://spec.matrix.org/latest/appendices/#common-identifier-format"""

    ON_SEPARATOR = ":"

    def __init__(self, identifier: str):
        self._identifier = identifier

        sigil_kind = IdentifierKind(identifier[0])
        if sigil_kind is not self.kind:
            raise ValueError(f"Invalid sigil {sigil_kind} for {self.__class__.__name__}")

    def __repr__(self) -> str:
        return f"{self.__class__.__name__}({self._identifier!r})"

    def __str__(self) -> str:
        return self._identifier

    def __eq__(self, value) -> bool:
        if isinstance(value, self.__class__):
            return str(self) == str(value)
        return super().__eq__(value)

    def __hash__(self) -> int:
        return hash(self._identifier)

    @classmethod
    def unparse(cls, *, kind: IdentifierKind, localpart: str, domain: str = "") -> str:
        return kind.value + Identifier.ON_SEPARATOR.join(
            [localpart, domain]
        ).rstrip(Identifier.ON_SEPARATOR)

    @cached_property
    def kind(self) -> IdentifierKind:
        return IdentifierKind(self._identifier[0])

    @cached_property
    def localpart(self) -> str:
        if self.kind is IdentifierKind.ROOM and self.ON_SEPARATOR not in self._identifier:
            # See .domain for rational
            return self._identifier[1:]
        return self._identifier[1:].rsplit(self.ON_SEPARATOR, maxsplit=1)[0]

    @cached_property
    def domain(self) -> str:
        if self.kind is IdentifierKind.ROOM and self.ON_SEPARATOR not in self._identifier:
            # Starting from Room v12, the Room IDs can now appear without a domain
            # https://spec.matrix.org/latest/appendices/#room-ids
            return ""
        return self._identifier[1:].rsplit(self.ON_SEPARATOR, maxsplit=1)[1]


class RoomAlias(Identifier):
    kind = IdentifierKind.ALIAS

class EventIdentifier(Identifier):
    kind = IdentifierKind.EVENT

class RoomIdentifier(Identifier):
    kind = IdentifierKind.ROOM

class UserIdentifier(Identifier):
    kind = IdentifierKind.USER
