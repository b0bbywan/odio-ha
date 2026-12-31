import { afterEach, describe, expect, it, vi } from "vitest";

import { OdioCard } from "../src/odio-card";
import { cardStyles } from "../src/styles";
import type { OdioVolumeSlider } from "../src/volume-slider";
import type { HomeAssistant } from "../src/types";

const state = (entity_id: string, attributes: Record<string, unknown> = {}) => ({
  entity_id,
  state: "idle",
  attributes,
});

const makeHass = (withOdio = true): HomeAssistant => ({
  states: {
    "media_player.tv": state("media_player.tv", { device_class: "tv" }),
    ...(withOdio && {
      "media_player.odio_salon": state("media_player.odio_salon", { device_class: "receiver" }),
    }),
  },
  entities: {
    "media_player.tv": { entity_id: "media_player.tv", platform: "cast" },
    ...(withOdio && {
      "media_player.odio_salon": { entity_id: "media_player.odio_salon", platform: "odio_remote" },
    }),
  },
  devices: {},
  language: "en",
  themes: { darkMode: false },
  callService: async () => undefined,
});

const entry = () => window.customCards!.find((card) => card.type === "odio-card")!;

describe("odio-card", () => {
  it("requires an entity", () => {
    expect(() => new OdioCard().setConfig({ type: "custom:odio-card" } as never)).toThrow(
      "entity is required",
    );
  });

  it("stubs the first Odio receiver", () => {
    expect(OdioCard.getStubConfig(makeHass())).toEqual({
      type: "custom:odio-card",
      entity: "media_player.odio_salon",
    });
    expect(OdioCard.getStubConfig(makeHass(false))).toEqual({
      type: "custom:odio-card",
      entity: "",
    });
  });

  it("suggests itself for Odio receivers only", () => {
    expect(entry().getEntitySuggestion(makeHass(), "media_player.odio_salon")).toEqual({
      config: { type: "custom:odio-card", entity: "media_player.odio_salon" },
    });
    expect(entry().getEntitySuggestion(makeHass(), "media_player.tv")).toBeNull();
  });

  it("tolerates unregistered entities and missing device_class", () => {
    const hass = makeHass();
    hass.states["media_player.yaml"] = state("media_player.yaml");
    hass.states["media_player.odio_mpd"] = state("media_player.odio_mpd");
    hass.entities["media_player.odio_mpd"] = {
      entity_id: "media_player.odio_mpd",
      platform: "odio_remote",
    };
    for (const id of ["media_player.yaml", "media_player.odio_mpd", "media_player.gone"]) {
      expect(entry().getEntitySuggestion(hass, id)).toBeNull();
    }
  });

  it("describes its editor form", () => {
    const { schema } = OdioCard.getConfigForm();
    expect(schema.map((field) => field.name)).toEqual(["entity", "name", "accent"]);
    expect(schema[0]).toMatchObject({
      required: true,
      selector: {
        entity: {
          filter: { integration: "odio_remote", domain: "media_player", device_class: "receiver" },
        },
      },
    });
    const accent = schema[2].selector as { select: { options: { value: string }[] } };
    expect(accent.select.options.map((option) => option.value)).toEqual(["odio", "theme"]);
  });

  it.each([
    ["en", "Accent color", "Theme"],
    ["fr-CA", "Couleur d'accent", "Thème"],
  ])("localizes its editor form (%s)", (language, label, theme) => {
    document.documentElement.lang = language;
    const { schema, computeLabel } = OdioCard.getConfigForm();
    // undefined leaves Home Assistant's generic label
    expect(schema.map((field) => computeLabel(field))).toEqual([undefined, undefined, label]);
    const accent = schema[2].selector as { select: { options: { label: string }[] } };
    expect(accent.select.options.map((option) => option.label)).toEqual(["Odio", theme]);
    document.documentElement.lang = "";
  });

  it("describes itself in the page language, set after load", () => {
    expect(entry().description).toBe("Playback, outputs, Bluetooth and power for one Odio");
    document.documentElement.lang = "fr";
    expect(entry().description).toBe("Lecture, sorties, Bluetooth et alimentation d'un Odio");
    document.documentElement.lang = "";
  });

  it("sizes itself", () => {
    const card = new OdioCard();
    expect(card.getCardSize()).toBe(6);
    expect(card.getGridOptions()).toEqual({ columns: 12, rows: "auto", min_columns: 6 });
  });

  it("renders an empty ha-card before hass", async () => {
    const card = document.createElement("odio-card") as OdioCard;
    card.setConfig({ type: "custom:odio-card", entity: "media_player.odio_salon" });
    document.body.append(card);
    await card.updateComplete;
    expect(card.shadowRoot!.querySelector("ha-card")!.children).toHaveLength(0);
    card.remove();
  });

  it("survives a second load", async () => {
    vi.resetModules();
    await expect(import("../src/odio-card")).resolves.toBeDefined();
    expect(window.customCards!.filter((card) => card.type === "odio-card")).toHaveLength(1);
  });
});

const RECEIVER = "media_player.odio_salon";
const BT = "switch.salon_bt";
const ALL = 1 | 16 | 32 | 16384;

const playing = (extra: Record<string, unknown> = {}, value = "playing") => ({
  entity_id: RECEIVER,
  state: value,
  attributes: {
    active_player: true,
    media_title: "Song",
    media_artist: "Band",
    app_name: "Spotify",
    supported_features: ALL,
    ...extra,
  },
});

const salon = (receiver = playing()): HomeAssistant => ({
  ...makeHass(false),
  states: { [RECEIVER]: receiver },
  entities: {
    [RECEIVER]: { entity_id: RECEIVER, platform: "odio_remote", device_id: "salon" },
  },
  devices: { salon: { name: "odio-salon", name_by_user: null } },
  callService: vi.fn(async () => undefined),
});

const btEntry = {
  entity_id: BT,
  platform: "odio_remote",
  device_id: "salon",
  translation_key: "bluetooth_power",
};

async function mount(hass: HomeAssistant, config: Record<string, unknown> = {}) {
  const card = document.createElement("odio-card") as OdioCard;
  card.setConfig({ type: "custom:odio-card", entity: RECEIVER, ...config });
  card.hass = hass;
  document.body.append(card);
  await card.updateComplete;
  return card;
}

async function update(card: OdioCard, hass: HomeAssistant) {
  card.hass = hass;
  await card.updateComplete;
}

const $ = (card: OdioCard, selector: string) =>
  card.shadowRoot!.querySelector<HTMLElement>(selector);
const text = (card: OdioCard, selector: string) => $(card, selector)?.textContent?.trim();
const button = (card: OdioCard, label: string) => $(card, `button[aria-label="${label}"]`);

describe("odio-card header and playback", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it("names itself from the config, else the device", async () => {
    expect(text(await mount(salon(), { name: "Kitchen" }), ".name")).toBe("Kitchen");
    const hass = salon();
    expect(text(await mount(hass), ".name")).toBe("odio-salon");
    hass.devices.salon.name_by_user = "Salon";
    expect(text(await mount(hass), ".name")).toBe("Salon");
  });

  it("draws the active player", async () => {
    const card = await mount(salon(playing({ media_duration: 3700, media_position: 65 }, "paused")));
    expect(text(card, ".status")).toBe("Paused");
    expect(text(card, ".title")).toBe("Song");
    expect(text(card, ".artist")).toBe("Band");
    expect(text(card, ".app")).toBe("Spotify");
    expect(text(card, ".elapsed")).toBe("1:05");
    expect(text(card, ".total")).toBe("1:01:40");
    expect($(card, "img")).toBeNull();
    expect($(card, ".artwork svg")).not.toBeNull();
    await update(card, salon(playing({ entity_picture: "/cover?v=1", app_name: "Song" })));
    expect($(card, "img")!.getAttribute("src")).toBe("/cover?v=1");
    expect($(card, ".app")).toBeNull();
    expect($(card, ".progress")).toBeNull();
  });

  it.each([
    ["idle", {}, "Nothing playing"],
    ["off", {}, "Offline"],
    ["playing", { active_player: false, playing_remote_clients: ["laptop"] }, "laptop"],
    ["playing", { active_player: undefined }, "Playing"],
  ])("shows only a status when %s %o", async (value, extra, status) => {
    const card = await mount(salon(playing(extra, value)));
    expect(text(card, ".status")).toBe(status);
    expect($(card, ".playback")).toBeNull();
    expect(card.shadowRoot!.querySelectorAll("button")).toHaveLength(1);
  });

  it("warns about a missing entity", async () => {
    const card = await mount(salon(), { entity: "media_player.gone" });
    expect(text(card, "hui-warning")).toBe("Entity not found: media_player.gone");
    expect($(card, "button")).toBeNull();
  });

  it("opens the more-info dialog", async () => {
    const card = await mount(salon());
    const listener = vi.fn();
    document.body.addEventListener("hass-more-info", listener);
    button(card, "More information")!.click();
    document.body.removeEventListener("hass-more-info", listener);
    const event = listener.mock.calls[0][0] as CustomEvent;
    expect(event.detail).toEqual({ entityId: RECEIVER });
    expect(event.bubbles && event.composed).toBe(true);
  });

  it.each([
    ["playing", "Previous track", "media_previous_track"],
    ["playing", "Pause", "media_pause"],
    ["paused", "Play", "media_play"],
    ["playing", "Next track", "media_next_track"],
  ])("controls a %s player: %s", async (value, label, service) => {
    const hass = salon(playing({}, value));
    const card = await mount(hass);
    button(card, label)!.click();
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith("media_player", service, {
      entity_id: RECEIVER,
    });
  });

  it.each([
    ["playing", 16 | 32 | 16384, "Pause"],
    ["paused", 1 | 32 | 16384, "Previous track"],
    ["paused", 1 | 16 | 16384, "Next track"],
    ["paused", 1 | 16 | 32, "Play"],
  ])("hides an unsupported button (%s, %i)", async (value, supported_features, label) => {
    const card = await mount(salon(playing({ supported_features }, value)));
    expect(button(card, label)).toBeNull();
    expect(card.shadowRoot!.querySelectorAll(".transport button")).toHaveLength(2);
  });

  it("reflects accent and dark mode", async () => {
    const card = await mount(salon());
    expect(card.getAttribute("accent")).toBe("odio");
    expect(card.hasAttribute("dark")).toBe(false);
    await update(card, { ...salon(), themes: { darkMode: true } });
    expect(card.hasAttribute("dark")).toBe(true);
    card.setConfig({ type: "custom:odio-card", entity: RECEIVER, accent: "theme" });
    await card.updateComplete;
    expect(card.getAttribute("accent")).toBe("theme");
    expect(OdioCard.styles).toContain(cardStyles);
  });

  it("renders again only for what it shows", async () => {
    const hass = salon();
    hass.entities[BT] = btEntry;
    hass.states[BT] = state(BT);
    const card = await mount(hass);
    const render = vi.spyOn(card, "render");

    await update(card, {
      ...hass,
      states: { ...hass.states, "sensor.other": state("sensor.other") },
    });
    expect(render).not.toHaveBeenCalled();

    const changes: HomeAssistant[] = [
      { ...hass, states: { ...hass.states, [RECEIVER]: playing() } },
      { ...hass, states: { ...hass.states, [BT]: state(BT) } },
      { ...hass, language: "fr" },
      { ...hass, themes: { darkMode: true } },
      { ...hass, entities: { ...hass.entities } },
    ];
    for (const change of changes) {
      await update(card, hass);
      render.mockClear();
      await update(card, change);
      expect(render).toHaveBeenCalledOnce();
    }
  });

  it("follows a device rename", async () => {
    const hass = salon();
    const card = await mount(hass);
    const devices = { salon: { name: "odio-salon", name_by_user: "Salon" } };
    await update(card, { ...hass, devices });
    expect(text(card, ".name")).toBe("Salon");
  });

  it("picks up siblings registered later", async () => {
    const hass = salon();
    const card = await mount(hass);
    const next = {
      ...hass,
      entities: { ...hass.entities, [BT]: btEntry },
      states: { ...hass.states, [BT]: state(BT) },
    };
    await update(card, next);
    const render = vi.spyOn(card, "render");
    await update(card, { ...next, states: { ...next.states, [BT]: state(BT) } });
    expect(render).toHaveBeenCalledOnce();
  });

  it("advances the progress only while playing and connected", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-01-01T12:00:00Z") });
    const media = {
      media_duration: 200,
      media_position: 10,
      media_position_updated_at: "2026-01-01T12:00:00Z",
    };
    const card = await mount(salon(playing(media)));
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(text(card, ".elapsed")).toBe("0:13");

    await update(card, salon(playing(media, "paused")));
    expect(vi.getTimerCount()).toBe(0);
    await update(card, salon(playing(media)));
    expect(vi.getTimerCount()).toBe(1);

    card.remove();
    expect(vi.getTimerCount()).toBe(0);
    document.body.append(card);
    await card.updateComplete;
    expect(vi.getTimerCount()).toBe(1);
  });

  it("starts no timer when removed before its first render", async () => {
    vi.useFakeTimers();
    const card = document.createElement("odio-card") as OdioCard;
    card.setConfig({ type: "custom:odio-card", entity: RECEIVER });
    card.hass = salon();
    document.body.append(card);
    card.remove();
    await card.updateComplete;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not tick without a progress to advance", async () => {
    vi.useFakeTimers();
    await mount(salon(playing()));
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("odio-card outputs and volume", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  const audio = (extra: Record<string, unknown> = {}, value = "playing") =>
    playing(
      {
        supported_features: 4 | 8 | 2048,
        source_list: ["HDMI", "Speaker"],
        source: "Speaker",
        volume_level: 0.4,
        is_volume_muted: false,
        ...extra,
      },
      value,
    );

  const slider = (card: OdioCard) => $(card, "odio-volume-slider") as OdioVolumeSlider | null;
  const range = (card: OdioCard) => slider(card)!.shadowRoot!.querySelector("input")!;
  const rows = (card: OdioCard) =>
    [...card.shadowRoot!.querySelectorAll<HTMLElement>(".output")].map((row) =>
      row.textContent!.trim(),
    );

  const toggle = (card: OdioCard) => $(card, ".output-toggle");
  const expand = async (card: OdioCard) => {
    toggle(card)!.click();
    await card.updateComplete;
  };

  it.each(["playing", "idle"])("shows only the active output when %s", async (value) => {
    const card = await mount(salon(audio({}, value)));
    expect(rows(card)).toEqual([""]);
    expect(toggle(card)!.textContent!.trim()).toBe("Change output");
    expect(toggle(card)!.getAttribute("aria-expanded")).toBe("false");
    expect(slider(card)!.label).toBe("Speaker");
    expect(slider(card)!.value).toBe(0.4);
  });

  it.each(["off", "unavailable"])("hides the outputs when %s", async (value) => {
    const card = await mount(salon(audio({}, value)));
    expect($(card, ".outputs")).toBeNull();
  });

  it("shows the slider alone without a source list", async () => {
    const card = await mount(salon(audio({ source_list: undefined, source: undefined })));
    expect(rows(card)).toEqual([""]);
    expect(slider(card)!.label).toBe("Volume");
  });

  it("shows one slider for outputs sharing a name", async () => {
    const card = await mount(salon(audio({ source_list: ["Speaker", "Speaker", "HDMI"] })));
    await expand(card);
    expect(rows(card)).toEqual(["", "HDMI"]);
    expect(card.shadowRoot!.querySelectorAll("odio-volume-slider")).toHaveLength(1);
  });

  it("unfolds and folds the other outputs", async () => {
    const card = await mount(salon(audio()));
    const list = () => card.shadowRoot!.getElementById(toggle(card)!.getAttribute("aria-controls")!)!;
    expect(toggle(card)!.tagName).toBe("BUTTON");
    expect(toggle(card)!.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    expect(list().hidden).toBe(true);
    await expand(card);
    expect(toggle(card)!.getAttribute("aria-expanded")).toBe("true");
    expect(list().hidden).toBe(false);
    expect(list().textContent!.trim()).toBe("HDMI");
    expect(rows(card)).toEqual(["", "HDMI"]);
    await expand(card);
    expect(toggle(card)!.getAttribute("aria-expanded")).toBe("false");
    expect(rows(card)).toEqual([""]);
  });

  it("selects an output and folds the list", async () => {
    const hass = salon(audio());
    const card = await mount(hass);
    await expand(card);
    $(card, "button.output")!.click();
    await card.updateComplete;
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith("media_player", "select_source", {
      entity_id: RECEIVER,
      source: "HDMI",
    });
    expect(toggle(card)!.getAttribute("aria-expanded")).toBe("false");
    expect(rows(card)).toEqual([""]);
  });

  it("moves focus to the toggle after a pick", async () => {
    const card = await mount(salon(audio()));
    await expand(card);
    const row = $(card, "button.output")!;
    row.focus();
    expect(card.shadowRoot!.activeElement).toBe(row);
    row.click();
    await card.updateComplete;
    expect(card.shadowRoot!.activeElement).toBe(toggle(card));
  });

  it("tolerates a toggle gone by the end of a pick", async () => {
    const card = await mount(salon(audio()));
    await expand(card);
    $(card, "button.output")!.click();
    card.hass = salon(audio({ source_list: ["Speaker"] }));
    await card.updateComplete;
    expect(toggle(card)).toBeNull();
  });

  it.each([
    ["only one output", { source_list: ["Speaker"] }],
    ["selection unsupported", { supported_features: 4 | 8 }],
  ])("has no toggle: %s", async (_, extra) => {
    const card = await mount(salon(audio(extra)));
    expect(toggle(card)).toBeNull();
    expect(rows(card)).toEqual([""]);
  });

  it("stays unfolded across state updates", async () => {
    const card = await mount(salon(audio()));
    await expand(card);
    await update(card, salon(audio({ volume_level: 0.2 })));
    expect(rows(card)).toEqual(["", "HDMI"]);
  });

  it.each([
    ["offline", audio({}, "off")],
    ["without volume support", audio({ supported_features: 2048 })],
    ["missing", { ...audio(), entity_id: "media_player.gone" }],
  ])("folds again after the receiver was %s", async (kind, hidden) => {
    const card = await mount(salon(audio()));
    await expand(card);
    const hass = salon(hidden);
    if (kind === "missing") delete hass.states[RECEIVER];
    await update(card, hass);
    await update(card, salon(audio()));
    expect(toggle(card)!.getAttribute("aria-expanded")).toBe("false");
    expect(rows(card)).toEqual([""]);
  });

  it("folds when detached", async () => {
    const card = await mount(salon(audio()));
    await expand(card);
    card.remove();
    document.body.append(card);
    await card.updateComplete;
    expect(toggle(card)!.getAttribute("aria-expanded")).toBe("false");
  });

  it("labels the toggle in French", async () => {
    const card = await mount({ ...salon(audio()), language: "fr" });
    expect(toggle(card)!.textContent!.trim()).toBe("Changer de sortie");
  });

  it("sets the volume", async () => {
    const hass = salon(audio());
    const card = await mount(hass);
    slider(card)!.dispatchEvent(new CustomEvent("volume-change", { detail: { value: 0.7 } }));
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith("media_player", "volume_set", {
      entity_id: RECEIVER,
      volume_level: 0.7,
    });
  });

  it.each([
    [false, "Mute"],
    [true, "Unmute"],
  ])("toggles mute (muted: %s)", async (muted, label) => {
    const hass = salon(audio({ is_volume_muted: muted }));
    const card = await mount(hass);
    button(card, label)!.click();
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith("media_player", "volume_mute", {
      entity_id: RECEIVER,
      is_volume_muted: !muted,
    });
  });

  it("hides mute when unsupported", async () => {
    const card = await mount(salon(audio({ supported_features: 4 | 2048 })));
    expect(slider(card)).not.toBeNull();
    expect($(card, ".mute")).toBeNull();
  });

  it("keeps a dragged slider in place across ticks and updates", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-01-01T12:00:00Z") });
    const media = {
      media_duration: 200,
      media_position: 10,
      media_position_updated_at: "2026-01-01T12:00:00Z",
    };
    const card = await mount(salon(audio(media)));
    const input = range(card);
    const bar = slider(card)!.shadowRoot!.querySelector<HTMLElement>(".bar")!;
    bar.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect;
    bar.setPointerCapture = () => undefined;
    bar.dispatchEvent(
      new PointerEvent("pointerdown", { clientX: 80, pointerId: 1, isPrimary: true, button: 0 }),
    );

    await vi.advanceTimersByTimeAsync(1000);
    expect(text(card, ".elapsed")).toBe("0:11");
    expect(input.value).toBe("80");
    await update(card, salon(audio({ ...media, volume_level: 0.2 })));
    await slider(card)!.updateComplete;
    expect(range(card)).toBe(input);
    expect(input.value).toBe("80");
  });

  it.each([
    ["Headset", "Headset"],
    [undefined, "Volume"],
  ])("keeps volume and mute when the source %s is not listed", async (source, label) => {
    const hass = salon(audio({ source }));
    const card = await mount(hass);
    expect(slider(card)!.label).toBe(label);
    expect(slider(card)!.value).toBe(0.4);
    expect(rows(card)).toEqual([""]);
    button(card, "Mute")!.click();
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith("media_player", "volume_mute", {
      entity_id: RECEIVER,
      is_volume_muted: true,
    });
    await expand(card);
    expect(rows(card)).toEqual(["", "HDMI", "Speaker"]);
    expect(card.shadowRoot!.querySelectorAll("button.output")).toHaveLength(2);
  });

  it("does not hand a fallback slider over to another source", async () => {
    const card = await mount(salon(audio({ source: "Headset" })));
    const first = slider(card);
    await update(card, salon(audio({ source: "Dock" })));
    expect(slider(card)).not.toBe(first);
  });

  it("shows no fallback slider without a volume", async () => {
    const card = await mount(salon(audio({ source: "Headset", volume_level: undefined })));
    expect(slider(card)).toBeNull();
    await expand(card);
    expect(rows(card)).toEqual(["HDMI", "Speaker"]);
  });

  it("does not hand a slider over to another output", async () => {
    const card = await mount(salon(audio()));
    const first = slider(card);
    await update(card, salon(audio({ source_list: ["HDMI", "Phone"], source: "Phone" })));
    expect(slider(card)).not.toBe(first);
  });
});

describe("odio-card Bluetooth", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  const PHONE = "switch.salon_phone";
  const PAIR = "button.salon_pair";
  const ACTIVE = "binary_sensor.salon_pairing";

  const bluetooth = (states: Record<string, string> = {}, receiver = playing({}, "idle")) => {
    const hass = salon(receiver);
    const add = (id: string, key: string, value: string, friendly_name?: string) => {
      hass.entities[id] = { ...btEntry, entity_id: id, translation_key: key };
      hass.states[id] = { entity_id: id, state: states[id] ?? value, attributes: { friendly_name } };
    };
    add(BT, "bluetooth_power", "on");
    add(PHONE, "bluetooth_device", "off", "Phone");
    add(PAIR, "bluetooth_pairing", "unknown");
    add(ACTIVE, "bluetooth_pairing_active", "off");
    return hass;
  };

  const toggle = (card: OdioCard) => $(card, 'button[role="switch"]')!;
  const actions = (card: OdioCard) => [
    ...card.shadowRoot!.querySelectorAll<HTMLButtonElement>(".bt-actions button"),
  ];

  it.each([
    ["on", "true", "turn_off"],
    ["off", "false", "turn_on"],
  ])("toggles Bluetooth when %s", async (value, checked, service) => {
    const hass = bluetooth({ [BT]: value });
    const card = await mount(hass);
    expect(toggle(card).getAttribute("aria-checked")).toBe(checked);
    expect(toggle(card).getAttribute("aria-label")).toBe("Bluetooth");
    toggle(card).click();
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith("switch", service, { entity_id: BT });
  });

  it("shows no action while off", async () => {
    const card = await mount(bluetooth({ [BT]: "off" }));
    expect(text(card, ".bt-status")).toBe("Off");
    expect($(card, ".bt-actions")).toBeNull();
  });

  it("connects a device", async () => {
    const hass = bluetooth();
    const card = await mount(hass);
    expect(actions(card)[0].textContent!.trim()).toBe("Connect Phone");
    actions(card)[0].click();
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith("switch", "turn_on", {
      entity_id: PHONE,
    });
  });

  it.each([
    ["off", "false"],
    ["on", "true"],
  ])("makes itself visible (pairing %s)", async (value, pressed) => {
    const hass = bluetooth({ [ACTIVE]: value });
    const card = await mount(hass);
    const visible = actions(card)[1];
    expect(visible.textContent!.trim()).toBe("Make visible");
    expect(visible.getAttribute("aria-pressed")).toBe(pressed);
    visible.click();
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith("button", "press", {
      entity_id: PAIR,
    });
  });

  it("omits an unusable pairing button", async () => {
    const card = await mount(bluetooth({ [PAIR]: "unavailable" }));
    expect(actions(card)).toHaveLength(1);
  });

  it.each([
    ["unusable power", bluetooth({ [BT]: "unavailable" })],
    ["offline receiver", bluetooth({}, playing({}, "off"))],
    ["no power switch", salon()],
  ])("hides the block: %s", async (_, hass) => {
    const card = await mount(hass);
    expect($(card, ".bluetooth")).toBeNull();
  });
});

describe("odio-card power", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  const OFF = "button.salon_power_off";
  const REBOOT = "button.salon_reboot";

  const power = (states: Record<string, string> = {}, receiver = playing({}, "idle")) => {
    const hass = salon(receiver);
    for (const [id, key] of [
      [OFF, "power_off"],
      [REBOOT, "reboot"],
    ]) {
      hass.entities[id] = { ...btEntry, entity_id: id, translation_key: key };
      hass.states[id] = state(id);
      hass.states[id].state = states[id] ?? "unknown";
    }
    return hass;
  };

  const trigger = (card: OdioCard) => button(card, "Power off or restart");
  const dialog = (card: OdioCard) => $(card, '[role="alertdialog"]');
  const choices = (card: OdioCard) => [
    ...card.shadowRoot!.querySelectorAll<HTMLButtonElement>(".confirm button"),
  ];
  const labels = (card: OdioCard) => choices(card).map((choice) => choice.textContent!.trim());
  const focused = (card: OdioCard) => card.shadowRoot!.activeElement;
  const press = (card: OdioCard, key: string, shiftKey = false, repeat = false) => {
    const event = new KeyboardEvent("keydown", {
      key,
      shiftKey,
      repeat,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    focused(card)!.dispatchEvent(event);
    return event;
  };

  async function open(hass: HomeAssistant, config: Record<string, unknown> = {}) {
    const card = await mount(hass, config);
    trigger(card)!.click();
    await card.updateComplete;
    return card;
  }

  it("sits before the more-info button", async () => {
    const card = await mount(power());
    expect(trigger(card)!.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger(card)!.classList.contains("icon-button")).toBe(true);
    expect(trigger(card)!.nextElementSibling).toBe(button(card, "More information"));
    expect(dialog(card)).toBeNull();
  });

  it.each([
    ["no power entity", salon()],
    ["both unusable", power({ [OFF]: "unavailable", [REBOOT]: "unavailable" })],
    ["receiver off", power({}, playing({}, "off"))],
    ["receiver unavailable", power({}, playing({}, "unavailable"))],
  ])("has no power button: %s", async (_, hass) => {
    const card = await mount(hass);
    expect(trigger(card)).toBeNull();
  });

  it("confirms with both actions", async () => {
    const card = await open(power(), { name: "Kitchen" });
    const box = dialog(card)!;
    expect(box.getAttribute("aria-modal")).toBe("true");
    const byId = (attribute: string) =>
      card.shadowRoot!.getElementById(box.getAttribute(attribute)!)!.textContent!.trim();
    expect(byId("aria-labelledby")).toBe("Power off Kitchen?");
    expect(byId("aria-describedby")).toBe("Home Assistant cannot turn it back on.");
    expect(labels(card)).toEqual(["Power off", "Restart", "Cancel"]);
    expect(choices(card)[0].querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("offers only a restart without power off", async () => {
    const card = await open(power({ [OFF]: "unavailable" }));
    expect(text(card, ".confirm h2")).toBe("Restart odio-salon?");
    expect($(card, ".confirm p")).toBeNull();
    expect(dialog(card)!.hasAttribute("aria-describedby")).toBe(false);
    expect(labels(card)).toEqual(["Restart", "Cancel"]);
  });

  it("offers only a power off without restart", async () => {
    const card = await open(power({ [REBOOT]: "unavailable" }));
    expect(labels(card)).toEqual(["Power off", "Cancel"]);
  });

  it.each([
    ["Cancel", (card: OdioCard) => choices(card)[2].click()],
    ["Escape", (card: OdioCard) => void press(card, "Escape")],
  ])("moves focus in, and back on %s", async (_, close) => {
    const hass = power();
    const card = await open(hass);
    expect(focused(card)).toBe(choices(card)[2]);
    close(card);
    await card.updateComplete;
    expect(dialog(card)).toBeNull();
    expect(focused(card)).toBe(trigger(card));
    expect(hass.callService).not.toHaveBeenCalled();
  });

  it("closes when detached", async () => {
    const card = await open(power());
    card.remove();
    document.body.append(card);
    await card.updateComplete;
    expect(dialog(card)).toBeNull();
  });

  it("keeps Tab within its buttons", async () => {
    const card = await open(power());
    const [first, second, last] = choices(card);
    expect(press(card, "Tab").defaultPrevented).toBe(true);
    expect(focused(card)).toBe(first);
    press(card, "Tab");
    expect(focused(card)).toBe(second);
    press(card, "Tab");
    expect(focused(card)).toBe(last);
    press(card, "Tab");
    press(card, "Tab", true);
    expect(focused(card)).toBe(last);
    // a click on the backdrop focuses the dialog itself
    dialog(card)!.focus();
    press(card, "Tab", true);
    expect(focused(card)).toBe(last);
    dialog(card)!.focus();
    press(card, "Tab");
    expect(focused(card)).toBe(first);
  });

  it.each(["Enter", " "])("ignores a held %j", async (key) => {
    const card = await open(power());
    for (const choice of choices(card)) {
      choice.focus();
      expect(press(card, key).defaultPrevented).toBe(false);
      expect(press(card, key, false, true).defaultPrevented).toBe(true);
    }
  });

  it.each([
    [0, OFF],
    [1, REBOOT],
  ])("presses the action %i and closes", async (index, entity_id) => {
    const hass = power();
    const card = await open(hass);
    choices(card)[index].click();
    await card.updateComplete;
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith("button", "press", { entity_id });
    expect(dialog(card)).toBeNull();
    expect(focused(card)).toBe(trigger(card));
  });

  const gone = power();
  delete gone.states[RECEIVER];

  it.each([
    ["receiver off", power({}, playing({}, "off"))],
    ["receiver unavailable", power({}, playing({}, "unavailable"))],
    ["receiver missing", gone],
    ["power unusable", power({ [OFF]: "unavailable", [REBOOT]: "unavailable" })],
  ])("closes for good: %s", async (_, next) => {
    const hass = power();
    const card = await open(hass);
    await update(card, { ...next, entities: hass.entities });
    expect(dialog(card)).toBeNull();
    await update(card, hass);
    expect(dialog(card)).toBeNull();
  });

  it("keeps focus inside when the focused action disappears", async () => {
    const hass = power();
    const card = await open(hass);
    choices(card)[0].focus();
    await update(card, { ...power({ [OFF]: "unavailable" }), entities: hass.entities });
    expect(labels(card)).toEqual(["Restart", "Cancel"]);
    expect(focused(card)).toBe(choices(card)[1]);
  });

  it("does not take focus back on a later update", async () => {
    const hass = power();
    const card = await open(hass);
    (focused(card) as HTMLElement).blur();
    await update(card, { ...hass, themes: { darkMode: true } });
    expect(focused(card)).toBeNull();
  });
});
