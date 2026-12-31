import type { HomeAssistant } from "./types";

const EN = {
  offline: "Offline",
  nothing_playing: "Nothing playing",
  playing: "Playing",
  paused: "Paused",
  volume: "Volume",
  mute: "Mute",
  unmute: "Unmute",
  change_output: "Change output",
  previous: "Previous track",
  next: "Next track",
  play: "Play",
  pause: "Pause",
  more_info: "More information",
  power_menu: "Power off or restart",
  bt_off: "Off",
  bt_visible: "Visible",
  bt_connected: "Connected to {name}",
  bt_idle: "Nothing connected",
  bt_connect: "Connect {name}",
  bt_make_visible: "Make visible",
  power_title: "Power off {name}?",
  restart_title: "Restart {name}?",
  power_warning: "Home Assistant cannot turn it back on.",
  power_off: "Power off",
  restart: "Restart",
  cancel: "Cancel",
  entity_missing: "Entity not found: {entity}",
  accent: "Accent color",
  accent_odio: "Odio",
  accent_theme: "Theme",
  card_description: "Playback, outputs, Bluetooth and power for one Odio",
};

export type StringKey = keyof typeof EN;

const FR: Record<StringKey, string> = {
  offline: "Hors ligne",
  nothing_playing: "Rien en lecture",
  playing: "En lecture",
  paused: "En pause",
  volume: "Volume",
  mute: "Couper le son",
  unmute: "Rétablir le son",
  change_output: "Changer de sortie",
  previous: "Piste précédente",
  next: "Piste suivante",
  play: "Lecture",
  pause: "Pause",
  more_info: "Plus d'informations",
  power_menu: "Éteindre ou redémarrer",
  bt_off: "Désactivé",
  bt_visible: "Visible",
  bt_connected: "Connecté à {name}",
  bt_idle: "Aucun appareil connecté",
  bt_connect: "Connecter {name}",
  bt_make_visible: "Rendre visible",
  power_title: "Éteindre {name} ?",
  restart_title: "Redémarrer {name} ?",
  power_warning: "Home Assistant ne pourra pas le rallumer.",
  power_off: "Éteindre",
  restart: "Redémarrer",
  cancel: "Annuler",
  entity_missing: "Entité introuvable : {entity}",
  accent: "Couleur d'accent",
  accent_odio: "Odio",
  accent_theme: "Thème",
  card_description: "Lecture, sorties, Bluetooth et alimentation d'un Odio",
};

export function tLang(
  language: string | undefined,
  key: StringKey,
  vars: Record<string, string> = {},
): string {
  const strings = language?.split("-")[0] === "fr" ? FR : EN;
  return strings[key].replace(/\{(\w+)\}/g, (match, name: string) => vars[name] ?? match);
}

export function t(hass: HomeAssistant, key: StringKey, vars?: Record<string, string>): string {
  return tLang(hass.language, key, vars);
}
