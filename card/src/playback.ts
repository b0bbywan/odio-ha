import { css, html, nothing, svg } from "lit";

import { t } from "./strings";
import type { HomeAssistant } from "./types";
import type { PlaybackView } from "./view";

// Material Design icon paths
const PATHS = {
  note: "M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z",
  previous: "M6 6h2v12H6zm3.5 6 8.5 6V6z",
  next: "M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z",
  play: "M8 5v14l11-7z",
  pause: "M6 19h4V5H6v14zm8-14v14h4V5h-4z",
  more: "M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
};

export const icon = (name: keyof typeof PATHS) =>
  html`<svg viewBox="0 0 24 24" aria-hidden="true">${svg`<path d=${PATHS[name]} />`}</svg>`;

const time = (seconds: number): string => {
  const total = Math.floor(seconds);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
};

export function playbackTemplate(
  hass: HomeAssistant,
  view: Extract<PlaybackView, { kind: "player" }>,
  position: { position: number; duration: number } | null,
  call: (service: string) => void,
) {
  const button = (name: "previous" | "play" | "pause" | "next", service: string, main = false) =>
    html`<button
      type="button"
      class=${main ? "main" : ""}
      aria-label=${t(hass, name)}
      @click=${() => call(service)}
    >
      ${icon(name)}
    </button>`;

  return html`<div class="playback">
    <div class="media">
      <div class="artwork">
        ${view.picture ? html`<img src=${view.picture} alt="" />` : icon("note")}
      </div>
      <div class="info">
        <div class="title">${view.title}</div>
        ${view.artist ? html`<div class="artist secondary">${view.artist}</div>` : nothing}
        ${view.app && view.app !== view.title
          ? html`<div class="app secondary">${view.app}</div>`
          : nothing}
      </div>
    </div>
    ${position
      ? html`<div class="progress">
          <div class="bar">
            <div style="width: ${(position.position / position.duration) * 100}%"></div>
          </div>
          <div class="times secondary">
            <span class="elapsed">${time(position.position)}</span>
            <span class="total">${time(position.duration)}</span>
          </div>
        </div>`
      : nothing}
    <div class="transport">
      ${view.canPrev ? button("previous", "media_previous_track") : nothing}
      ${view.playing
        ? view.canPause
          ? button("pause", "media_pause", true)
          : nothing
        : view.canPlay
          ? button("play", "media_play", true)
          : nothing}
      ${view.canNext ? button("next", "media_next_track") : nothing}
    </div>
  </div>`;
}

export const playbackStyles = css`
  .playback {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .media {
    display: flex;
    align-items: center;
    gap: 16px;
  }

  .artwork {
    flex: none;
    width: 120px;
    height: 120px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    border-radius: 12px;
    background: var(--secondary-background-color);
    color: var(--secondary-text-color);
  }

  .artwork img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .artwork svg {
    width: 48px;
    height: 48px;
  }

  .info {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .title {
    font-size: 22px;
    line-height: 1.25;
  }

  .app {
    font-size: 12px;
  }

  .bar {
    height: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: var(--divider-color);
  }

  .bar div {
    height: 100%;
    background: var(--odio-accent);
  }

  .times {
    display: flex;
    justify-content: space-between;
    margin-top: 4px;
    font-size: 12px;
  }

  .transport {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 16px;
  }

  .transport .main {
    width: 56px;
    height: 56px;
    background: var(--odio-accent);
    color: var(--odio-on-accent);
  }
`;
