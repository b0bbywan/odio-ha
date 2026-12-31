import { css, html, nothing } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { repeat } from "lit/directives/repeat.js";

import { icon } from "./icons";
import { t } from "./strings";
import type { HomeAssistant } from "./types";
import type { OutputsView } from "./view";
import "./volume-slider";

export function outputsTemplate(
  hass: HomeAssistant,
  view: OutputsView,
  call: (service: string, data: Record<string, unknown>) => void,
) {
  const active = (name: string) =>
    html`<div class="output active">
      <odio-volume-slider
        .value=${view.volume ?? 0}
        .label=${name}
        @volume-change=${(event: CustomEvent<{ value: number }>) =>
          call("volume_set", { volume_level: event.detail.value })}
      ></odio-volume-slider>
      ${view.canMute
        ? html`<button
            type="button"
            class="icon-button mute"
            aria-label=${t(hass, view.muted ? "unmute" : "mute")}
            @click=${() => call("volume_mute", { is_volume_muted: !view.muted })}
          >
            ${icon(view.muted ? "muted" : "volume")}
          </button>`
        : nothing}
    </div>`;

  const inactive = (name: string) => {
    const content = html`${icon("speaker")}<span>${name}</span>`;
    return view.canSelect
      ? html`<button
          type="button"
          class="output secondary"
          @click=${() => call("select_source", { source: name })}
        >
          ${content}
        </button>`
      : html`<div class="output secondary">${content}</div>`;
  };

  // keyed, so a slider holding a value never moves to another output
  return html`<div class="outputs">
    ${view.fallback === undefined ? nothing : keyed(view.fallback, active(view.fallback))}
    ${repeat(
      view.rows,
      (row) => row.name,
      (row) => (row.active ? active(row.name) : inactive(row.name)),
    )}
  </div>`;
}

export const outputsStyles = css`
  .outputs {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .output.active {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .active odio-volume-slider {
    flex: 1;
    min-width: 0;
  }

  .outputs .mute {
    width: 48px;
    height: 48px;
  }

  .output:not(.active) {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    padding: 0 16px;
    border-radius: 12px;
    text-align: start;
  }

  .output:not(.active) svg {
    flex: none;
  }

  .output:not(.active) span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
`;
