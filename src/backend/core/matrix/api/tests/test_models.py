from core.matrix.specification import Identifier, IdentifierKind


def test_matrix_identifier():
    identifier = "@user:homeserver"
    matrix_identifier = Identifier(identifier)

    assert matrix_identifier._identifier == identifier
    assert matrix_identifier.kind is IdentifierKind.USER
    assert matrix_identifier.localpart == "user"
    assert matrix_identifier.domain == "homeserver"
    assert str(matrix_identifier) == identifier

    reconstructed = Identifier.from_parts(
        kind=matrix_identifier.kind,
        localpart=matrix_identifier.localpart,
        domain=matrix_identifier.domain,
    )
    assert str(reconstructed) == identifier
