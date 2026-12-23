"""API contracts for Hub groups."""
from rest_framework import serializers

from core.models import WorkGroup

from backend.core.models import User


class GroupCreateSerializer(serializers.ModelSerializer):
    """Group creation details."""
    invitees = serializers.PrimaryKeyRelatedField(queryset=User.objects.all(), many=True)

    class Meta:
        model = WorkGroup
        fields = (
            "name",
            "emoji",
            "invitees",
        )


# class GroupRoomSerializer(serializers.ModelSerializer):
#     """One active or historical Matrix room in the chain."""
#
#     class Meta:
#         model = MatrixWorkGroup
#         fields = ("matrix_identifier", "state")


class GroupSerializer(serializers.ModelSerializer):
    # matrix = serializers.SerializerMethodField()

    class Meta:
        model = WorkGroup
        fields = (
            "id",
            "name",
            "emoji",
            # "matrix",
        )

    # def get_matrix(self, group):
    #     """Return the active Matrix room and contextual account routing."""
    #     room = group.matrix_rooms.first()  # XXX: prefetch_related_fields
    #     if not room:
    #         return None
    #
    #     return {
    #         "room_id": room.matrix_identifier,
    #     }
