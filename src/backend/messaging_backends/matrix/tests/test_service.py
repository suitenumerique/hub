from core.factories import WorkGroupFactory
from core.models import WorkGroup

from messaging_backends.matrix.factories import MatrixUserFactory
from messaging_backends.matrix.services import MatrixService


def test_service():
    workgroup: WorkGroup = WorkGroupFactory()
    workgroup.members.add(workgroup.created_by)
    MatrixUserFactory(user=workgroup.created_by)
    print("WORKGROUP", workgroup)

    service = MatrixService.from_hrid("local-matrix-homeserver")
    print("CONFIG", service.config)
    results = service.reconcile([workgroup])
    print("RECONCILE", results)
    results = service.reconcile([workgroup])
    print("RECONCILE", results)
    assert False
