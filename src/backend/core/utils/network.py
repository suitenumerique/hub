import ipaddress
import re

PORT_DELIMITER = ":"

DNS_HOSTNAME_RE: re.Pattern[str] = re.compile(
    r"""
    \A                              # Strict start of the entire string (ignores re.MULTILINE)
    (?=.{1,253}\Z)                  # Total hostname length must be between 1 and 253 characters
    (?:                             # Start non-capturing group for dot-separated labels:
        [a-zA-Z0-9]                 #   Label must start with an ASCII letter or digit (RFC 1123 allows leading digits)
        (?:                         #   Optional middle & end of the label:
            [a-zA-Z0-9-]{0,61}      #     Up to 61 alphanumeric characters or hyphens
            [a-zA-Z0-9]             #     Must end with an alphanumeric character (no trailing hyphen)
        )?                          #   End optional section (allows single-character labels like 'a' or '1')
        \.                          #   Literal dot separator between labels
    )*                              # Zero or more non-final labels
    [a-zA-Z0-9]                     # Final (or only) label: starts with an alphanumeric character
    (?:                             # Optional middle & end of the final label:
        [a-zA-Z0-9-]{0,61}          #   Up to 61 alphanumeric characters or hyphens
        [a-zA-Z0-9]                 #   Must end with an alphanumeric character
    )?                              # End optional section (total label length: 1 to 63 characters)
    \Z                              # Strict end of the entire string (prevents trailing newline bypasses)
    """,
    re.VERBOSE | re.ASCII,
)


def is_valid_port(port: str) -> bool:
    """Validate TCP port specifier (`1*5DIGIT` in range `1..65535`)."""
    return port.isdigit() and (1 <= int(port) <= 65535)


def is_valid_ipv4(address: str) -> bool:
    """Validate IPv4 literal."""
    try:
        ipaddress.IPv4Address(address)
    except ValueError:
        return False
    return True


def is_valid_ipv6(address: str) -> bool:
    """Validate IPv6 literal."""
    try:
        ipaddress.IPv6Address(address)
    except ValueError:
        return False
    return True


def is_valid_domain_name(domain_name: str) -> bool:
    return bool(DNS_HOSTNAME_RE.match(domain_name))
