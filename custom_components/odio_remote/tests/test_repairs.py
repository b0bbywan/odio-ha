"""Tests for the pending-reboot repair issue and its fix flow."""
from unittest.mock import MagicMock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.helpers import issue_registry as ir
from pyodio import OdioConnectionError, PowerCapabilities

from custom_components.odio_remote.const import DOMAIN
from custom_components.odio_remote.repairs import (
    ISSUE_REBOOT_REQUIRED,
    RebootRequiredRepairFlow,
    async_create_fix_flow,
    async_register_reboot_required_issue,
    async_sync_reboot_required_issue,
    reboot_required_issue_id,
)

from .conftest import make_hub, push_event

ENTRY_ID = "test_entry_id"
ISSUE_ID = f"reboot_required_{ENTRY_ID}"

PENDING = PowerCapabilities(
    reboot=True, power_off=True, reboot_required=True, reboot_required_by=["linux-image-rpi-v8", "libc6"]
)
CLEAR = PowerCapabilities(reboot=True, power_off=True)


def _make_entry():
    entry = MagicMock()
    entry.entry_id = ENTRY_ID
    entry.state = ConfigEntryState.LOADED
    unloads = []
    entry.async_on_unload = MagicMock(side_effect=unloads.append)
    entry.unloads = unloads
    return entry


@pytest.fixture
def mock_ir():
    with patch("custom_components.odio_remote.repairs.ir") as mock:
        mock.IssueSeverity = ir.IssueSeverity
        yield mock


# ---------------------------------------------------------------------------
# Issue sync
# ---------------------------------------------------------------------------


class TestSyncIssue:

    def test_issue_id_per_entry(self):
        assert reboot_required_issue_id(ENTRY_ID) == ISSUE_ID

    def test_creates_issue_when_reboot_pending(self, mock_ir):
        hass = MagicMock()
        async_sync_reboot_required_issue(hass, _make_entry(), "htpc", PENDING)

        mock_ir.async_create_issue.assert_called_once_with(
            hass,
            DOMAIN,
            ISSUE_ID,
            is_fixable=True,
            is_persistent=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key=ISSUE_REBOOT_REQUIRED,
            translation_placeholders={"name": "htpc", "packages": "linux-image-rpi-v8, libc6"},
            data={"entry_id": ENTRY_ID},
        )
        mock_ir.async_delete_issue.assert_not_called()

    def test_not_fixable_when_node_cannot_reboot(self, mock_ir):
        caps = PowerCapabilities(reboot=False, reboot_required=True)
        async_sync_reboot_required_issue(MagicMock(), _make_entry(), "htpc", caps)
        kwargs = mock_ir.async_create_issue.call_args.kwargs
        assert kwargs["is_fixable"] is False
        assert kwargs["translation_placeholders"]["packages"] == "-"

    def test_deletes_issue_when_no_reboot_pending(self, mock_ir):
        hass = MagicMock()
        async_sync_reboot_required_issue(hass, _make_entry(), "htpc", CLEAR)
        mock_ir.async_delete_issue.assert_called_once_with(hass, DOMAIN, ISSUE_ID)
        mock_ir.async_create_issue.assert_not_called()


class TestRegisterIssue:

    def test_syncs_from_startup_snapshot(self, mock_ir):
        hub = make_hub()
        async_register_reboot_required_issue(MagicMock(), _make_entry(), hub, "htpc", PENDING)
        mock_ir.async_create_issue.assert_called_once()

    def test_follows_power_events(self, mock_ir):
        hub = make_hub()
        async_register_reboot_required_issue(MagicMock(), _make_entry(), hub, "htpc", CLEAR)
        mock_ir.async_create_issue.assert_not_called()

        push_event(hub, "power.updated", {"reboot": True, "reboot_required": True, "reboot_required_by": ["libc6"]})
        assert mock_ir.async_create_issue.call_args.kwargs["translation_placeholders"]["packages"] == "libc6"

        mock_ir.async_delete_issue.reset_mock()
        push_event(hub, "power.updated", {"reboot": True})
        mock_ir.async_delete_issue.assert_called_once()

    def test_unload_unsubscribes_and_clears_issue(self, mock_ir):
        hub = make_hub()
        hass = MagicMock()
        entry = _make_entry()
        async_register_reboot_required_issue(hass, entry, hub, "htpc", PENDING)
        mock_ir.reset_mock()

        for unload in entry.unloads:
            unload()

        mock_ir.async_delete_issue.assert_called_once_with(hass, DOMAIN, ISSUE_ID)
        push_event(hub, "power.updated", {"reboot": True, "reboot_required": True})
        mock_ir.async_create_issue.assert_not_called()


# ---------------------------------------------------------------------------
# Fix flow
# ---------------------------------------------------------------------------


def _make_flow(entry):
    flow = RebootRequiredRepairFlow(ENTRY_ID)
    flow.hass = MagicMock()
    flow.hass.config_entries.async_get_entry.return_value = entry
    flow.handler = DOMAIN
    flow.flow_id = "flow_id"
    # HA 2026.12+ reads issue_id from the context (its setter reports a
    # deprecated usage); older releases set the plain attribute.
    flow.context = {"issue_id": ISSUE_ID}
    if not isinstance(getattr(RebootRequiredRepairFlow, "issue_id", None), property):
        flow.issue_id = ISSUE_ID
    return flow


def _loaded_entry(hub):
    entry = _make_entry()
    entry.runtime_data.hub = hub
    return entry


class TestFixFlow:

    async def test_create_fix_flow(self):
        flow = await async_create_fix_flow(MagicMock(), ISSUE_ID, {"entry_id": ENTRY_ID})
        assert isinstance(flow, RebootRequiredRepairFlow)

    async def test_create_fix_flow_unknown_issue(self):
        with pytest.raises(ValueError):
            await async_create_fix_flow(MagicMock(), "other", None)

    async def test_init_shows_confirm_with_placeholders(self, mock_ir):
        issue = MagicMock(translation_placeholders={"name": "htpc", "packages": "libc6"})
        mock_ir.async_get.return_value.async_get_issue.return_value = issue
        flow = _make_flow(_loaded_entry(make_hub()))

        result = await flow.async_step_init()

        assert result["type"] == "form"
        assert result["step_id"] == "confirm"
        assert result["description_placeholders"] == {"name": "htpc", "packages": "libc6"}

    async def test_confirm_reboots(self):
        hub = make_hub()
        flow = _make_flow(_loaded_entry(hub))

        result = await flow.async_step_confirm({})

        hub.client.reboot.assert_awaited_once()
        assert result["type"] == "create_entry"

    async def test_confirm_aborts_when_api_unreachable(self):
        hub = make_hub()
        hub.client.reboot.side_effect = OdioConnectionError("down")
        flow = _make_flow(_loaded_entry(hub))

        result = await flow.async_step_confirm({})

        assert result["type"] == "abort"
        assert result["reason"] == "cannot_connect"

    @pytest.mark.parametrize("state", [None, ConfigEntryState.NOT_LOADED])
    async def test_aborts_when_entry_not_loaded(self, state):
        entry = None
        if state is not None:
            entry = _make_entry()
            entry.state = state
        flow = _make_flow(entry)

        result = await flow.async_step_confirm({})

        assert result["type"] == "abort"
        assert result["reason"] == "not_loaded"
