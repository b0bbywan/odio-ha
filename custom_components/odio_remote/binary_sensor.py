"""Binary sensor platform for Odio Remote."""
from __future__ import annotations

import logging
from typing import Any

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
)
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import OdioConfigEntry
from .entity import OdioBluetoothEntity, OdioEntity

PARALLEL_UPDATES = 0

_LOGGER = logging.getLogger(__name__)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: OdioConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up Odio Remote binary sensor entities."""
    rd = entry.runtime_data
    entities: list[BinarySensorEntity] = [
        ConnectionStatusSensor(rd.hub, entry.entry_id, rd.device_info)
    ]
    if rd.server_info.backends.bluetooth:
        entities.append(
            OdioBluetoothPairingActiveSensor(rd.hub, entry.entry_id, rd.device_info)
        )
    if rd.server_info.backends.power:
        entities.append(
            OdioRebootRequiredSensor(rd.hub, entry.entry_id, rd.device_info)
        )
    async_add_entities(entities)


class ConnectionStatusSensor(OdioEntity, BinarySensorEntity):
    """Binary sensor reporting SSE connectivity for the Odio device."""

    _attr_translation_key = "connection_status"
    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _unique_suffix = "connectivity"

    @property
    def available(self) -> bool:
        """Always available — this sensor reports the connectivity itself."""
        return True

    @property
    def is_on(self) -> bool:
        """Return True when the SSE stream is connected."""
        return self._hub.connected


class OdioBluetoothPairingActiveSensor(OdioBluetoothEntity, BinarySensorEntity):
    """Binary sensor reporting whether Bluetooth pairing mode is active."""

    _attr_translation_key = "bluetooth_pairing_active"
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _unique_suffix = "bluetooth_pairing_active"

    @property
    def is_on(self) -> bool:
        """Return True when Bluetooth pairing mode is active."""
        return self._hub.bluetooth.pairing_active


class OdioRebootRequiredSensor(OdioEntity, BinarySensorEntity):
    """Binary sensor reporting a pending reboot (e.g. after a kernel upgrade).

    Fed by ``GET /power`` / ``power.updated`` (odio-api 0.18.2+); older
    servers always report off.
    """

    _attr_translation_key = "reboot_required"
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _unique_suffix = "reboot_required"

    def _change_sources(self) -> tuple:
        return (self._hub.power.on_change,)

    def _has_data(self) -> bool:
        return self._hub.power.capabilities is not None

    @property
    def is_on(self) -> bool:
        """Return True while the node asks for a reboot."""
        return self._hub.power.reboot_required

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Return the packages that asked for the reboot."""
        return {"reboot_required_by": self._hub.power.reboot_required_by}
