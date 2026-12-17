"""Event platform for Odio Remote — key presses on the node's remote controls."""
from __future__ import annotations

import logging
from typing import Any

from homeassistant.components.event import EventDeviceClass, EventEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from pyodio import InputDevice, InputKeyEvent, KeyState, OdioHub

from . import OdioConfigEntry
from .entity import OdioEntity
from .helpers import register_dynamic_entities

PARALLEL_UPDATES = 0

_LOGGER = logging.getLogger(__name__)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: OdioConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up one event entity per remote control handled by the node."""
    rd = entry.runtime_data
    if not rd.server_info.backends.input:
        return

    def _factory(name: str) -> OdioRemoteEvent:
        return OdioRemoteEvent(rd.hub, entry.entry_id, rd.device_info, name)

    # Devices are not cached: after an API-down startup they come in through
    # the dynamic registration below on the first sync.
    names = {device.name for device in rd.hub.input.devices.values() if device.name}
    async_add_entities([_factory(name) for name in sorted(names)])

    register_dynamic_entities(
        entry,
        rd.hub.input.on_change,
        select_key=lambda obj: obj.name if isinstance(obj, InputDevice) and obj.name else None,
        factory=lambda device: _factory(device.name),
        initial_keys=names,
        label="remote control event(s)",
        async_add_entities=async_add_entities,
    )


class OdioRemoteEvent(OdioEntity, EventEntity):
    """Bound keys pressed and released on one remote control.

    Keyed by device name, not by node path: ``/dev/input/eventN`` numbers
    shift across reboots and replugs, and ``input.key`` only carries the
    name anyway. Devices sharing a name share the entity. Only keys with a
    binding are published by odio-api, without auto-repeat.
    """

    _attr_translation_key = "remote"
    _attr_device_class = EventDeviceClass.BUTTON

    def __init__(
        self,
        hub: OdioHub,
        entry_id: str,
        device_info: DeviceInfo,
        name: str,
    ) -> None:
        self._device_name = name
        self._unique_suffix = f"input_{name}"
        super().__init__(hub, entry_id, device_info)
        self._attr_name = name
        self._attr_event_types = [KeyState.PRESSED.value, KeyState.RELEASED.value]

    @property
    def device_name(self) -> str:
        """Return the name of the input device(s) behind this entity."""
        return self._device_name

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        self.async_on_remove(self._hub.input.on_key(self._handle_key))

    def _change_sources(self) -> tuple:
        return (self._hub.input.on_change,)

    def _relevant_change(self, change: str, obj: Any) -> bool:
        return isinstance(obj, InputDevice) and obj.name == self._device_name

    def _has_data(self) -> bool:
        """Available while a device of this name is open and readable."""
        return any(
            device.name == self._device_name and device.active
            for device in self._hub.input.devices.values()
        )

    @callback
    def _handle_key(self, event: InputKeyEvent) -> None:
        if event.device != self._device_name:
            return
        if event.state not in self.event_types:
            _LOGGER.debug("Ignoring %s key state %r from %s", event.key, event.state, event.device)
            return
        self._trigger_event(
            event.state,
            {"key": event.key, "code": event.code, "action": event.action or None},
        )
        self.async_write_ha_state()
