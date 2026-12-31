import { css, html, LitElement, type PropertyValues } from "lit";

import { icon } from "./icons";

const TAG = "odio-volume-slider";
const HOLD_MS = 2000;

const percent = (value: number): number => Math.round(value * 100);

export class OdioVolumeSlider extends LitElement {
  static properties = {
    value: { type: Number },
    label: {},
    _local: { state: true },
  };

  declare value: number;
  declare label: string;
  declare _local?: number;

  private _dragging = false;
  private _pointer?: number;
  private _before?: number;
  private _hold?: ReturnType<typeof setTimeout>;

  static styles = css`
    :host {
      display: block;
    }

    .bar {
      position: relative;
      height: 56px;
      overflow: hidden;
      border-radius: 12px;
      background: var(--secondary-background-color);
      cursor: pointer;
      user-select: none;
      -webkit-user-select: none;
      /* a vertical swipe scrolls the page and cancels the pointer */
      touch-action: pan-y;
    }

    .bar:has(input:focus-visible) {
      outline: 2px solid var(--primary-text-color);
      outline-offset: -2px;
    }

    /* translucent so the text keeps the theme's contrast */
    .fill {
      position: absolute;
      inset: 0 auto 0 0;
      background: var(--odio-accent);
      opacity: 0.3;
    }

    .content {
      position: relative;
      display: flex;
      align-items: center;
      gap: 12px;
      height: 100%;
      padding: 0 16px;
    }

    svg {
      flex: none;
      width: 24px;
      height: 24px;
      fill: currentColor;
    }

    .name {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    input {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      margin: 0;
      opacity: 0;
      /* for keys and assistive tech; WebKit only drags a range by its thumb */
      pointer-events: none;
    }
  `;

  constructor() {
    super();
    this.value = 0;
    this.label = "";
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._dragging = false;
    this._pointer = undefined;
    this._release();
  }

  protected willUpdate(changed: PropertyValues): void {
    if (
      changed.has("value") &&
      !this._dragging &&
      this._local !== undefined &&
      percent(this.value) === percent(this._local)
    ) {
      this._release();
    }
  }

  render() {
    const shown = percent(this._local ?? this.value);
    const text = `${shown}%`;
    return html`<div
      class="bar"
      @pointerdown=${this._pointerDown}
      @pointermove=${this._pointerMove}
      @pointerup=${this._pointerEnd}
      @pointercancel=${this._pointerCancel}
    >
      <div class="fill" style="width: ${text}"></div>
      <div class="content" aria-hidden="true">
        ${icon("speaker")}<span class="name">${this.label}</span><span class="percent">${text}</span>
      </div>
      <input
        type="range"
        min="0"
        max="100"
        step="1"
        aria-label=${this.label}
        aria-valuetext=${text}
        .value=${String(shown)}
        @input=${this._input}
        @change=${this._change}
      />
    </div>`;
  }

  private _pointerDown(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0) return;
    const bar = event.currentTarget as HTMLElement;
    bar.setPointerCapture(event.pointerId);
    this._pointer = event.pointerId;
    this._before = this._local;
    this._drag(this._at(event));
  }

  private _pointerMove(event: PointerEvent): void {
    if (event.pointerId === this._pointer) this._drag(this._at(event));
  }

  private _pointerEnd(event: PointerEvent): void {
    if (event.pointerId !== this._pointer) return;
    this._pointer = undefined;
    this._drag(this._at(event));
    this._commit();
  }

  private _pointerCancel(event: PointerEvent): void {
    if (event.pointerId !== this._pointer) return;
    this._pointer = undefined;
    this._dragging = false;
    this._local = this._before;
    if (this._local !== undefined) this._startHold();
  }

  private _at(event: PointerEvent): number {
    const { left, width } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return percent(Math.min(Math.max((event.clientX - left) / width, 0), 1)) / 100;
  }

  private _input(event: Event): void {
    this._drag(Number((event.target as HTMLInputElement).value) / 100);
  }

  private _change(event: Event): void {
    this._input(event);
    this._commit();
  }

  private _drag(value: number): void {
    clearTimeout(this._hold);
    this._dragging = true;
    this._local = value;
  }

  private _commit(): void {
    this._dragging = false;
    this._startHold();
    this.dispatchEvent(new CustomEvent("volume-change", { detail: { value: this._local } }));
  }

  private _startHold(): void {
    this._hold = setTimeout(() => this._release(), HOLD_MS);
  }

  private _release(): void {
    clearTimeout(this._hold);
    this._local = undefined;
  }
}

// A manual resource may load the bundle a second time.
if (!customElements.get(TAG)) {
  customElements.define(TAG, OdioVolumeSlider);
}
