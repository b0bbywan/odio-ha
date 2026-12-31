import { css, html, nothing } from "lit";
import { repeat } from "lit/directives/repeat.js";

import { icon } from "./icons";
import { t } from "./strings";
import type { HomeAssistant } from "./types";
import type { BluetoothView } from "./view";

export function bluetoothTemplate(
  hass: HomeAssistant,
  view: BluetoothView,
  power: string,
  pairing: string | undefined,
  call: (domain: string, service: string, entity: string) => void,
) {
  return html`<div class="bluetooth">
    <div class="bt-row">
      ${icon("bluetooth")}
      <div class="bt-text">
        <div class="bt-title">Bluetooth</div>
        <div class="bt-status secondary">${view.status}</div>
      </div>
      <button
        type="button"
        class="bt-switch"
        role="switch"
        aria-checked=${view.on}
        aria-label="Bluetooth"
        @click=${() => call("switch", view.on ? "turn_off" : "turn_on", power)}
      >
        <span></span>
      </button>
    </div>
    ${view.on && (view.connect.length || view.pairing)
      ? html`<div class="bt-actions">
          ${repeat(
            view.connect,
            (device) => device.entity,
            (device) =>
              html`<button type="button" @click=${() => call("switch", "turn_on", device.entity)}>
                <span>${t(hass, "bt_connect", { name: device.name })}</span>
              </button>`,
          )}
          ${view.pairing
            ? html`<button
                type="button"
                aria-pressed=${view.pairing.active}
                @click=${() => call("button", "press", pairing!)}
              >
                <span>${t(hass, "bt_make_visible")}</span>
              </button>`
            : nothing}
        </div>`
      : nothing}
  </div>`;
}

export const bluetoothStyles = css`
  .bluetooth {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 16px;
    border-top: 1px solid var(--divider-color);
  }

  .bt-row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
  }

  .bt-row > svg {
    flex: none;
    width: 24px;
    height: 24px;
  }

  .bt-text {
    flex: 1;
    min-width: 0;
  }

  .bt-title {
    font-size: 15px;
    font-weight: 500;
  }

  .bt-status {
    overflow: hidden;
    font-size: 12px;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .bt-switch {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 52px;
    height: 44px;
  }

  .bt-switch span {
    position: relative;
    width: 44px;
    height: 24px;
    border-radius: 12px;
    background: var(--secondary-text-color);
  }

  .bt-switch span::after {
    content: "";
    position: absolute;
    top: 3px;
    left: 3px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--ha-card-background, var(--card-background-color));
  }

  .bt-switch[aria-checked="true"] span {
    background: var(--odio-accent);
  }

  .bt-switch[aria-checked="true"] span::after {
    left: 23px;
    background: var(--odio-on-accent);
  }

  .bt-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .bt-actions button {
    min-width: 0;
    max-width: 100%;
    height: 44px;
    padding: 0 16px;
    border-radius: 12px;
    background: var(--secondary-background-color);
  }

  .bt-actions span {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .bt-actions button[aria-pressed="true"] {
    background: color-mix(in srgb, var(--odio-accent) 20%, transparent);
    color: var(--odio-accent-text);
  }
`;
