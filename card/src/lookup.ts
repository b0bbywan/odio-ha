import type { HomeAssistant } from "./types";

const SINGLE_SIBLINGS = {
  btPower: "switch.bluetooth_power",
  btConnected: "sensor.bluetooth_connected_device",
  pairing: "button.bluetooth_pairing",
  pairingActive: "binary_sensor.bluetooth_pairing_active",
  powerOff: "button.power_off",
  reboot: "button.reboot",
} as const;

export interface OdioSiblings extends Partial<Record<keyof typeof SINGLE_SIBLINGS, string>> {
  receiver: string;
  deviceId?: string;
  btDevices: string[];
}

export function findSiblings(hass: HomeAssistant, receiver: string): OdioSiblings {
  const siblings: OdioSiblings = { receiver, btDevices: [] };
  const deviceId = hass.entities[receiver]?.device_id;
  // without this, every device-less Odio entity would match
  if (!deviceId) return siblings;
  siblings.deviceId = deviceId;

  const found = new Map<string, string[]>();
  for (const entry of Object.values(hass.entities)) {
    if (entry.device_id !== deviceId || entry.platform !== "odio_remote" || entry.hidden) continue;
    const key = `${entry.entity_id.split(".")[0]}.${entry.translation_key}`;
    found.set(key, [...(found.get(key) ?? []), entry.entity_id]);
  }

  for (const [name, key] of Object.entries(SINGLE_SIBLINGS)) {
    const id = found.get(key)?.[0];
    if (id) siblings[name as keyof typeof SINGLE_SIBLINGS] = id;
  }
  siblings.btDevices = (found.get("switch.bluetooth_device") ?? []).sort();
  return siblings;
}

export function usable(hass: HomeAssistant, id?: string): boolean {
  const state = id ? hass.states[id] : undefined;
  return state !== undefined && state.state !== "unavailable";
}
