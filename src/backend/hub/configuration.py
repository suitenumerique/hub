"""Hub specific configuration."""

import enum
from typing import List, Optional, Self

from pydantic import BaseModel, Field, TypeAdapter, model_validator

from core.configuration.values import SecretJsonFileValue


@enum.verify(enum.UNIQUE)
class MatrixIdentifierKind(enum.StrEnum):
    USER = "@"
    ROOM = "!"
    EVENT = "$"
    ALIAS = "#"


class MatrixIdentifier:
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


@enum.verify(enum.UNIQUE)
class MessagingBackendKind(enum.Enum):
    """Enumeration of messaging backend kinds."""

    MATRIX = "matrix"
    # Add other backend kinds here as needed


# messaging_backends.matrix backend specific
class MatrixHomeserverConfig(BaseModel):
    """Configuration of a Matrix homeserver for Matrix backend."""

    hrid: str = Field(..., description="Human-readable identifier for the homeserver.")
    url: str = Field(..., description="The URL of the Matrix homeserver.")
    access_token: str = Field(..., description="Access token for the bot user.")
    application_service_bot_localpart: str = Field(
        ..., description="Local part of the AS bot user."
    )
    bot_localpart: str = Field(..., description="Local part of the bot user.")
    server_name: str = Field(..., description="Name of the Matrix homeserver.")

    # Optional fields for additional configuration
    timeout: int = Field(10, description="Timeout for API requests in seconds.")
    sync_timeout: int = Field(30, description="Timeout for sync requests in seconds.")
    control_room_alias_localpart: str = Field(
        "_hub_control", description="Local part of the Hub control room alias."
    )

    @property
    def control_room_alias(self) -> str:
        """Return the one reserved control-room alias for a homeserver."""
        return str(
            MatrixIdentifier.from_parts(
                kind=MatrixIdentifierKind.ALIAS,
                localpart=self.control_room_alias_localpart,
                domain=self.server_name,
            )
        )

    @property
    def application_service_bot_mxid(self) -> str:
        """Return the Matrix ID of the AS bot user."""
        return str(
            MatrixIdentifier.from_parts(
                kind=MatrixIdentifierKind.USER,
                localpart=self.application_service_bot_localpart,
                domain=self.server_name,
            )
        )

    @property
    def bot_mxid(self) -> str:
        """Return the Matrix ID of the bot user."""
        return str(
            MatrixIdentifier.from_parts(
                kind=MatrixIdentifierKind.USER,
                localpart=self.bot_localpart,
                domain=self.server_name,
            )
        )


# global messaging backend configuration
class MessagingBackendConfig(BaseModel):
    """Configuration for a messaging backend."""

    hrid: str = Field(
        ..., description="Human-readable identifier for the messaging backend."
    )
    kind: MessagingBackendKind = Field(
        ..., description="The kind of the messaging backend."
    )

    matrix_homeservers: Optional[List[MatrixHomeserverConfig]] = Field(
        None, description="List of Matrix homeserver configurations."
    )

    @model_validator(mode="after")
    def validate_kind_specific_config(self) -> "MessagingBackendConfig":
        """Enforce required config depending on messaging backend kind."""
        if self.kind is MessagingBackendKind.MATRIX and not self.matrix_homeservers:
            raise ValueError(
                f"No homeserver configured for the Matrix messaging backend {self.hrid!r}"
            )
        return self


class MessagingBackendConfigFileValue(SecretJsonFileValue):
    """Class to read configuration values as JSON from a file or the environment."""

    caster = TypeAdapter(List[MessagingBackendConfig]).validate_json
