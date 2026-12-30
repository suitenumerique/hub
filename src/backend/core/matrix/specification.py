import enum
import re
from functools import cached_property
from typing import (
    Annotated,
    Any,
    ClassVar,
    Literal,
    Self,
    TypeVar,
    cast,
    overload,
)

from pydantic import (
    ConfigDict,
    Discriminator,
    RootModel,
    Tag,
    TypeAdapter,
    model_validator,
)

from core.utils import network


@enum.verify(enum.UNIQUE)
class EventKind(enum.Enum):
    """List of events (non-exhaustive)

    https://spec.matrix.org/latest/client-server-api/#room-events
    https://spec.matrix.org/latest/client-server-api/#events-{1..25}
    """

    # https://spec.matrix.org/latest/client-server-api/#mroomcreate
    ROOM_CREATE = "m.room.create"
    # https://spec.matrix.org/latest/client-server-api/#mroomencryption
    ROOM_ENCRYPTION = "m.room.encryption"
    # https://spec.matrix.org/latest/client-server-api/#mroomguest_access
    ROOM_GUEST_ACCESS = "m.room.guest_access"
    # https://spec.matrix.org/latest/client-server-api/#mroomhistory_visibility
    ROOM_HISTORY_VISIBILITY = "m.room.history_visibility"
    # https://spec.matrix.org/latest/client-server-api/#mroomjoin_rules
    ROOM_JOIN_RULES = "m.room.join_rules"
    # https://spec.matrix.org/latest/client-server-api/#mroommember
    ROOM_MEMBER = "m.room.member"
    # https://spec.matrix.org/latest/client-server-api/#mroomname
    ROOM_NAME = "m.room.name"
    # https://spec.matrix.org/latest/client-server-api/#mroompower_levels
    ROOM_POWER_LEVELS = "m.room.power_levels"


@enum.verify(enum.UNIQUE)
class ThirdPartyIdentifierMedium(enum.Enum):
    """https://spec.matrix.org/latest/appendices/#3pid-types"""

    EMAIL = "email"
    PSTN_PHONE_NUMBER = "msisdn"


class ServerName(RootModel[str]):
    """Matrix server name (`hostname [ ":" port ]`).

    Accepts IPv4 literals, bracketed IPv6 literals, or DNS names, with an optional TCP port in 1..65535.

    https://spec.matrix.org/latest/appendices/#server-name
    """

    model_config = ConfigDict(frozen=True)

    PORT_DELIMITER: ClassVar[str] = ":"
    ZONE_INDEX_DELIMITER: ClassVar[str] = "%"
    MAX_DNS_LENGTH: ClassVar[int] = 255

    @classmethod
    def _split_host_and_port(cls, raw: str) -> tuple[str, int | None] | None:
        """Strip and validate an optional `:port` suffix, returning `(host, port)` or `None`."""
        host, sep, port = raw.rpartition(cls.PORT_DELIMITER)
        if not sep:
            return port, None
        if not network.is_valid_port(port):
            return None
        return host, int(port)

    @classmethod
    def _parse_ipv6(cls, raw: str) -> tuple[str, int | None] | None:
        """Parse and validate bracketed IPv6 literal (`"[" 2*45IPv6char "]" [ ":" port ]`).

        Returns `None` if `raw` is not a bracketed IPv6 literal,
        or raises `ValueError` if it starts with `[` but is malformed.
        """

        # Matrix ABNF requires IPv6 literals to start with `[` and end with `]`.
        if not raw.startswith("["):
            return None

        address, sep, rest = raw[1:].partition("]")
        if not sep:
            raise ValueError(f"Invalid IPv6 server name (missing ']'): {raw!r}")

        # Matrix `server_name` ABNF bounds IPv6 literals to 2..45 characters and forbids `%`
        # (rejecting RFC 4007 zone IDs like `::1%eth0` that Python's `ipaddress` otherwise accepts).
        if not (2 <= len(address) <= 45) or cls.ZONE_INDEX_DELIMITER in address:
            raise ValueError(f"Invalid IPv6 server name: {raw!r}")

        port: int | None = None
        if rest:
            # Any trailing characters after `]` must immediately begin with `:port`
            # (rejecting trailing garbage like `[::1]foo:8080` or `[::1]8080`).
            if not rest.startswith(cls.PORT_DELIMITER) or not network.is_valid_port(
                rest[1:]
            ):
                raise ValueError(f"Invalid port in IPv6 server name: {raw!r}")
            port = int(rest[1:])

        if not network.is_valid_ipv6(address):
            raise ValueError(f"Invalid IPv6 server name: {raw!r}")

        # Keep brackets on the returned host to match the Matrix `hostname` grammar (`"[" IPv6address "]"`).
        return f"[{address}]", port

    @cached_property
    def _parts(self) -> tuple[str, int | None, bool]:
        """Parse, validate, and cache `(host, port, is_ip_literal)` on first access."""
        if not self.root:
            raise ValueError("Server name cannot be empty")

        # Bracketed IPv6 literal (`[IPv6]` or `[IPv6]:port`).
        # Checked first because IPv6 colons would otherwise be misread by `_parse_host_port`.
        if (ipv6_result := self._parse_ipv6(self.root)) is not None:
            return ipv6_result[0], ipv6_result[1], True

        # IPv4 literal or DNS hostname, with an optional `:port` suffix.
        host_and_port = self._split_host_and_port(self.root)
        if host_and_port is None:
            raise ValueError(f"Invalid port in server name: {self.root!r}")

        host, port = host_and_port
        # Check IPv4 first so valid dotted-quad literals (e.g. `1.2.3.4`) return `is_ip_literal=True`.
        if network.is_valid_ipv4(host):
            return host, port, True

        # Enforce the 255-character DNS hostname limit (`dns-name = 1*255dns-char`) and RFC 1123 label restrictions.
        if len(host) > self.MAX_DNS_LENGTH or not network.is_valid_domain_name(host):
            raise ValueError(f"Invalid server name host: {self.root!r}")

        return host, port, False

    @model_validator(mode="after")
    def _validate_server_name(self) -> Self:
        _ = self._parts
        return self

    def __str__(self) -> str:
        return self.root

    @property
    def host(self) -> str:
        """Hostname portion without `:port` (includes brackets for IPv6 literals)."""
        return self._parts[0]

    @property
    def port(self) -> int | None:
        """Explicit TCP port if present in the server name, otherwise `None`."""
        return self._parts[1]

    @property
    def is_ip_literal(self) -> bool:
        """True if the host is an IPv4 or IPv6 literal rather than a DNS name."""
        return self._parts[2]

    @classmethod
    def from_parts(cls, *, host: str, port: int | None = None) -> Self:
        """Assemble and validate a `ServerName` from its constituent parts."""
        # Every valid IPv6 address has at least two colons (e.g. `::1`), whereas a mistaken
        # `host:port` string only has one and will fall through to fail host validation cleanly.
        formatted_host = (
            f"[{host}]"
            if host.count(cls.PORT_DELIMITER) >= 2 and not host.startswith("[")
            else host
        )
        raw = (
            f"{formatted_host}{cls.PORT_DELIMITER}{port}"
            if port is not None
            else formatted_host
        )
        return cls.parse(raw)

    @classmethod
    def parse(cls, raw: str) -> Self:
        """Parse a raw string into a validated `ServerName`."""
        return cls.model_validate(raw)


@enum.verify(enum.UNIQUE)
class IdentifierKind(enum.Enum):
    """Leading sigil characters defining the entity type in Matrix identifiers.

    https://spec.matrix.org/latest/appendices/#common-identifier-format
    """

    ALIAS = "#"
    EVENT = "$"
    ROOM = "!"
    USER = "@"


class Identifier(RootModel[str]):
    """Base Matrix identifier (`&localpart[:domain]`).

    Usable directly for any valid sigil, or via specialized subclasses (`UserIdentifier`,
    `RoomAlias`, `RoomIdentifier`, `EventIdentifier`) that enforce entity-specific rules.

    https://spec.matrix.org/latest/appendices/#common-identifier-format
    """

    # Identifiers are immutable value objects; freezing makes them hashable for sets/dicts.
    model_config = ConfigDict(frozen=True)

    # Canonical delimiter between localpart and server_name ("on").
    DOMAIN_DELIMITER: ClassVar[str] = ":"
    # Maximum UTF-8 byte length for combined sigil, localpart and domain.
    MAX_BYTE_LENGTH: ClassVar[int] = 255
    # Expected sigil for specialized subclasses; `None` on base `Identifier` allows any sigil.
    KIND: ClassVar[IdentifierKind | None] = None

    @model_validator(mode="after")
    def _validate_identifier(self) -> Self:
        """Validate common Matrix identifier rules."""
        if not self.root:
            raise ValueError("Identifier cannot be empty")

        # The localpart MUST only contain valid non-surrogate Unicode code points.
        # We encode all the identifier as we need it for the length check and domain should not have them either.
        try:
            encoded = self.root.encode(encoding="utf-8")
        except UnicodeEncodeError as exc:
            raise ValueError(
                "Identifier contains invalid surrogate code points"
            ) from exc

        # Enforce the 255-byte UTF-8 length early
        if len(encoded) > self.MAX_BYTE_LENGTH:
            raise ValueError(f"Identifier must not exceed {self.MAX_BYTE_LENGTH} bytes")

        sigil, localpart, _ = self._parts

        # Ensure specialized subclasses (e.g. `UserIdentifier`) only accept their own sigil.
        if self.KIND is not None and sigil is not self.KIND:
            raise ValueError(f"Invalid sigil {sigil!r} for {self.__class__.__name__}")

        if not localpart:
            raise ValueError("Identifier localpart cannot be empty")

        # NUL (U+0000) is explicitly forbidden in all Matrix identifier localparts.
        if "\x00" in localpart:
            raise ValueError("Identifier must not contain NUL (U+0000)")

        return self

    def __str__(self) -> str:
        return self.root

    @cached_property
    def _parts(self) -> tuple[IdentifierKind, str, ServerName | None]:
        """Parse and cache `(kind, localpart, domain)` on first access."""
        # Uses `partition(':')` so ports inside `domain` (e.g. `:8448`) and IPv6 colons remain intact in `domain`.
        localpart, sep, domain = self.root[1:].partition(self.DOMAIN_DELIMITER)
        return (
            IdentifierKind(self.root[0]),
            localpart,
            ServerName.parse(domain) if sep else None,
        )

    @property
    def kind(self) -> IdentifierKind:
        return self._parts[0]

    @property
    def localpart(self) -> str:
        return self._parts[1]

    @property
    def domain(self) -> ServerName | None:
        return self._parts[2]

    # region --- Overloads for `from_parts` ---
    # 1. Calling `Identifier.from_parts(kind=Literal[...], ...)` narrows to the exact subclass and
    #    enforces `domain` as required for `IdentifierKind.USER` and `IdentifierKind.ALIAS`.
    @overload
    @classmethod
    def from_parts(
        cls: type[Identifier],
        *,
        kind: Literal[IdentifierKind.USER],
        localpart: str,
        domain: ServerName | str,
    ) -> UserIdentifier: ...

    @overload
    @classmethod
    def from_parts(
        cls: type[Identifier],
        *,
        kind: Literal[IdentifierKind.ALIAS],
        localpart: str,
        domain: ServerName | str,
    ) -> RoomAlias: ...

    @overload
    @classmethod
    def from_parts(
        cls: type[Identifier],
        *,
        kind: Literal[IdentifierKind.ROOM],
        localpart: str,
        domain: ServerName | str = "",
    ) -> RoomIdentifier: ...

    @overload
    @classmethod
    def from_parts(
        cls: type[Identifier],
        *,
        kind: Literal[IdentifierKind.EVENT],
        localpart: str,
        domain: ServerName | str = "",
    ) -> EventIdentifier: ...

    # 2. Fallback when `kind` is a dynamic `IdentifierKind` variable.
    @overload
    @classmethod
    def from_parts(
        cls: type[Identifier],
        *,
        kind: IdentifierKind,
        localpart: str,
        domain: ServerName | str = "",
    ) -> AnyIdentifier: ...

    # 3. Calling `SubClass.from_parts(localpart=..., domain=...)` omits `kind` and returns `Self`.
    @overload
    @classmethod
    def from_parts(cls, *, localpart: str, domain: ServerName | str = "") -> Self: ...

    # endregion --- Overloads for `from_parts` ---

    @classmethod
    def from_parts(
        cls,
        *,
        kind: IdentifierKind | None = None,
        localpart: str,
        domain: ServerName | str = "",
    ) -> AnyIdentifier | Self:
        """Assemble and validate an identifier from its constituent parts."""

        resolved_kind = kind or cls.KIND
        if resolved_kind is None:
            raise TypeError(f"{cls.__name__}.from_parts() requires 'kind'")

        # Guard against `:` inside `localpart` since it is the structural delimiter,
        # allowing it when `domain=""` would silently split `localpart` into `localpart:domain`.
        if cls.DOMAIN_DELIMITER in localpart:
            raise ValueError(f"localpart cannot contain ':': {localpart!r}")

        raw = (
            f"{resolved_kind.value}{localpart}{cls.DOMAIN_DELIMITER}{domain}"
            if domain
            else f"{resolved_kind.value}{localpart}"
        )
        return resolve_identifier(raw) if cls is Identifier else cls.parse(raw)

    @classmethod
    def parse(cls, raw: str) -> Self:
        """Parse and validate `raw` as this exact identifier class."""
        return cls.model_validate(raw)


class UserIdentifier(Identifier):
    """Matrix User ID (`@localpart:domain`)."""

    KIND = IdentifierKind.USER
    _LOCALPART_RE: ClassVar[re.Pattern[str]] = re.compile(r"\A[a-z0-9._=\-/+]+\Z")

    @model_validator(mode="after")
    def _validate_user(self) -> Self:
        if super().domain is None:
            raise ValueError("UserIdentifier must include a ':domain'")
        if not self._LOCALPART_RE.match(self.localpart):
            raise ValueError(f"Invalid UserIdentifier localpart: {self.localpart!r}")
        return self

    @property
    def domain(self) -> ServerName:
        return cast(ServerName, super().domain)


class RoomAlias(Identifier):
    """Matrix Room Alias (`#room_alias:domain`)."""

    KIND = IdentifierKind.ALIAS

    @model_validator(mode="after")
    def _validate_alias(self) -> Self:
        if super().domain is None:
            raise ValueError("RoomAlias must include a ':domain'")
        return self

    @property
    def domain(self) -> ServerName:
        return cast(ServerName, super().domain)


class RoomIdentifier(Identifier):
    """Matrix Room ID (`!opaque_id` in Room v12+, or `!opaque_id:domain` in Room v1–v11)."""

    KIND = IdentifierKind.ROOM


class EventIdentifier(Identifier):
    """Matrix Event ID (`$opaque_id` in Room v3+, or `$opaque_id:domain` in Room v1–v2)."""

    KIND = IdentifierKind.EVENT


def _discriminate_identifier(value: Any) -> str | None:
    """Extract the sigil for Pydantic union routing."""
    if isinstance(value, Identifier):
        return value.kind.value
    if isinstance(value, str) and value:
        return value[0]
    return None


AnyIdentifier = Annotated[
    Annotated[UserIdentifier, Tag(IdentifierKind.USER.value)]
    | Annotated[RoomIdentifier, Tag(IdentifierKind.ROOM.value)]
    | Annotated[EventIdentifier, Tag(IdentifierKind.EVENT.value)]
    | Annotated[RoomAlias, Tag(IdentifierKind.ALIAS.value)],
    Discriminator(_discriminate_identifier),
]

_ANY_IDENTIFIER_ADAPTER = TypeAdapter(AnyIdentifier)


def resolve_identifier(raw: str) -> AnyIdentifier:
    """Parse a raw Matrix identifier into its concrete subclass based on sigil."""
    return _ANY_IDENTIFIER_ADAPTER.validate_python(raw)
