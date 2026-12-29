import enum
from typing import Self

from pydantic import BaseModel, EmailStr, RootModel

############
# Enums
############


@enum.verify(enum.UNIQUE)
class MatrixIdentifierKind(enum.Enum):
    """https://spec.matrix.org/latest/appendices/#common-identifier-format"""

    ALIAS = "#"
    EVENT = "$"
    ROOM = "!"
    USER = "@"


@enum.verify(enum.UNIQUE)
class EventKind(enum.Enum):
    ROOM_CREATE = "m.room.create"
    ROOM_ENCRYPTION = "m.room.encryption"
    ROOM_GUEST_ACCESS = "m.room.guest_access"
    ROOM_HISTORY_VISIBILITY = "m.room.history_visibility"
    ROOM_JOIN_RULES = "m.room.join_rules"
    ROOM_MEMBER = "m.room.member"
    ROOM_NAME = "m.room.name"
    ROOM_POWER_LEVELS = "m.room.power_levels"


@enum.verify(enum.UNIQUE)
class ThirdPartyIdentifierMedium(enum.Enum):
    """https://spec.matrix.org/latest/appendices/#3pid-types"""

    EMAIL = "email"
    PSTN_PHONE_NUMBER = "msisdn"


############
# Datastructures
############


class MatrixIdentifier:
    """https://spec.matrix.org/latest/appendices/#common-identifier-format"""

    ON_SEPARATOR = ":"

    def __init__(self, identifier: str):
        self.identifier = identifier
        self.kind = MatrixIdentifierKind(identifier[0])
        self.localpart, self.domain = identifier[1:].rsplit(
            self.ON_SEPARATOR, maxsplit=1
        )

    def __str__(self) -> str:
        return self.identifier

    @classmethod
    def from_parts(
        cls, *, kind: MatrixIdentifierKind, localpart: str, domain: str | None = None
    ) -> Self:
        return cls(
            str(kind)
            + cls.ON_SEPARATOR.join([localpart, domain or ""]).rstrip(cls.ON_SEPARATOR)
        )


class Address(BaseModel):
    medium: ThirdPartyIdentifierMedium
    address: str


############
# API Requests and Responses
############


class IdentityHashDetailResponse(BaseModel):
    algorithms: list[str]  # TODO: list[IdentityHashAlgorithm]
    lookup_pepper: str


class IdentityLookupRequest(BaseModel):
    addresses: list[str]
    algorithm: str = "sha256"  # TODO: IdentityHashAlgorithm
    pepper: str


class IdentityLookupResponse(BaseModel):
    mappings: dict[str, str]  # TODO: dict[str, UserID]


class ClientEvent(BaseModel):
    content: dict
    event_id: str  # TODO: EventID(MatrixIdentifier)
    origin_server_ts: int  # TODO: datetetime.datetime
    room_id: str  # TODO: RoomID(MatrixIdentifier)
    sender: str  # TODO: UserID(MatrixIdentifier)
    state_key: str | None
    sticky: dict | None  # TODO: StickyData
    type: EventKind  # TODO: Use kind to be consistent
    unsigned: dict  # TODO: UnsignedData


ClientRoomStateResponse = RootModel[list[ClientEvent]]
