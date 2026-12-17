"""API contracts for Hub groups."""
from rest_framework import serializers

from core.models import Group
from core.validators import GraphemeMaxLengthValidator

from messaging_backends.matrix.models import MatrixRoom, MatrixRoomState


class GroupCreateSerializer(serializers.ModelSerializer):
    """Group creation details."""

    name = serializers.CharField(max_length=255)
    emoji = serializers.CharField(required=False, default="", validators=[GraphemeMaxLengthValidator(1)])

    matrix_access_token = serializers.CharField(write_only=True, trim_whitespace=False)

    invitees = serializers.ListField(
        # TODO: MatrixIdentifierField() if we keep the MXID other it will be a User's PK
        child=serializers.RegexField(r"^@[^:]+:.+$"), required=False, default=list
    )


class GroupRoomSerializer(serializers.ModelSerializer):
    """One active or historical Matrix room in the chain."""

    class Meta:
        model = MatrixRoom
        fields = ("matrix_identifier", "state")


class GroupSerializer(serializers.ModelSerializer):
    matrix = serializers.SerializerMethodField()
    rooms = GroupRoomSerializer(many=True, read_only=True)

    class Meta:
        model = Group
        fields = (
            "id",
            "name",
            "emoji",
            "matrix",
            "rooms",
        )

    def get_matrix(self, group):
        """Return the active Matrix room and contextual account routing."""
        room = group.rooms.filter(
            state=MatrixRoomState.ACTIVE
        ).first()  # XXX: prefetch_related_fields
        if not room:
            return None

        return {
            "room_id": room.matrix_identifier,
            "account_id": room.homeserver_hrid,
            # "via": [homeserver.server_name],
            "via": ["localhost"],  # XXX
        }
