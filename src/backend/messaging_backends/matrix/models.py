"""Matrix models used for data syncing."""

from django.db import models
from django.utils.translation import gettext_lazy as _

from core.models import BaseModel, User, WorkGroup


class MatrixResourceMixinModel(models.Model):
    backend_hrid = models.CharField()
    # TODO: Type to MatrixIdentifier()
    matrix_identifier = models.CharField(
        # https://spec.matrix.org/latest/appendices/#common-identifier-format: MUST NOT exceed 255 bytes
        max_length=255,
    )

    class Meta:
        abstract = True
        constraints = [
            models.UniqueConstraint(
                "backend_hrid", "matrix_identifier", name="unique_%(class)s_identifier_per_backend"
            ),
        ]


class MatrixUser(MatrixResourceMixinModel, User):
    """Model to store the mapping between a Hub user and their Matrix account."""

    class Meta(MatrixResourceMixinModel.Meta):
        pass

    def __str__(self):
        return f"{super().__str__()} - {self.matrix_identifier}"


class MatrixWorkGroup(MatrixResourceMixinModel, WorkGroup):
    """Model to store the mapping between a Hub group and its Matrix room."""

    class Meta(MatrixResourceMixinModel.Meta):
        pass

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
