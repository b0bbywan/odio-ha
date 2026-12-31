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
  open: boolean,
  setOpen: (open: boolean) => void,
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

  const current = view.fallback ?? view.rows.find((row) => row.active)?.name;
  const others = view.canSelect ? view.rows.filter((row) => !row.active) : [];

  // keyed, so a slider holding a value never moves to another output
  return html`<div class="outputs">
    ${current === undefined ? nothing : keyed(current, active(current))}
    ${others.length
      ? html`<button
            type="button"
            class="output-toggle secondary"
            aria-expanded=${open ? "true" : "false"}
            aria-controls="output-list"
            @click=${() => setOpen(!open)}
          >
            <span>${t(hass, "change_output")}</span>${icon("chevron")}
          </button>
          <div id="output-list" class="output-list" ?hidden=${!open}>
            ${open
              ? repeat(
                  others,
                  (row) => row.name,
                  ({ name }) =>
                    html`<button
                      type="button"
                      class="output secondary"
                      @click=${() => {
                        call("select_source", { source: name });
                        setOpen(false);
                      }}
                    >
                      ${icon("speaker")}<span>${name}</span>
                    </button>`,
                )
              : nothing}
          </div>`
      : nothing}
  </div>`;
}

export const outputsStyles = css`
  .outputs,
  .output-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .output-list[hidden] {
    display: none;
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

  .output-toggle,
  .output:not(.active) {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    padding: 0 16px;
    border-radius: 12px;
    text-align: start;
  }

  .output-toggle {
    width: 100%;
  }

  .output-toggle span {
    flex: 1;
    min-width: 0;
  }

  .output-toggle[aria-expanded="true"] svg {
    transform: rotate(180deg);
  }

  .output-toggle svg,
  .output:not(.active) svg {
    flex: none;
  }

  .output:not(.active) span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
`;
