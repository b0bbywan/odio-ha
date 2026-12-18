"""Tests for Odio Remote event platform (remote controls, odio-api 0.18+)."""

from unittest.mock import MagicMock

from homeassistant.components.event import EventDeviceClass
from pyodio import PowerCapabilities, ServerInfo

from custom_components.odio_remote import OdioRemoteRuntimeData
from custom_components.odio_remote.event import OdioRemoteEvent, async_setup_entry

from .conftest import (
    MOCK_DEVICE_INFO,
    MOCK_INPUT_STATUS,
    MOCK_SERVER_INFO,
    make_hub,
    push_event,
    set_connected,
)

ENTRY_ID = "test_entry_id"
IR = "gpio_ir_recv"
CEC = "vc4-hdmi"


def _key(device=IR, key="KEY_PLAYPAUSE", state="pressed", action="player.play_pause"):
    return {"device": device, "key": key, "code": 164, "state": state, "action": action}


def _make_entry(hub, *, input_backend=True):
    entry = MagicMock()
    entry.entry_id = ENTRY_ID
    entry.data = {}
    unloads = []
    entry.async_on_unload = unloads.append
    entry.runtime_data = OdioRemoteRuntimeData(
        hub=hub,
        device_info=MOCK_DEVICE_INFO,
        server_info=ServerInfo.from_dict(
            {**MOCK_SERVER_INFO, "backends": {**MOCK_SERVER_INFO["backends"], "input": input_backend}}
        ),
        service_mappings={},
        power_capabilities=PowerCapabilities(),
    )
    return entry


async def _setup(entry):
    added = []
    await async_setup_entry(MagicMock(), entry, lambda entities: added.extend(entities))
    return added


async def _make_event(name=IR, hub=None):
    hub = hub or make_hub(input_status=MOCK_INPUT_STATUS)
    entity = OdioRemoteEvent(hub, ENTRY_ID, MOCK_DEVICE_INFO, name)
    entity.hass = MagicMock()
    entity.entity_id = "event.odio_remote"
    entity.async_on_remove = MagicMock()
    entity.async_write_ha_state = MagicMock()
    await entity.async_added_to_hass()
    return entity, hub


# ---------------------------------------------------------------------------
# Entity
# ---------------------------------------------------------------------------


class TestOdioRemoteEvent:
    async def test_unique_id_by_device_name(self):
        entity, _ = await _make_event()
        assert entity.unique_id == f"{ENTRY_ID}_input_{IR}"

    async def test_named_after_device(self):
        entity, _ = await _make_event()
        assert entity.name == IR
        assert entity.translation_key == "remote"
        assert entity.device_class == EventDeviceClass.BUTTON
        assert entity.event_types == ["pressed", "released"]

    async def test_available_when_active(self):
        entity, _ = await _make_event(IR)
        assert entity.available is True

    async def test_unavailable_when_denied(self):
        entity, _ = await _make_event(CEC)
        assert entity.available is False

    async def test_unavailable_when_unplugged(self):
        entity, hub = await _make_event(IR)
        push_event(hub, "input.updated", [MOCK_INPUT_STATUS["devices"][1]])
        assert entity.available is False
        entity.async_write_ha_state.assert_called()

    async def test_available_again_under_new_path(self):
        entity, hub = await _make_event(IR)
        push_event(hub, "input.updated", [])
        push_event(
            hub,
            "input.updated",
            [
                {"path": "/dev/input/event5", "name": IR, "kind": "ir", "state": "active"},
            ],
        )
        assert entity.available is True

    async def test_unavailable_when_disconnected(self):
        entity, hub = await _make_event(IR)
        set_connected(hub, False)
        assert entity.available is False

    async def test_key_press_triggers_event(self):
        entity, hub = await _make_event(IR)

        push_event(hub, "input.key", _key())

        entity.async_write_ha_state.assert_called_once()
        assert entity.state_attributes == {
            "event_type": "pressed",
            "key": "KEY_PLAYPAUSE",
            "code": 164,
            "action": "player.play_pause",
        }

    async def test_key_release_triggers_event(self):
        entity, hub = await _make_event(IR)
        push_event(hub, "input.key", _key(state="released", action=""))
        assert entity.state_attributes["event_type"] == "released"
        assert entity.state_attributes["action"] is None

    async def test_other_device_key_ignored(self):
        entity, hub = await _make_event(IR)
        push_event(hub, "input.key", _key(device=CEC))
        entity.async_write_ha_state.assert_not_called()

    async def test_unknown_key_state_ignored(self):
        entity, hub = await _make_event(IR)
        push_event(hub, "input.key", _key(state="repeat"))
        entity.async_write_ha_state.assert_not_called()

    async def test_other_device_change_does_not_write_state(self):
        entity, hub = await _make_event(IR)
        push_event(
            hub,
            "input.updated",
            [
                MOCK_INPUT_STATUS["devices"][0],
                {**MOCK_INPUT_STATUS["devices"][1], "state": "active"},
            ],
        )
        entity.async_write_ha_state.assert_not_called()


# ---------------------------------------------------------------------------
# Platform setup
# ---------------------------------------------------------------------------


class TestEventSetup:
    async def test_one_entity_per_device(self):
        added = await _setup(_make_entry(make_hub(input_status=MOCK_INPUT_STATUS)))
        assert sorted(e.device_name for e in added) == [IR, CEC]

    async def test_devices_sharing_a_name_share_an_entity(self):
        status = {
            "devices": [
                {"path": "/dev/input/event1", "name": "Remote", "kind": "forced", "state": "active"},
                {"path": "/dev/input/event2", "name": "Remote", "kind": "forced", "state": "active"},
            ],
        }
        added = await _setup(_make_entry(make_hub(input_status=status)))
        assert [e.device_name for e in added] == ["Remote"]

    async def test_nothing_without_input_backend(self):
        added = await _setup(_make_entry(make_hub(input_status=MOCK_INPUT_STATUS), input_backend=False))
        assert added == []

    async def test_device_plugged_later_added_once(self):
        hub = make_hub(input_status={"devices": []})
        added = await _setup(_make_entry(hub))
        assert added == []

        device = {"path": "/dev/input/event4", "name": "BT Remote", "kind": "forced", "state": "opening"}
        push_event(hub, "input.updated", [device])
        push_event(hub, "input.updated", [{**device, "state": "active"}])

        assert [e.device_name for e in added] == ["BT Remote"]

    async def test_known_device_not_added_again(self):
        hub = make_hub(input_status=MOCK_INPUT_STATUS)
        added = await _setup(_make_entry(hub))
        push_event(hub, "input.updated", [{**d, "path": d["path"] + "x"} for d in MOCK_INPUT_STATUS["devices"]])
        assert len(added) == 2
