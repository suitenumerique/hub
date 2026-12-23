"""Admin classes and registrations for the Matrix messaging backend app."""

from django.contrib import admin

from messaging_backends.matrix import models


@admin.register(models.MatrixUser)
class MatrixUserAdmin(admin.ModelAdmin):
    """Admin configuration for MatrixUser model."""

    list_display = (
        "pk",
        "sub",
        "backend_hrid",
        "matrix_identifier",
        "created_at",
        "updated_at",
    )
    list_filter = ("backend_hrid",)

    search_fields = (
        "pk",
        "sub",
        "email",
        "admin_email",
        "matrix_identifier",
    )

    readonly_fields = ("pk", "created_at", "updated_at")

    ordering = ("-updated_at",)


@admin.register(models.MatrixWorkGroup)
class MatrixWorkGroupAdmin(admin.ModelAdmin):
    """Admin configuration for MatrixWorkGroup model."""

    list_display = (
        "pk",
        "name",
        "backend_hrid",
        "matrix_identifier",
        "created_at",
        "updated_at",
    )
    list_filter = ("backend_hrid",)

    search_fields = (
        "pk",
        "name",
        "matrix_identifier",
    )

    readonly_fields = ("pk", "created_at", "updated_at")

    ordering = ("-updated_at",)


@admin.register(models.MatrixSyncState)
class MatrixSyncStateAdmin(admin.ModelAdmin):
    """Admin configuration for MatrixSyncState model."""

    list_display = (
        "pk",
        "homeserver_hrid",
        "last_sync_token",
        "created_at",
        "updated_at",
    )
    search_fields = ("pk", "homeserver_hrid", "last_sync_token")
    readonly_fields = ("pk", "created_at", "updated_at")
    ordering = ("homeserver_hrid",)
