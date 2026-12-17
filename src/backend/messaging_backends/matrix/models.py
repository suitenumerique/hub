"""Matrix models used for data syncing."""

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils.translation import gettext_lazy as _

from core.models import BaseModel, Group


class MatrixRoomState(models.TextChoices):
    """A room's state in the ordered Matrix history of a group."""

    PREDECESSOR = "predecessor", _("Predecessor")
    ACTIVE = "active", _("Active")
    SUCCESSOR_PENDING = "successor_pending", _("Successor pending")


class MatrixResourceBaseModel(BaseModel):
    # TODO: Type to MatrixIdentifier()
    matrix_identifier = models.CharField(
        # https://spec.matrix.org/latest/appendices/#common-identifier-format: MUST NOT exceed 255 bytes
        max_length=255,
    )
    homeserver_hrid = models.CharField()  # FIXME: Needed? Identifier should be FQN

    class Meta:
        abstract = True


class MatrixUser(MatrixResourceBaseModel):
    """Model to store the mapping between a Hub user and their Matrix account."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="matrix_user",
    )

    class Meta:
        constraints = [
            models.UniqueConstraint("matrix_identifier", name="unique_matrix_user_id"),
        ]


class MatrixRoom(MatrixResourceBaseModel):
    """Model to store the mapping between a Hub group and its Matrix room."""

    group = models.ForeignKey(Group, on_delete=models.PROTECT, related_name="matrix_rooms")
    state = models.CharField(choices=MatrixRoomState.choices)

    class Meta:
        constraints = [
            models.UniqueConstraint("matrix_identifier", name="unique_matrix_room_id"),
            models.UniqueConstraint(
                "state", "group",
                condition=~Q(state=MatrixRoomState.PREDECESSOR),
                name="unique_state_group",
            )
        ]


class MatrixSyncState(BaseModel):
    """Model to store the last sync state for a Matrix homeserver."""

    homeserver_hrid = models.CharField(unique=True)
    last_sync_token = models.CharField(
        null=True,
        blank=True,
        verbose_name=_("Last sync token (aka `next_batch`)"),
    )
