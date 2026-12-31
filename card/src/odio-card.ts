import { css, html, LitElement, nothing, type PropertyValues } from "lit";

import { bluetoothStyles, bluetoothTemplate } from "./bluetooth";
import { configForm, isOdioReceiver } from "./editor";
import { icon } from "./icons";
import { findSiblings, type OdioSiblings } from "./lookup";
import { outputsStyles, outputsTemplate } from "./outputs";
import { playbackStyles, playbackTemplate } from "./playback";
import { t, tLang } from "./strings";
import { cardStyles } from "./styles";
import type { HomeAssistant, OdioCardConfig } from "./types";
import { bluetoothView, outputsView, playbackView, progress, type PlaybackView } from "./view";

const TYPE = "odio-card";

const layoutStyles = css`
  :host {
    display: block;
  }

  ha-card {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 16px;
  }

  ha-card:empty {
    padding: 0;
  }

  header {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .heading {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .name {
    font-size: 18px;
    font-weight: 500;
  }

  button {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .icon-button {
    flex: none;
    width: 44px;
    height: 44px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
  }

  button:focus-visible {
    outline: 2px solid var(--primary-text-color);
    outline-offset: 2px;
  }

  button svg {
    width: 24px;
    height: 24px;
  }

  svg {
    fill: currentColor;
  }
`;

const cardConfig = (entity: string): OdioCardConfig => ({ type: `custom:${TYPE}`, entity });

export class OdioCard extends LitElement {
  static properties = {
    hass: { attribute: false },
    _config: { state: true },
  };

  declare hass?: HomeAssistant;
  declare _config?: OdioCardConfig;

  static styles = [cardStyles, layoutStyles, playbackStyles, outputsStyles, bluetoothStyles];

  private _found?: { entities: HomeAssistant["entities"]; siblings: OdioSiblings };
  private _timer?: ReturnType<typeof setInterval>;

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

  connectedCallback(): void {
    super.connectedCallback();
    // updated() restarts the timer
    this.requestUpdate();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._stopTimer();
  }

  protected shouldUpdate(changed: PropertyValues): boolean {
    const old = changed.get("hass") as HomeAssistant | undefined;
    const hass = this.hass;
    if (changed.size !== 1 || !old || !hass || !this._config) return true;
    if (
      old.language !== hass.language ||
      old.themes.darkMode !== hass.themes.darkMode ||
      old.entities !== hass.entities ||
      old.devices !== hass.devices
    ) {
      return true;
    }
    const { deviceId, btDevices, ...ids } = this._siblings(hass, this._config.entity);
    return [...Object.values(ids), ...btDevices].some((id) => old.states[id] !== hass.states[id]);
  }

  protected willUpdate(): void {
    this.setAttribute("accent", this._config?.accent ?? "odio");
    this.toggleAttribute("dark", this.hass?.themes.darkMode ?? false);
  }

  protected updated(): void {
    if (this.isConnected && this._progressing()) {
      this._timer ??= setInterval(() => this.requestUpdate(), 1000);
    } else {
      this._stopTimer();
    }
  }

  private _progressing(): boolean {
    const { hass, _config: config } = this;
    if (!hass || !config) return false;
    const view = playbackView(hass, config.entity);
    return (
      view.kind === "player" &&
      view.playing &&
      progress(hass.states[config.entity], Date.now()) !== null
    );
  }

  render() {
    const { hass, _config: config } = this;
    if (!hass || !config) return html`<ha-card></ha-card>`;
    const view = playbackView(hass, config.entity);
    if (view.kind === "missing") {
      return html`<hui-warning>${t(hass, "entity_missing", { entity: config.entity })}</hui-warning>`;
    }
    return html`<ha-card>
      ${this._header(hass, config, view)}
      ${view.kind === "player"
        ? playbackTemplate(hass, view, progress(hass.states[config.entity], Date.now()), (service) =>
            this._call(service),
          )
        : nothing}
      ${view.kind === "offline"
        ? nothing
        : [this._outputs(hass, config.entity), this._bluetooth(hass, config.entity)]}
    </ha-card>`;
  }

  private _outputs(hass: HomeAssistant, receiver: string) {
    const view = outputsView(hass.states[receiver], t(hass, "volume"));
    return view
      ? outputsTemplate(hass, view, (service, data) => this._call(service, data))
      : nothing;
  }

  private _bluetooth(hass: HomeAssistant, receiver: string) {
    const siblings = this._siblings(hass, receiver);
    const view = bluetoothView(hass, siblings);
    return view
      ? bluetoothTemplate(
          hass,
          view,
          siblings.btPower!,
          siblings.pairing,
          (domain, service, entity) =>
            void this.hass?.callService(domain, service, { entity_id: entity }),
        )
      : nothing;
  }

  private _header(hass: HomeAssistant, config: OdioCardConfig, view: PlaybackView) {
    const { deviceId } = this._siblings(hass, config.entity);
    const device = deviceId ? hass.devices[deviceId] : undefined;
    const name = config.name ?? device?.name_by_user ?? device?.name ?? config.entity;
    return html`<header>
      <div class="heading">
        <div class="name">${name}</div>
        <div class="status secondary">${this._status(hass, view)}</div>
      </div>
      <button
        type="button"
        class="icon-button"
        aria-label=${t(hass, "more_info")}
        @click=${this._moreInfo}
      >
        ${icon("more")}
      </button>
    </header>`;
  }

  private _status(hass: HomeAssistant, view: PlaybackView): string {
    switch (view.kind) {
      case "player":
        return t(hass, view.playing ? "playing" : "paused");
      case "remote":
        return view.label;
      case "idle":
        return t(hass, "nothing_playing");
      default:
        return t(hass, "offline");
    }
  }

  private _siblings(hass: HomeAssistant, receiver: string): OdioSiblings {
    // HA replaces hass.entities on any registry change
    if (this._found?.entities !== hass.entities || this._found.siblings.receiver !== receiver) {
      this._found = { entities: hass.entities, siblings: findSiblings(hass, receiver) };
    }
    return this._found.siblings;
  }

  private _call(service: string, data?: Record<string, unknown>): void {
    void this.hass?.callService("media_player", service, {
      entity_id: this._config?.entity,
      ...data,
    });
  }

  private _moreInfo(): void {
    this.dispatchEvent(
      new CustomEvent("hass-more-info", {
        detail: { entityId: this._config?.entity },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private _stopTimer(): void {
    clearInterval(this._timer);
    this._timer = undefined;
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
