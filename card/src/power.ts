import { css, html, nothing } from "lit";

import { icon } from "./icons";
import { t } from "./strings";
import type { HomeAssistant } from "./types";

export interface PowerActions {
  powerOff?: string;
  reboot?: string;
}

function onKeydown(event: KeyboardEvent, close: () => void): void {
  // a held key must not confirm
  if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
  if (event.key !== "Escape" && event.key !== "Tab") return;
  event.preventDefault();
  if (event.key === "Escape") {
    // an enclosing HA dialog must stay open
    event.stopPropagation();
    close();
    return;
  }
  const dialog = event.currentTarget as HTMLElement;
  const buttons = [...dialog.querySelectorAll("button")];
  const current = buttons.indexOf(event.target as HTMLButtonElement);
  const last = buttons.length - 1;
  const next = event.shiftKey
    ? current > 0
      ? current - 1
      : last
    : current < last
      ? current + 1
      : 0;
  buttons[next].focus();
}

export function powerTemplate(
  hass: HomeAssistant,
  name: string,
  { powerOff, reboot }: PowerActions,
  press: (entity: string) => void,
  close: () => void,
) {
  // tabindex keeps Escape working after a click on the backdrop
  return html`<div
    class="confirm"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="confirm-title"
    aria-describedby=${powerOff ? "confirm-warning" : nothing}
    tabindex="-1"
    @keydown=${(event: KeyboardEvent) => onKeydown(event, close)}
  >
    <h2 id="confirm-title">
      ${t(hass, powerOff ? "power_title" : "restart_title", { name })}
    </h2>
    ${powerOff
      ? html`<p id="confirm-warning" class="secondary">${t(hass, "power_warning")}</p>`
      : nothing}
    ${powerOff
      ? html`<button type="button" class="power-off" @click=${() => press(powerOff)}>
          ${icon("power")} ${t(hass, "power_off")}
        </button>`
      : nothing}
    ${reboot
      ? html`<button type="button" class="restart" @click=${() => press(reboot)}>
          ${t(hass, "restart")}
        </button>`
      : nothing}
    <button type="button" class="cancel" @click=${close}>${t(hass, "cancel")}</button>
  </div>`;
}

export const powerStyles = css`
  ha-card {
    position: relative;
  }

  /* A short card must grow to hold the overlay */
  ha-card:has(.confirm) {
    min-height: 300px;
  }

  .confirm {
    position: absolute;
    inset: 0;
    z-index: 1;
    display: flex;
    flex-direction: column;
    justify-content: safe center;
    gap: 8px;
    padding: 24px;
    overflow: auto;
    border-radius: inherit;
    background: var(--ha-card-background, var(--card-background-color));
  }

  .confirm h2 {
    margin: 0;
    font-size: 22px;
    font-weight: 500;
    line-height: 28px;
    overflow-wrap: anywhere;
  }

  .confirm p {
    margin: 0 0 16px;
    font-size: 15px;
    line-height: 22px;
  }

  .confirm button {
    flex: none;
    width: 100%;
    height: 48px;
    border-radius: 12px;
  }

  .confirm .power-off,
  .confirm .restart {
    background: var(--secondary-background-color);
  }

  .confirm .power-off {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    border: 2px solid var(--error-color);
    color: var(--primary-text-color);
  }

  .confirm .power-off svg {
    fill: var(--error-color);
  }
`;
