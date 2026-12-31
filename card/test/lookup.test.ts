import { describe, expect, it } from "vitest";

import { findSiblings, usable } from "../src/lookup";
import type { EntityRegistryDisplayEntry, HomeAssistant } from "../src/types";

const RECEIVER = "media_player.odio_salon";

const reg = (
  entity_id: string,
  translation_key?: string,
  device_id = "salon",
  platform = "odio_remote",
): [string, EntityRegistryDisplayEntry] => [
  entity_id,
  { entity_id, translation_key, device_id, platform },
];

const makeHass = (): HomeAssistant => ({
  states: {
    "switch.on": { entity_id: "switch.on", state: "off", attributes: {} },
    "switch.gone": { entity_id: "switch.gone", state: "unavailable", attributes: {} },
  },
  entities: Object.fromEntries([
    // other device and platform first, so a missing filter would pick them
    reg("switch.kitchen_bt", "bluetooth_power", "kitchen"),
    reg("switch.kitchen_phone", "bluetooth_device", "kitchen"),
    reg("button.kitchen_off", "power_off", "kitchen"),
    reg("switch.foreign_bt", "bluetooth_power", "salon", "other"),
    reg("switch.foreign_phone", "bluetooth_device", "salon", "other"),
    reg(RECEIVER),
    reg("switch.bt_salon_xyz", "bluetooth_power"),
    reg("sensor.a", "bluetooth_connected_device"),
    reg("switch.zz_speaker", "bluetooth_device"),
    reg("switch.aa_phone", "bluetooth_device"),
    reg("button.b", "bluetooth_pairing"),
    reg("binary_sensor.c", "bluetooth_pairing_active"),
    reg("button.d", "power_off"),
    reg("button.e", "reboot"),
  ]),
  devices: {},
  language: "en",
  themes: { darkMode: false },
  callService: async () => undefined,
});

describe("findSiblings", () => {
  it("finds renamed siblings of the same Odio device only", () => {
    expect(findSiblings(makeHass(), RECEIVER)).toStrictEqual({
      receiver: RECEIVER,
      deviceId: "salon",
      btPower: "switch.bt_salon_xyz",
      btConnected: "sensor.a",
      btDevices: ["switch.aa_phone", "switch.zz_speaker"],
      pairing: "button.b",
      pairingActive: "binary_sensor.c",
      powerOff: "button.d",
      reboot: "button.e",
    });
  });

  it("matches the domain as well as the translation key", () => {
    const hass = makeHass();
    hass.entities = Object.fromEntries([reg(RECEIVER), reg("sensor.x", "reboot")]);
    expect(findSiblings(hass, RECEIVER).reboot).toBeUndefined();
  });

  it("returns no siblings for an unregistered receiver", () => {
    expect(findSiblings(makeHass(), "media_player.nope")).toStrictEqual({
      receiver: "media_player.nope",
      btDevices: [],
    });
  });

  it("returns no siblings for a receiver without a device", () => {
    const hass = makeHass();
    hass.entities = {
      [RECEIVER]: { entity_id: RECEIVER, platform: "odio_remote" },
      "button.e": { entity_id: "button.e", platform: "odio_remote", translation_key: "reboot" },
    };
    expect(findSiblings(hass, RECEIVER)).toStrictEqual({ receiver: RECEIVER, btDevices: [] });
  });
});

describe("hidden entities", () => {
  it("are ignored, unlike their visible siblings", () => {
    const hass = makeHass();
    for (const id of ["switch.aa_phone", "button.d"]) hass.entities[id].hidden = true;
    const siblings = findSiblings(hass, RECEIVER);
    expect(siblings.btDevices).toEqual(["switch.zz_speaker"]);
    expect(siblings.powerOff).toBeUndefined();
    expect(siblings.reboot).toBe("button.e");
  });

  it("do not include the receiver the user picked", () => {
    const hass = makeHass();
    hass.entities[RECEIVER].hidden = true;
    expect(findSiblings(hass, RECEIVER).reboot).toBe("button.e");
  });
});

describe("usable", () => {
  it("needs a state that is not unavailable", () => {
    expect(usable(makeHass())).toBe(false);
    expect(usable(makeHass(), "switch.absent")).toBe(false);
    expect(usable(makeHass(), "switch.gone")).toBe(false);
    expect(usable(makeHass(), "switch.on")).toBe(true);
  });
});
