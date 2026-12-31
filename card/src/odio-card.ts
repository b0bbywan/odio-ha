import { html, LitElement } from "lit";

import { configForm, isOdioReceiver } from "./editor";
import { tLang } from "./strings";
import type { HomeAssistant, OdioCardConfig } from "./types";

const TYPE = "odio-card";

const cardConfig = (entity: string): OdioCardConfig => ({ type: `custom:${TYPE}`, entity });

export class OdioCard extends LitElement {
  static properties = {
    hass: { attribute: false },
    _config: { state: true },
  };

  declare hass?: HomeAssistant;
  declare _config?: OdioCardConfig;

  static getStubConfig(hass: HomeAssistant): OdioCardConfig {
    const receiver = Object.keys(hass.entities).find((id) => isOdioReceiver(hass, id));
    return cardConfig(receiver ?? "");
  }

  static getConfigForm() {
    // Static, without hass: HA sets <html lang> to the user's language
    return configForm(document.documentElement.lang);
  }

  setConfig(config: OdioCardConfig): void {
    if (!config.entity) {
      throw new Error("entity is required");
    }
    this._config = config;
  }

  getCardSize(): number {
    return 6;
  }

  getGridOptions() {
    return { columns: 12, rows: "auto", min_columns: 6 };
  }

  render() {
    return html`<ha-card></ha-card>`;
  }
}

// A manual resource may load the bundle a second time.
if (!customElements.get(TYPE)) {
  customElements.define(TYPE, OdioCard);
}

window.customCards ??= [];
if (!window.customCards.some((card) => card.type === TYPE)) {
  window.customCards.push({
    type: TYPE,
    name: "Odio",
    // Read by the picker, after HA has set <html lang>
    get description() {
      return tLang(document.documentElement.lang, "card_description");
    },
    preview: true,
    getEntitySuggestion: (hass, entityId) =>
      isOdioReceiver(hass, entityId) ? { config: cardConfig(entityId) } : null,
  });
}
