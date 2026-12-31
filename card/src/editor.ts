import type { HomeAssistant } from "./types";

export function isOdioReceiver(hass: HomeAssistant, entityId: string): boolean {
  return (
    entityId.startsWith("media_player.") &&
    hass.entities[entityId]?.platform === "odio_remote" &&
    hass.states[entityId]?.attributes.device_class === "receiver"
  );
}

export function configForm() {
  return {
    schema: [
      {
        name: "entity",
        required: true,
        selector: {
          entity: {
            filter: { integration: "odio_remote", domain: "media_player", device_class: "receiver" },
          },
        },
      },
      { name: "name", selector: { text: {} } },
      {
        name: "accent",
        selector: {
          select: {
            mode: "dropdown",
            options: [
              { value: "odio", label: "Odio" },
              { value: "theme", label: "Theme" },
            ],
          },
        },
      },
    ],
  };
}
