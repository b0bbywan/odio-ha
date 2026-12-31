import { describe, expect, it, vi } from "vitest";

import { OdioCard } from "../src/odio-card";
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

  it("renders an empty ha-card", async () => {
    const card = document.createElement("odio-card") as OdioCard;
    card.setConfig({ type: "custom:odio-card", entity: "media_player.odio_salon" });
    document.body.append(card);
    await card.updateComplete;
    expect(card.shadowRoot!.querySelector("ha-card")).not.toBeNull();
    card.remove();
  });

  it("survives a second load", async () => {
    vi.resetModules();
    await expect(import("../src/odio-card")).resolves.toBeDefined();
    expect(window.customCards!.filter((card) => card.type === "odio-card")).toHaveLength(1);
  });
});
