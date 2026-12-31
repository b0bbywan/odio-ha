import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../src/volume-slider";
import { OdioVolumeSlider } from "../src/volume-slider";

async function mount(value = 0.4) {
  const slider = document.createElement("odio-volume-slider") as OdioVolumeSlider;
  slider.value = value;
  slider.label = "Speaker";
  const changes = vi.fn();
  slider.addEventListener("volume-change", (event) => changes((event as CustomEvent).detail));
  document.body.append(slider);
  await slider.updateComplete;
  const input = slider.shadowRoot!.querySelector("input")!;
  const fire = async (type: string, percent?: number) => {
    if (percent !== undefined) input.value = String(percent);
    input.dispatchEvent(new Event(type));
    await slider.updateComplete;
  };
  const set = async (next: number) => {
    slider.value = next;
    await slider.updateComplete;
  };
  const percent = () => slider.shadowRoot!.querySelector(".percent")!.textContent;
  return { slider, input, changes, fire, set, percent };
}

describe("odio-volume-slider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it("is a named native range", async () => {
    const { slider, input, percent, fire } = await mount(0.416);
    expect(input.type).toBe("range");
    expect([input.min, input.max, input.step, input.value]).toEqual(["0", "100", "1", "42"]);
    expect(input.getAttribute("aria-label")).toBe("Speaker");
    expect(input.getAttribute("aria-valuetext")).toBe("42%");
    expect(percent()).toBe("42%");
    expect(slider.shadowRoot!.querySelector(".name")!.textContent).toBe("Speaker");
    await fire("input", 70);
    expect(input.getAttribute("aria-valuetext")).toBe("70%");
    expect(percent()).toBe("70%");
    expect(slider.shadowRoot!.querySelector<HTMLElement>(".fill")!.style.width).toBe("70%");
  });

  it("fires on release only", async () => {
    const { changes, fire } = await mount();
    await fire("input", 50);
    await fire("input", 70);
    expect(changes).not.toHaveBeenCalled();
    await fire("change", 70);
    expect(changes).toHaveBeenCalledExactlyOnceWith({ value: 0.7 });
  });

  it("ignores outside values while dragging", async () => {
    const { input, fire, set, percent } = await mount();
    await fire("input", 70);
    await set(0.2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(input.value).toBe("70");
    expect(percent()).toBe("70%");
  });

  it("holds the released value until the state matches", async () => {
    const { input, fire, set } = await mount();
    await fire("input", 70);
    await fire("change", 70);
    await set(0.2);
    expect(input.value).toBe("70");
    await set(0.6999);
    await set(0.3);
    expect(input.value).toBe("30");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("holds the released value for 2 s at most", async () => {
    const { input, fire } = await mount();
    await fire("input", 70);
    await fire("change", 70);
    await vi.advanceTimersByTimeAsync(1999);
    expect(input.value).toBe("70");
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe("40");
  });

  // the bar spans clientX 100 to 300
  async function mountBar() {
    const mounted = await mount();
    const bar = mounted.slider.shadowRoot!.querySelector<HTMLElement>(".bar")!;
    bar.getBoundingClientRect = () => ({ left: 100, width: 200 }) as DOMRect;
    const capture = vi.fn();
    bar.setPointerCapture = capture;
    const pointer = async (type: string, clientX: number, init: PointerEventInit = {}) => {
      bar.dispatchEvent(
        new PointerEvent(type, { clientX, pointerId: 1, isPrimary: true, button: 0, ...init }),
      );
      await mounted.slider.updateComplete;
    };
    return { ...mounted, pointer, capture };
  }

  it("follows the pointer on the bar and fires once on release", async () => {
    const { input, changes, pointer, capture, percent } = await mountBar();
    await pointer("pointerdown", 150);
    expect(capture).toHaveBeenCalledExactlyOnceWith(1);
    expect(percent()).toBe("25%");
    await pointer("pointermove", 250);
    expect(input.value).toBe("75");
    await pointer("pointermove", 20);
    expect(percent()).toBe("0%");
    await pointer("pointermove", 900);
    expect(percent()).toBe("100%");
    expect(changes).not.toHaveBeenCalled();
    await pointer("pointerup", 240);
    expect(changes).toHaveBeenCalledExactlyOnceWith({ value: 0.7 });
    await pointer("pointermove", 100);
    await pointer("pointerup", 100);
    expect(changes).toHaveBeenCalledOnce();
    expect(percent()).toBe("70%");
  });

  it("holds a pointer drag against outside values, then 2 s after release", async () => {
    const { set, pointer, percent } = await mountBar();
    await pointer("pointerdown", 240);
    await set(0.2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(percent()).toBe("70%");
    await pointer("pointerup", 240);
    await vi.advanceTimersByTimeAsync(1999);
    expect(percent()).toBe("70%");
    await vi.advanceTimersByTimeAsync(1);
    expect(percent()).toBe("20%");
  });

  it("discards a cancelled drag", async () => {
    const { changes, set, pointer, percent } = await mountBar();
    await pointer("pointerdown", 150);
    await pointer("pointermove", 240);
    await pointer("pointercancel", 0);
    expect(percent()).toBe("40%");
    expect(changes).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await set(0.2);
    expect(percent()).toBe("20%");
  });

  it("restores a held value when the next drag is cancelled", async () => {
    const { changes, set, pointer, percent } = await mountBar();
    await pointer("pointerdown", 240);
    await pointer("pointerup", 240);
    await pointer("pointerdown", 150);
    await set(0.2);
    await pointer("pointercancel", 0);
    expect(percent()).toBe("70%");
    expect(changes).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(2000);
    expect(percent()).toBe("20%");
  });

  it("commits a tap", async () => {
    const { changes, pointer, percent } = await mountBar();
    await pointer("pointerdown", 180);
    await pointer("pointerup", 180);
    expect(changes).toHaveBeenCalledExactlyOnceWith({ value: 0.4 });
    await pointer("pointerdown", 260);
    await pointer("pointerup", 260);
    expect(changes).toHaveBeenLastCalledWith({ value: 0.8 });
    expect(percent()).toBe("80%");
  });

  it("ignores secondary buttons and other pointers", async () => {
    const { changes, pointer, percent } = await mountBar();
    await pointer("pointerdown", 250, { button: 2 });
    await pointer("pointerdown", 250, { isPrimary: false });
    expect(percent()).toBe("40%");
    await pointer("pointerdown", 150);
    await pointer("pointermove", 250, { pointerId: 2 });
    await pointer("pointerup", 250, { pointerId: 2 });
    expect(percent()).toBe("25%");
    expect(changes).not.toHaveBeenCalled();
  });

  it("leaves pointers to the bar and keys to the range", async () => {
    const css = OdioVolumeSlider.styles.cssText;
    expect(css).toMatch(/input \{[^}]*pointer-events: none/);
    expect(css).toMatch(/\.bar \{[^}]*touch-action: pan-y/);
    const { input, changes, fire } = await mount();
    expect(input.tabIndex).toBe(0);
    await fire("input", 41);
    await fire("change", 41);
    expect(changes).toHaveBeenCalledExactlyOnceWith({ value: 0.41 });
  });

  it("forgets a drag when removed", async () => {
    const { slider, input, fire } = await mount();
    await fire("input", 70);
    await fire("change", 70);
    slider.remove();
    expect(vi.getTimerCount()).toBe(0);
    document.body.append(slider);
    await slider.updateComplete;
    expect(input.value).toBe("40");
  });
});
