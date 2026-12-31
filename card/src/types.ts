export interface HassEntity {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
}

export interface EntityRegistryDisplayEntry {
  entity_id: string;
  device_id?: string;
  platform: string;
  translation_key?: string;
  name?: string;
  hidden?: boolean;
}

export interface HomeAssistant {
  states: Record<string, HassEntity>;
  entities: Record<string, EntityRegistryDisplayEntry>;
  devices: Record<string, { name: string | null; name_by_user: string | null }>;
  language: string;
  themes: { darkMode: boolean };
  callService(domain: string, service: string, data?: Record<string, unknown>): Promise<unknown>;
}

export interface OdioCardConfig {
  type: string;
  entity: string;
  name?: string;
  accent?: "odio" | "theme";
}

export interface CustomCardEntry {
  type: string;
  name: string;
  description: string;
  preview: boolean;
  getEntitySuggestion(hass: HomeAssistant, entityId: string): { config: OdioCardConfig } | null;
}

declare global {
  interface Window {
    customCards?: CustomCardEntry[];
  }
}
