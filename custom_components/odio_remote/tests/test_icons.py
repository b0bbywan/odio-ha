"""icons.json stays in sync with the entities' translation keys."""

from __future__ import annotations

import json
import re
from pathlib import Path

from custom_components.odio_remote.switch import PROCESSING_TRANSLATION_KEYS

_PKG = Path(__file__).parent.parent
_KEY_RE = re.compile(r'_attr_translation_key = "([a-z0-9_]+)"')


# Translation keys picked at runtime rather than assigned literally.
_RUNTIME_KEYS = {"switch": set(PROCESSING_TRANSLATION_KEYS.values())}


def _translation_keys(platform: str) -> set[str]:
    keys = set(_KEY_RE.findall((_PKG / f"{platform}.py").read_text()))
    return keys | _RUNTIME_KEYS.get(platform, set())


def test_every_icon_matches_a_translation_key():
    icons = json.loads((_PKG / "icons.json").read_text())["entity"]
    for platform, entries in icons.items():
        missing = set(entries) - _translation_keys(platform)
        assert not missing, f"{platform}: no entity uses {sorted(missing)}"
