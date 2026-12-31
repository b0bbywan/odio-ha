"""Serve the Lovelace card bundle and load it on every page."""

from __future__ import annotations

import hashlib
import logging
from pathlib import Path

from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

BUNDLE_PATH = Path(__file__).parent / "frontend" / "odio-card.js"
CARD_URL = f"/{DOMAIN}/odio-card.js"


async def async_register_card(hass: HomeAssistant, bundle: Path = BUNDLE_PATH) -> None:
    """Register the bundle as a static path and frontend module."""
    try:
        content = await hass.async_add_executor_job(bundle.read_bytes)
    except FileNotFoundError:
        _LOGGER.warning("Card bundle %s not found, build it with `npm run build`", bundle)
        return
    except OSError as err:
        _LOGGER.warning("Cannot read card bundle %s: %s", bundle, err)
        return
    digest = hashlib.sha256(content).hexdigest()[:12]
    try:
        await hass.http.async_register_static_paths([StaticPathConfig(CARD_URL, str(bundle), cache_headers=True)])
        # The hash busts the browser cache on upgrade
        add_extra_js_url(hass, f"{CARD_URL}?v={digest}")
    except Exception:
        # The card must never stop the integration loading
        _LOGGER.exception("Cannot register the card")
