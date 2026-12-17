from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from core.models import Group, User

from ..services import MatrixService
from .serializers import (
    GroupCreateSerializer,
    GroupSerializer,
)


class GroupViewSet(
    mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet
):
    """Create, promote, list and inspect groups visible to the Hub user."""

    permission_classes = [IsAuthenticated]
    serializer_class = GroupSerializer

    def get_queryset(self):
        """Return user visible groups"""
        return self.request.user.project_groups.all()

    def create(self, request, *args, **kwargs):
        """Create a new group using the Matrix backend."""
        serializer = GroupCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        service = MatrixService.from_homeserver_hrid(
            hrid=serializer.validated_data["matrix_homeserver_hrid"],
        )

        group = service.create_room_for_group(
            user=request.user,
            user_access_token=serializer.validated_data["matrix_access_token"],
            name=serializer.validated_data["name"],
            invitees=serializer.validated_data["invitees"],
            emoji=serializer.validated_data.get("emoji"),
        )

        return Response(GroupSerializer(group).data, status=status.HTTP_201_CREATED)
