import { describe, expect, it } from "vitest";

import { t, tLang } from "../src/strings";
import { cardStyles } from "../src/styles";
import type { HomeAssistant } from "../src/types";

const hass = (language: string) => ({ language }) as HomeAssistant;

describe("t", () => {
  it("picks French", () => {
    expect(t(hass("fr"), "nothing_playing")).toBe("Rien en lecture");
  });

  it("falls back from a regional variant to its language", () => {
    expect(t(hass("fr-CA"), "offline")).toBe("Hors ligne");
  });

  it("falls back to English", () => {
    expect(t(hass("de"), "offline")).toBe("Offline");
    expect(tLang(undefined, "offline")).toBe("Offline");
    expect(tLang("", "offline")).toBe("Offline");
  });

  it("substitutes variables literally", () => {
    expect(t(hass("en"), "bt_connect", { name: "JBL $&" })).toBe("Connect JBL $&");
    expect(t(hass("fr"), "power_title", { name: "Salon" })).toBe("Éteindre Salon ?");
    expect(t(hass("en"), "entity_missing", { entity: "media_player.x" })).toBe(
      "Entity not found: media_player.x",
    );
  });
});

describe("cardStyles", () => {
  const css = cardStyles.cssText;

  it("defines the accents", () => {
    for (const value of [
      "--odio-accent: #65ac08",
      "--odio-on-accent: #0a2505",
      "--odio-accent-text: #2a770b",
      "--odio-accent: var(--state-media_player-active-color, var(--primary-color))",
      "--odio-on-accent: var(--text-primary-color, #fff)",
    ]) {
      expect(css).toContain(value);
    }
  });

  it("orders the accent rules so the theme wins over dark", () => {
    const dark = css.indexOf(":host([dark])");
    expect(css).toContain("--odio-accent-text: #9ad63f");
    expect(css.indexOf(':host([accent="odio"])')).toBeLessThan(dark);
    expect(css.indexOf(':host([accent="theme"])')).toBeGreaterThan(dark);
  });
});
