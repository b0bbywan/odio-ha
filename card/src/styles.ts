import { css } from "lit";

export const cardStyles = css`
  :host,
  :host([accent="odio"]) {
    --odio-accent: #65ac08;
    --odio-on-accent: #0a2505;
    --odio-accent-text: #2a770b;
  }

  :host([dark]) {
    --odio-accent-text: #9ad63f;
  }

  /* After the dark rule, which it must override */
  :host([accent="theme"]) {
    --odio-accent: var(--state-media_player-active-color, var(--primary-color));
    --odio-on-accent: var(--text-primary-color, #fff);
    /* Theme accents do not guarantee text contrast */
    --odio-accent-text: var(--primary-text-color);
  }

  ha-card {
    background: var(--ha-card-background, var(--card-background-color));
    color: var(--primary-text-color);
  }

  .secondary {
    color: var(--secondary-text-color);
  }
`;
