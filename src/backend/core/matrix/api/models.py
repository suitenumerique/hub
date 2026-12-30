import datetime

from pydantic import BaseModel, ConfigDict, Field

from core.matrix.specification import (
    EventIdentifier,
    EventKind,
    RoomIdentifier,
    ThirdPartyIdentifierMedium,
    UserIdentifier,
)

############
# Datastructures
############


class Address(BaseModel):
    model_config = ConfigDict(frozen=True)

    medium: ThirdPartyIdentifierMedium
    address: str


############
# API Requests and Responses
############


class IdentityHashDetailResponse(BaseModel):
    algorithms: list[str]
    lookup_pepper: str


class IdentityLookupRequest(BaseModel):
    addresses: list[str]
    algorithm: str
    pepper: str


class IdentityLookupResponse(BaseModel):
    mappings: dict[str, str]  # TODO: dict[str, UserID]


class ClientEvent(BaseModel):
    content: dict
    event_id: str  # TODO: EventID(MatrixIdentifier)
    origin_server_ts: datetime.datetime
    room_id: str  # TODO: RoomID(MatrixIdentifier)
    sender: str  # TODO: UserID(MatrixIdentifier)
    state_key: str | None
    sticky: dict | None = None  # TODO: StickyData
    kind: EventKind = Field(alias="type")
    unsigned: dict | None  # TODO: UnsignedData
