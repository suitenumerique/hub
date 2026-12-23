from django.db import transaction

from lasuite.drf.models.choices import RoleChoices
from rest_framework import mixins, status, viewsets
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from core.models import WorkGroup, WorkGroupUserAccess

from messaging_backends.matrix.services import MatrixService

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
        return self.request.user.workgroups.all()

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        """Create a new group using the Matrix backend."""
        serializer = GroupCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        workgroup = WorkGroup.objects.create(
            name=serializer.validated_data["name"],
            emoji=serializer.validated_data["emoji"],
            created_by=request.user,
        )

        # The group's creator is the first admin
        WorkGroupUserAccess.objects.create(
            workgroup=workgroup,
            user=request.user,
            role=RoleChoices.ADMIN,
        )
        # Now we add invitees
        for invitee in serializer.validated_data["invitees"]:
            WorkGroupUserAccess.objects.create(
                workgroup=workgroup,
                user=invitee,
                role=RoleChoices.READER,  # TODO: Decide if we want READER or EDITOR by default
            )

        # TODO: This should be abstracted away.
        service = MatrixService.from_hrid(
            # FIXME: Decide how to choose it.
            #  It shouldn't come from the frontend, so maybe by using the creator's MXID?
            "local-matrix-homeserver",
        )
        service.reconcile([workgroup])

        return Response(GroupSerializer(workgroup).data, status=status.HTTP_201_CREATED)
