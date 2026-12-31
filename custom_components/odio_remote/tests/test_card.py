"""Tests for serving the Lovelace card bundle."""

import hashlib
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from homeassistant.components.http import StaticPathConfig

from custom_components.odio_remote import async_setup
from custom_components.odio_remote.card import CARD_URL, async_register_card


@pytest.fixture
def mock_hass():
    hass = MagicMock()
    hass.http.async_register_static_paths = AsyncMock()
    hass.async_add_executor_job = AsyncMock(side_effect=lambda f, *a: f(*a))
    return hass


@pytest.fixture
def add_js():
    with patch("custom_components.odio_remote.card.add_extra_js_url") as mock:
        yield mock


def _warnings(caplog):
    return [r for r in caplog.records if r.name == "custom_components.odio_remote.card" and r.levelname == "WARNING"]


@pytest.mark.asyncio
async def test_registers_bundle_with_content_hash(tmp_path, mock_hass, add_js):
    bundle = tmp_path / "odio-card.js"
    bundle.write_bytes(b"console.log(1)")

    await async_register_card(mock_hass, bundle)

    (configs,) = mock_hass.http.async_register_static_paths.await_args.args
    assert configs == [StaticPathConfig(CARD_URL, str(bundle), cache_headers=True)]
    digest = hashlib.sha256(b"console.log(1)").hexdigest()[:12]
    add_js.assert_called_once_with(mock_hass, f"{CARD_URL}?v={digest}")


@pytest.mark.asyncio
async def test_missing_bundle_warns_and_returns(tmp_path, mock_hass, add_js, caplog):
    missing = tmp_path / "absent.js"

    await async_register_card(mock_hass, missing)

    mock_hass.http.async_register_static_paths.assert_not_awaited()
    add_js.assert_not_called()
    (record,) = _warnings(caplog)
    assert str(missing) in record.getMessage()


@pytest.mark.asyncio
async def test_unreadable_bundle_warns_and_returns(tmp_path, mock_hass, add_js, caplog):
    await async_register_card(mock_hass, tmp_path)

    mock_hass.http.async_register_static_paths.assert_not_awaited()
    add_js.assert_not_called()
    (record,) = _warnings(caplog)
    assert str(tmp_path) in record.getMessage()
    assert "npm run build" not in record.getMessage()


@pytest.mark.asyncio
async def test_registration_error_does_not_fail_setup(mock_hass, add_js, caplog):
    mock_hass.async_add_executor_job = AsyncMock(return_value=b"x")
    mock_hass.http.async_register_static_paths.side_effect = RuntimeError("boom")

    assert await async_setup(mock_hass, {}) is True

    add_js.assert_not_called()
    assert "boom" in caplog.text
