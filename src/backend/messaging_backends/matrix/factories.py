import factory

from core.factories import UserFactory, WorkGroupFactory

from messaging_backends.matrix import models


class MatrixUserFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = models.MatrixUser

    user = factory.SubFactory(UserFactory)
    backend_hrid = "local-matrix-homeserver"
    matrix_identifier = factory.Sequence(lambda n: f"@user{n!s}:localhost")


class MatrixRoomFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = models.MatrixRoom

    workgroup = factory.SubFactory(WorkGroupFactory)
    backend_hrid = "local-matrix-homeserver"
    matrix_identifier = factory.Sequence(lambda n: f"@user{n!s}:localhost")
