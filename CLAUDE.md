# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**odio-ha** is a Home Assistant custom integration that provides a full multimedia remote for the [go-odio-api](https://github.com/b0bbywan/go-odio-api) REST API, built on top of the [pyodio](https://github.com/b0bbywan/pyodio) library. It creates `media_player` entities for a main receiver, individual audio services (MPD, Snapcast, Shairport-Sync, Spotifyd, upmpdcli), remote audio clients, and MPRIS media players, plus switches, sensors, buttons, `event` entities for remote controls and an `update` entity. Audio, service, MPRIS, Bluetooth, input, power, and upgrade backends are all **optional** — driven by `ServerInfo.backends`.

## Commands

```bash
# Install dev dependencies (pyodio comes from git; for local dev use the clone)
pip install --group dev
pip install -e ../pyodio

# Run all tests
pytest custom_components/odio_remote/tests/ -v

# Run a single test file
pytest custom_components/odio_remote/tests/test_config_flow.py -v

# Linting
ruff check .

# Type checking
mypy .
```

## Architecture

### Core Pattern: pyodio OdioHub (push, no coordinators)

All API communication and SSE state tracking is delegated to **pyodio's `OdioHub`** — a stateful client that snapshots the server on connect, then keeps live entity objects (`Player`, `AudioClient`, `AudioOutput`, `ProcessingFeature`, `Service`, `BluetoothDevice`, `InputDevice`, power capabilities, upgrade status) in sync via the SSE stream, with automatic reconnection (backoff 1 s → 5 min) and a **full resync on every (re)connect**. A backend turned off server-side has its hub domain emptied at that resync (its objects fire `removed`). There are no `DataUpdateCoordinator`s: HA entities read hub objects directly and subscribe to `namespace.on_change(cb)` callbacks (`cb(change, obj)`, returns an unsubscribe callable).

`async_setup_entry` (`__init__.py`):
1. `hub = OdioHub(api_url, async_get_clientsession(hass), keepalive=...)`, then `await hub.connect()`.
2. On `OdioError` (API down at boot): fall back to `StartupData.from_cache(entry.data)` and `await hub.start()` — the SSE loop connects in the background; entities come up from cached data and go live on first sync.
3. `StartupData` (`models.py`) wraps pyodio `ServerInfo` + `PowerCapabilities` and caches them in `entry.data` (plus `cached_services` for the switch platform).
4. `entry.runtime_data = OdioRemoteRuntimeData(hub, device_info, server_info, service_mappings, power_capabilities)`. Entities must read `runtime_data.server_info` (cache-safe), never `hub.server` (raises until first sync).

> **Backend re-detection on reconnect.** The backend set is read once at setup, so a software upgrade that adds a backend would go unnoticed. The hub resyncs (re-fetching `/server`) *before* reporting the connection, so the `hub.on_connection_change(True)` handler in `__init__.py` compares `hub.server.backends` to the setup snapshot and calls `async_schedule_reload` when they differ; otherwise it just re-caches `StartupData` (the hub already resynced all state itself).

`device_info.sw_version` tracks the upgrade detector's `current` version live via `hub.upgrade.on_change`.

With the power backend, `repairs.async_register_reboot_required_issue` raises a `reboot_required_<entry_id>` repair issue while `hub.power.reboot_required` (odio-api 0.18.2+), synced from the startup snapshot then on every `hub.power.on_change`, deleted on unload. It is fixable only when the node can reboot; the fix flow (`RebootRequiredRepairFlow`) calls `hub.power.reboot()`.

### Entity base (`entity.py`)

`OdioEntity(hub, entry_id, device_info)` — unique_id `f"{entry_id}_{_unique_suffix}"`, availability `hub.connected and _has_data()`, subscribes to `hub.on_connection_change` plus whatever `_change_sources()` returns, filtered by `_relevant_change(change, obj)`. `OdioBluetoothEntity` binds to `hub.bluetooth`. Per-item entities (service switch, pulse client, MPRIS player) filter notifications by their own key to limit state writes on resync fan-out.

### Update Platform (`update.py`)

`OdioUpdateEntity` (only when `backends.upgrade`) reads `hub.upgrade` directly. `installed_version` is the detector `current` (fallback `server_info.api_version`); `latest_version` mirrors installed when no upgrade is available so HA reports "up to date". `supported_features` always includes `PROGRESS`, adds `INSTALL` only when `status.can_upgrade`. `async_install` → `hub.upgrade.start()`. Re-detection is intentionally **not** exposed (server-side systemd timer). The upgrade event semantics (the lifecycle `upgrade.info` `finished` event is the authoritative systemd job result; `upgrade.progress` drives `percent`/`step` only and never clears the run) live **in pyodio** and are tested there.

### Other platforms

- **`binary_sensor.py`** — connectivity (always available), Bluetooth pairing active, **reboot required** (power backend; `reboot_required_by` attribute, unavailable until `hub.power.capabilities` is set).
- **`switch.py`** — user-scope systemd services, Bluetooth power/scan/per-device, and **audio processing** (`OdioProcessingSwitch`, one per `hub.audio.processing` feature, created dynamically since processing is not cached). On only while the feature is `active`: an `error` feature reads off, with `status`/`error` attributes. Known features use `PROCESSING_TRANSLATION_KEYS`; unknown ones keep their raw name.
- **`sensor.py`** — default audio output (pulseaudio backend), name of the connected Bluetooth device (`none` when there is none).
- **`button.py`** — power off / reboot (each gated on its own power capability from the startup snapshot), Bluetooth pairing mode.
- **`select.py`** — `OdioBluetoothPairSelect`, an action trigger (`current_option` is always `None`): lists discovered devices not yet paired/bonded, picking one connects and thereby pairs it, after which it gets its own switch. `helpers.is_persistent_bt_device` draws the line between the two.
- **`event.py`** — `OdioRemoteEvent`, one per remote control (input backend), firing `pressed`/`released` with `key`/`code`/`action` from `hub.input.on_key`. Keyed by **device name**, not node path: `/dev/input/eventN` shifts across reboots and replugs, and `input.key` only carries the name. Available while a device of that name is `active`; added dynamically on `hub.input.on_change`.

Entities that appear at runtime go through `helpers.register_dynamic_entities` (one entity per new key). MPRIS players roll their own in `media_player.py` because they also rebind.

### Entity Types (`media_player.py`)

1. **`OdioReceiverMediaPlayer`** — the Odio instance itself. Always available; state OFF only while disconnected, whatever the backends. Mirrors the **active MPRIS player** (metadata, transport, shuffle/repeat, identity as `app_name`; no tracklist): the most recently started of those playing, kept once paused so it can be resumed, dropped when stopped or gone. A paused player is hidden while a *remote* audio client plays (those have no MPRIS player); local streams don't count, since a paused player may keep its own uncorked. State follows the active player (PLAYING/PAUSED), else PLAYING when any audio client is uncorked, else IDLE. Volume, mute and source always stay the instance's. Volume read = `hub.audio.volume`/`.muted` (default output sink, falling back to the `/audio/server` snapshot — never the client streams, which PipeWire pins at 1.0); write = `hub.audio.set_volume` (master). Mute via `hub.audio.set_muted(bool)` (pyodio compare+toggle — the server only toggles). Source select = default output via `AudioOutput.make_default()`.
2. **`OdioServiceMediaPlayer`** — one per mapped systemd service. ON/OFF wrapper (enable/disable via `hub.client`); media capabilities delegated through `MappedEntityMixin`.
3. **`OdioPulseClientMediaPlayer`** — remote PulseAudio clients (host ≠ server hostname), created dynamically via `hub.audio.on_change`. Client gone from the hub ⇒ state OFF.
4. **`OdioMPRISMediaPlayer`** — one per MPRIS app (deduped by app name; `helpers.extract_mpris_app_name` strips the `.instanceXXX` suffix pyodio's `app_name` keeps — it is load-bearing for unique_ids). Created dynamically via `hub.players.on_change` (ADDED); an app restart with a new bus_name **rebinds** the existing unavailable entity instead of creating one. `media_position` is the raw beacon (µs→s) + `media_position_updated_at` — HA extrapolates. `media_image_url` = `Player.cover_url` (server-side `/cover` proxy with cache-busting query) only when `art_url` is set. The MPRIS **TrackList** is mapped onto HA's browse/enqueue surfaces (HA has no queue state): `async_browse_media` lists `player.tracks` (children keyed by `track_id`, `file://` artwork dropped since only the `/cover` proxy can serve it), `async_play_media` does `go_to` on a browsed `track_id` and `add_track` otherwise (`ADD` appends, `NEXT`/`PLAY`/no-enqueue insert after `current_track`, `REPLACE` clears first), and `async_clear_playlist` loops `remove_track` — MPRIS has no bulk clear. `BROWSE_MEDIA`/`PLAY_MEDIA` need `tracklist_supported`, `MEDIA_ENQUEUE`/`CLEAR_PLAYLIST` need `can_edit_tracks`.

### Entity Delegation (`mixins.py`)

`PlayerControlMixin` holds the metadata and transport of the pyodio `Player` returned by `_player()`, shared by the receiver and MPRIS entities. Commands the player cannot handle go to `super()`, so it must come before `MappedEntityMixin` in the bases for the mapped entity to act as fallback.

`MappedEntityMixin` lets service/client/MPRIS entities wrap an existing `media_player` entity (play/pause/seek/metadata delegation). Mappings live in `entry.runtime_data.service_mappings` (`dict[str, str]`, keys `scope/name`, `client:<name>`, `mpris:<app>`); entities set `self._service_mappings` at init. Volume/mute fallback goes through the pyodio `AudioClient` live object.

### Config Flow (`config_flow.py`)

Uses the low-level `pyodio.OdioClient` (no hub — a validation call shouldn't open an SSE stream). `GET /services` returning 404 is tolerated (backend enabled but no units configured). Steps: user (validate URL) or zeroconf → zeroconf_confirm, then sse (keepalive) → services (mappings). `reconfigure` changes the API URL only. Options flow adds a **Mappings** step for services, remote clients, and MPRIS players. Schema building and mapping parsing are in `config_flow_helpers.py`, operating on pyodio dataclasses (`ServiceState`, `AudioClientState`, `PlayerState`).

### Migrations (`migrate.py`)

Config entry version is 2. v1 → v2 moved MPRIS unique_ids and `mpris:` mapping keys from the full bus name to the app name, so changing what `extract_mpris_app_name` returns needs a new migration.

### Diagnostics (`diagnostics.py`)

Config-entry diagnostics only (1 entry = 1 device). Dumps entry data, `runtime_data` and the hub's live `.state` dataclasses (including audio processing, input devices/bindings and live power capabilities), then pseudonymizes: hostnames, IPs, MACs and users become per-dump tokens (`<host_1>`, `<ipv6_1>`, `<mac_1>`, `<user_1>`), matched from known field values first (case-sensitive, as written or lowercased, so hostname `debian` leaves "Debian GNU/Linux" alone) then regexes over every string, so sink names and descriptions keep their shape. Dict keys are never scrubbed except `service_mappings` keys (`client:`/`mpris:` names), so a hostname like `audio` cannot rename a field. The odios default `odio` (hostname, user, and the BT/AirPlay name a stock box announces) is never tokenized: it identifies nothing and would otherwise mangle "Odio Remote" and catalog text. `props` is dropped; `metadata` keeps its keys with redacted values. Mapped entity ids keep their domain and tokenize the object id (`media_player.<entity_n>`): they are named by other integrations and carry usernames, MACs and old hostnames. systemd unit names (hub services, `cached_services`, `scope/unit` mapping keys, the upgrade catalog's `services`) are kept verbatim and never learned from: they come from the odio-api whitelist or the catalog, and debugging mappings needs them exact. AirPlay sink (`raop_sink.*`) descriptions are announced names, tokenized as `<airplay_n>` unless already a token. Bluetooth device names become `<bt_n>` on whole-string matches only (generic names like "TV" must not hit `arte.tv`), so an AirPlay sink announced under a paired device's name shares its token; a known hostname wins over it. Input devices of kind `forced` (named in the odio-api config) become `<remote_n>` the same way, unless already a Bluetooth name (first whole-name kind wins); IR/CEC/GPIO driver names and binding units are kept.

### Errors

pyodio exceptions are used everywhere: `OdioError` → `OdioConnectionError` (⊃ `OdioTimeoutError`) and `OdioApiError(.status)`. The single HA boundary is the `helpers.api_command` decorator (`except OdioError` → `HomeAssistantError`).

### Constants (`const.py`)

Domain `odio_remote`, config keys, attribute names, `_MPRIS_BUS_PREFIX`. Endpoints and SSE event names now live in pyodio.

## Testing

Tests live in `custom_components/odio_remote/tests/`. `conftest.py` holds the dict fixtures (`MOCK_SERVER_INFO`, `MOCK_AUDIO_UNIFIED`, `MOCK_ALL_SERVICES`, `MOCK_BLUETOOTH_STATUS`, `MOCK_PLAYERS`, …) and the hub factory:

- `make_hub(...)` — a **real `OdioHub`** seeded from the dict fixtures (`MOCK_INPUT_STATUS` via `input_status=`) through pyodio's own `from_dict` parsers, with `hub.client` replaced by `create_autospec(OdioClient)` (assert commands with `hub.client.<method>.assert_awaited_with(...)`; `player_cover_url` stays real).
- `push_event(hub, type, payload)` — feeds a raw SSE event through the hub's real dispatch/parsing path.
- `set_connected(hub, bool)` — flips SSE connectivity and notifies listeners.

Low-level REST/SSE parsing, reconnection, and upgrade-run semantics are tested **in the pyodio repo**, not here.

CI runs on Python 3.14 via `.github/workflows/ci.yml` (Home Assistant 2026.3+ requires Python 3.14), against four HA versions: pinned (`pyproject.toml`), min (`hacs.json`), latest and beta; the last two don't block merges. pyodio is pinned to a PyPI release in both `pyproject.toml` and `manifest.json` — bump the two together.
