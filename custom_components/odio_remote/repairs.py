"""Repair issues for Odio Remote: pending reboot, fixed by rebooting the node."""
from __future__ import annotations

import logging
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.components.repairs import RepairsFlow
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import issue_registry as ir
from pyodio import OdioError, OdioHub, PowerCapabilities

from .config_flow_helpers import flow_schema
from .const import DOMAIN

try:
    from homeassistant.components.repairs import RepairsFlowResult  # type: ignore[attr-defined]
except ImportError:  # Older HA (2026.3): steps return a plain FlowResult.
    from homeassistant.data_entry_flow import FlowResult as RepairsFlowResult  # type: ignore[assignment,no-redef]

if TYPE_CHECKING:
    from . import OdioConfigEntry

_LOGGER = logging.getLogger(__name__)

ISSUE_REBOOT_REQUIRED = "reboot_required"


def reboot_required_issue_id(entry_id: str) -> str:
    """Issue id of an entry's pending-reboot issue (one per Odio node)."""
    return f"{ISSUE_REBOOT_REQUIRED}_{entry_id}"


@callback
def async_sync_reboot_required_issue(
    hass: HomeAssistant,
    entry: OdioConfigEntry,
    hostname: str,
    caps: PowerCapabilities,
) -> None:
    """Raise the pending-reboot issue while the node asks for one, else clear it.

    The issue is fixable (the fix flow reboots) only when the node can reboot.
    """
    issue_id = reboot_required_issue_id(entry.entry_id)
    if not caps.reboot_required:
        ir.async_delete_issue(hass, DOMAIN, issue_id)
        return
    ir.async_create_issue(
        hass,
        DOMAIN,
        issue_id,
        is_fixable=caps.reboot,
        is_persistent=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key=ISSUE_REBOOT_REQUIRED,
        translation_placeholders={
            "name": hostname,
            "packages": ", ".join(caps.reboot_required_by) or "-",
        },
        data={"entry_id": entry.entry_id},
    )


@callback
def async_register_reboot_required_issue(
    hass: HomeAssistant,
    entry: OdioConfigEntry,
    hub: OdioHub,
    hostname: str,
    startup_caps: PowerCapabilities,
) -> None:
    """Track the node's pending reboot as a repair issue for the entry's lifetime.

    Synced now from the startup snapshot (cached when the API is down), then
    on every ``power`` change — the hub notifies at each resync too. Cleared
    on unload so a disabled or removed entry leaves no stale issue behind.
    """
    async_sync_reboot_required_issue(hass, entry, hostname, startup_caps)

    @callback
    def _on_power_change(_change: str, _obj: Any) -> None:
        if hub.power.capabilities is not None:
            async_sync_reboot_required_issue(hass, entry, hostname, hub.power.capabilities)

    entry.async_on_unload(hub.power.on_change(_on_power_change))
    entry.async_on_unload(
        lambda: ir.async_delete_issue(hass, DOMAIN, reboot_required_issue_id(entry.entry_id))
    )


class RebootRequiredRepairFlow(RepairsFlow):
    """Confirm, then reboot the Odio node to apply the pending updates."""

    def __init__(self, entry_id: str) -> None:
        self._entry_id = entry_id

    async def async_step_init(self, user_input: dict[str, str] | None = None) -> RepairsFlowResult:
        return await self.async_step_confirm()

    async def async_step_confirm(self, user_input: dict[str, str] | None = None) -> RepairsFlowResult:
        entry: OdioConfigEntry | None = self.hass.config_entries.async_get_entry(self._entry_id)
        if entry is None or entry.state is not ConfigEntryState.LOADED:
            return self.async_abort(reason="not_loaded")

        if user_input is not None:
            try:
                await entry.runtime_data.hub.power.reboot()
            except OdioError as err:
                _LOGGER.warning("Reboot from the repair flow failed: %s", err)
                return self.async_abort(reason="cannot_connect")
            return self.async_create_entry(data={})

        issue = ir.async_get(self.hass).async_get_issue(DOMAIN, self.issue_id)
        return self.async_show_form(
            step_id="confirm",
            data_schema=flow_schema(vol.Schema({})),
            description_placeholders=issue.translation_placeholders if issue else None,
        )


async def async_create_fix_flow(
    hass: HomeAssistant,
    issue_id: str,
    data: dict[str, str | int | float | None] | None,
) -> RepairsFlow:
    """Create the fix flow of an Odio Remote issue."""
    if issue_id.startswith(f"{ISSUE_REBOOT_REQUIRED}_") and data and isinstance(data.get("entry_id"), str):
        return RebootRequiredRepairFlow(str(data["entry_id"]))
    raise ValueError(f"Unknown Odio Remote issue: {issue_id}")
