import { t } from "./strings";
import type { HassEntity, HomeAssistant } from "./types";

// media_player supported_features bits
export const PAUSE = 1;
export const VOLUME_SET = 4;
export const VOLUME_MUTE = 8;
export const PREVIOUS_TRACK = 16;
export const NEXT_TRACK = 32;
export const SELECT_SOURCE = 2048;
export const PLAY = 16384;

export type PlaybackView =
  | { kind: "missing" }
  | { kind: "offline" }
  | { kind: "idle" }
  | { kind: "remote"; label: string }
  | {
      kind: "player";
      title: string;
      artist?: string;
      app?: string;
      picture?: string;
      playing: boolean;
      canPlay: boolean;
      canPause: boolean;
      canPrev: boolean;
      canNext: boolean;
    };

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value ? value : undefined;

export function playbackView(hass: HomeAssistant, receiver: string): PlaybackView {
  const stateObj = hass.states[receiver];
  if (!stateObj) return { kind: "missing" };
  const { state, attributes } = stateObj;
  if (state === "off" || state === "unavailable" || state === "unknown") {
    return { kind: "offline" };
  }
  const playing = state === "playing";
  if (!playing && state !== "paused") return { kind: "idle" };

  // absent on an integration older than the card
  if (attributes.active_player !== true) {
    if (!playing) return { kind: "idle" };
    const clients = attributes.playing_remote_clients;
    const only = Array.isArray(clients) && clients.length === 1 ? text(clients[0]) : undefined;
    return { kind: "remote", label: only ?? t(hass, "playing") };
  }

  const features = Number(attributes.supported_features ?? 0);
  const app = text(attributes.app_name);
  return {
    kind: "player",
    title: text(attributes.media_title) ?? app ?? t(hass, playing ? "playing" : "paused"),
    artist: text(attributes.media_artist),
    app,
    picture: text(attributes.entity_picture),
    playing,
    canPlay: (features & PLAY) !== 0,
    canPause: (features & PAUSE) !== 0,
    canPrev: (features & PREVIOUS_TRACK) !== 0,
    canNext: (features & NEXT_TRACK) !== 0,
  };
}

export function progress(
  stateObj: HassEntity,
  now: number,
): { position: number; duration: number } | null {
  const { media_position, media_duration, media_position_updated_at } = stateObj.attributes;
  if (typeof media_position !== "number" || typeof media_duration !== "number") return null;
  if (!(media_duration > 0)) return null;
  let position = media_position;
  if (stateObj.state === "playing") {
    const elapsed = (now - Date.parse(String(media_position_updated_at))) / 1000;
    // false for a missing date or one ahead of this clock
    if (elapsed > 0) position += elapsed;
  }
  return { position: Math.min(Math.max(position, 0), media_duration), duration: media_duration };
}

export interface OutputsView {
  rows: { name: string; active: boolean }[];
  volume?: number;
  muted: boolean;
  canMute: boolean;
  canSelect: boolean;
  // label of the slider shown when no row is active
  fallback?: string;
}

export function outputsView(stateObj: HassEntity, volumeLabel: string): OutputsView | null {
  const { supported_features, source_list, source, volume_level, is_volume_muted } =
    stateObj.attributes;
  const features = Number(supported_features ?? 0);
  if (!(features & VOLUME_SET)) return null;
  const names = Array.isArray(source_list) ? [...new Set(source_list as string[])] : [];
  const rows = names.length
    ? names.map((name) => ({ name, active: name === source }))
    : [{ name: volumeLabel, active: true }];
  const volume = typeof volume_level === "number" ? volume_level : undefined;
  return {
    rows,
    volume,
    muted: is_volume_muted === true,
    canMute: (features & VOLUME_MUTE) !== 0,
    canSelect: (features & SELECT_SOURCE) !== 0,
    fallback:
      volume === undefined || rows.some((row) => row.active)
        ? undefined
        : typeof source === "string" && source
          ? source
          : volumeLabel,
  };
}
