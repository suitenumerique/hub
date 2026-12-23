"""Messaging Backend application"""

from django.apps import AppConfig
from django.utils.translation import gettext_lazy as _


class MessagingBackendConfig(AppConfig):
    """Configuration class for the messaging backend app."""

    name = "messaging_backends"
    verbose_name = _("Messaging Backend application")
