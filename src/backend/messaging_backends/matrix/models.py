"""Matrix models used for data syncing."""

import enum

from django.db import models
from django.utils.translation import gettext_lazy as _

from core.models import BaseModel, User, WorkGroup


class RoomKind(enum.Enum):
    """https://spec.matrix.org/latest/client-server-api/#types"""

    # Official Matrix types
    NONE = None
    MATRIX_SPACE = "m.space"
    MATRIX_POLICY = "m.policy"

    # Custom LaSuite types
    LASUITE_WORKGROUP = "fr.gouv.numerique.lasuite.workgroup"

    # Catch-all type
    OTHER = "*"  # FIXME: Python 3.15: Use sentinel("OTHER") instead of an invalid namespaced identifier

    @classmethod
    def _missing_(cls, value):
        if not value:  # Canonical form for falsy values (None, "", ...)
            return cls.NONE
        if value:  # Canonical form for any truthy value missing
            return cls.OTHER
        return None


class MatrixResourceBaseModel(BaseModel):
    backend_hrid = models.CharField()
    # TODO: Type to MatrixIdentifier()
    matrix_identifier = models.CharField(
        # https://spec.matrix.org/latest/appendices/#common-identifier-format: MUST NOT exceed 255 bytes
        max_length=255,
    )

    class Meta:
        abstract = True
        constraints = [
            # Matrix identifier are fully qualified, so they should be globally unique
            models.UniqueConstraint(
                "matrix_identifier", name="unique_%(class)s_identifier"
            ),
        ]


class MatrixUser(MatrixResourceBaseModel):
    """Model to store the mapping between a Hub user and a Matrix User ID."""

    user = models.ForeignKey(
        to=User,
        on_delete=models.CASCADE,
        related_name="matrix",
    )

    class Meta(MatrixResourceBaseModel.Meta):
        db_table = "hub_matrix_user"
        constraints = [
            models.UniqueConstraint(
                "backend_hrid", "user", name="unique_%(class)s_per_backend"
            )
        ]

    def __str__(self):
        return f"{super().__str__()} - {self.matrix_identifier}"


class MatrixRoom(MatrixResourceBaseModel):
    """Model to store the mapping between a Hub group and a Matrix Room ID."""

    workgroup = models.ForeignKey(
        to=WorkGroup,
        on_delete=models.CASCADE,
        related_name="matrix",
    )

    class Meta(MatrixResourceBaseModel.Meta):
        db_table = "hub_matrix_workgroup"
        constraints = [
            models.UniqueConstraint(
                "backend_hrid", "workgroup", name="unique_%(class)s_per_backend"
            )
        ]

    def __str__(self):
        return f"{super().__str__()} - {self.matrix_identifier}"


class MatrixSyncState(BaseModel):
    """Model to store the last sync state for a Matrix homeserver."""

    homeserver_hrid = models.CharField(unique=True)
    last_sync_token = models.CharField(
        null=True,
        blank=True,
        verbose_name=_("Last sync token (aka `next_batch`)"),
    )

    class Meta:
        db_table = "hub_matrix_sync_state"
