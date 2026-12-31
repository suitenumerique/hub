"""Hub specific configuration."""

import enum
from typing import List, Optional

from pydantic import BaseModel, Field, TypeAdapter, model_validator

from core.configuration.values import SecretJsonFileValue
from core.matrix.specification import (
    Identifier,
    RoomAlias,
    ServerName,
    UserIdentifier,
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
    application_service_bot: UserIdentifier = Field(
        ..., description="Fully qualified name of the AS bot user."
    )

    # Optional fields for additional configuration
    timeout: int = Field(10, description="Timeout for API requests in seconds.")
    sync_timeout: int = Field(30, description="Timeout for sync requests in seconds.")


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
    def _validate_kind_specific_config(self) -> "MessagingBackendConfig":
        """Enforce required config depending on messaging backend kind."""
        if self.kind is MessagingBackendKind.MATRIX and not self.matrix_homeservers:
            raise ValueError(
                f"No homeserver configured for the Matrix messaging backend {self.hrid!r}"
            )
        return self


class MessagingBackendConfigFileValue(SecretJsonFileValue):
    """Class to read configuration values as JSON from a file or the environment."""

    caster = TypeAdapter(List[MessagingBackendConfig]).validate_json
