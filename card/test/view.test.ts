import { describe, expect, it } from "vitest";

import type { HassEntity, HomeAssistant } from "../src/types";
import {
  NEXT_TRACK,
  outputsView,
  PAUSE,
  PLAY,
  playbackView,
  PREVIOUS_TRACK,
  progress,
  SELECT_SOURCE,
  VOLUME_MUTE,
  VOLUME_SET,
} from "../src/view";

const RECEIVER = "media_player.odio_salon";

const entity = (state: string, attributes: Record<string, unknown> = {}): HassEntity => ({
  entity_id: RECEIVER,
  state,
  attributes,
});

const view = (stateObj?: HassEntity, language = "en") =>
  playbackView(
    { states: stateObj ? { [RECEIVER]: stateObj } : {}, language } as unknown as HomeAssistant,
    RECEIVER,
  );

describe("playbackView", () => {
  it("has the media_player feature values", () => {
    expect([PAUSE, VOLUME_SET, VOLUME_MUTE, PREVIOUS_TRACK, NEXT_TRACK, SELECT_SOURCE, PLAY]).toEqual(
      [1, 4, 8, 16, 32, 2048, 16384],
    );
  });

  it("describes the active player", () => {
    const attributes = {
      active_player: true,
      media_title: "Song",
      media_artist: "Band",
      app_name: "Spotify",
      entity_picture: "/cover",
      supported_features: PAUSE | PLAY | NEXT_TRACK,
    };
    expect(view(entity("playing", attributes))).toEqual({
      kind: "player",
      title: "Song",
      artist: "Band",
      app: "Spotify",
      picture: "/cover",
      playing: true,
      canPlay: true,
      canPause: true,
      canPrev: false,
      canNext: true,
    });
    expect(view(entity("paused", attributes))).toMatchObject({ kind: "player", playing: false });
  });

  it.each([
    ["paused", { app_name: "Spotify" }, "Spotify"],
    ["paused", {}, "Paused"],
    ["playing", {}, "Playing"],
  ])("falls back for a %s player without a title %o", (state, extra, title) => {
    expect(view(entity(state, { active_player: true, ...extra }))).toMatchObject({ title });
  });

  it("localizes the title fallback", () => {
    expect(view(entity("paused", { active_player: true }), "fr")).toMatchObject({
      title: "En pause",
    });
  });

  it.each([
    [["Tunnel for me@laptop"], "Tunnel for me@laptop"],
    [["a", "b"], "Playing"],
    [[], "Playing"],
    [undefined, "Playing"],
  ])("names a remote client only when there is exactly one (%o)", (clients, label) => {
    const attributes = { active_player: false, playing_remote_clients: clients };
    expect(view(entity("playing", attributes))).toEqual({ kind: "remote", label });
  });

  it("does not infer a player without active_player", () => {
    const attributes = { media_title: "Song", app_name: "Spotify", supported_features: PLAY };
    expect(view(entity("playing", attributes))).toEqual({ kind: "remote", label: "Playing" });
    expect(view(entity("paused", attributes))).toEqual({ kind: "idle" });
  });

  it.each([
    ["idle", "idle"],
    ["off", "offline"],
    ["unavailable", "offline"],
    ["unknown", "offline"],
  ])("maps %s to %s", (state, kind) => {
    expect(view(entity(state))).toEqual({ kind });
  });

  it("reports a missing entity", () => {
    expect(view()).toEqual({ kind: "missing" });
  });
});

describe("progress", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  const at = (offset: number) => new Date(now + offset * 1000).toISOString();
  const media = (state: string, extra: Record<string, unknown> = {}) =>
    entity(state, {
      media_position: 10,
      media_duration: 200,
      media_position_updated_at: at(-5),
      ...extra,
    });

  it("extrapolates while playing", () => {
    expect(progress(media("playing"), now)).toEqual({ position: 15, duration: 200 });
  });

  it("holds while paused", () => {
    expect(progress(media("paused"), now)).toEqual({ position: 10, duration: 200 });
  });

  it.each([
    { media_duration: undefined },
    { media_duration: 0 },
    { media_position: undefined },
  ])("is hidden without duration or position %o", (extra) => {
    expect(progress(media("playing", extra), now)).toBeNull();
  });

  it.each([
    [{ media_position_updated_at: at(30) }, 10],
    [{ media_position_updated_at: undefined }, 10],
    [{ media_position_updated_at: at(-500) }, 200],
    [{ media_position: -20 }, 0],
  ])("stays within the track %o", (extra, position) => {
    expect(progress(media("playing", extra), now)).toEqual({ position, duration: 200 });
  });
});

describe("outputsView", () => {
  const outputs = (attributes: Record<string, unknown>) =>
    outputsView(entity("idle", { supported_features: VOLUME_SET, ...attributes }), "Volume");
  const list = ["HDMI", "Speaker"];

  it("lists the outputs in order, marking the source", () => {
    expect(outputs({ source_list: list, source: "Speaker", volume_level: 0.4 })).toEqual({
      rows: [
        { name: "HDMI", active: false },
        { name: "Speaker", active: true },
      ],
      volume: 0.4,
      muted: false,
      canMute: false,
      canSelect: false,
    });
  });

  it("marks no row for a source outside the list", () => {
    const view = outputs({ source_list: list, source: "Gone", volume_level: 0.4 })!;
    expect(view.rows.map((row) => row.active)).toEqual([false, false]);
    expect(view.volume).toBe(0.4);
  });

  it("falls back to a single volume row", () => {
    expect(outputs({})).toEqual({
      rows: [{ name: "Volume", active: true }],
      volume: undefined,
      muted: false,
      canMute: false,
      canSelect: false,
    });
  });

  it("reads mute", () => {
    const view = outputs({
      supported_features: VOLUME_SET | VOLUME_MUTE,
      is_volume_muted: true,
    })!;
    expect([view.muted, view.canMute]).toEqual([true, true]);
  });

  it("is absent without volume control", () => {
    expect(outputs({ supported_features: SELECT_SOURCE, source_list: list })).toBeNull();
  });
});
