<p align="center">                                    
  <a href="https://odio.love"><img src="https://odio.love/logo.png" alt="odio" width="160" /></a>   
  </p>
  <h1 align="center">odio-ha</h1>
  <p align="center"><em>Native Home Assistant integration for odio, every node exposed as HA entities.</em></p>
  <p align="center">
  <a href="https://github.com/b0bbywan/odio-ha/releases"><img src="https://img.shields.io/github/v/release/b0bbywan/odio-ha?include_prereleases" alt="Release" /></a>
  <a href="https://developers.home-assistant.io/docs/core/integration-quality-scale/#silver"><img src="https://img.shields.io/badge/HA%20integration-Silver-A8A8A8?logo=homeassistant&logoColor=white" alt="Home    
  Assistant Silver integration" /></a>
  <a href="https://github.com/b0bbywan/odio-ha/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License" /></a>
  <a href="https://github.com/b0bbywan/odio-ha/actions/workflows/ci.yml"><img src="https://github.com/b0bbywan/odio-ha/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/sponsors/b0bbywan"><img src="https://img.shields.io/github/sponsors/b0bbywan?label=Sponsor&logo=GitHub" alt="GitHub Sponsors" /></a>   
  </p>
  <p align="center"> 
  <a href="https://my.home-assistant.io/redirect/marketplace_repository/?owner=b0bbywan&repository=odio-ha&category=integration"><img src="https://my.home-assistant.io/badges/marketplace_repository.svg" alt="Open in the Home Assistant Marketplace" 
  /></a>
  <a href="https://docs.odio.love/control/home-assistant/entities/"><img src="https://img.shields.io/badge/Media%20players-1DB954" alt="Media players" /></a>
  <a href="https://docs.odio.love/control/home-assistant/entities/#data-updates"><img src="https://img.shields.io/badge/Real--time%20SSE-F97316" alt="Real-time SSE" /></a>
  <a href="https://docs.odio.love/api/zeroconf/"><img src="https://img.shields.io/badge/Zeroconf%20discovery-6B21A8" alt="Zeroconf discovery" /></a>   
  </p>
  <p align="center">   
  Part of the <a href="https://odio.love">odio</a> project — <a href="https://docs.odio.love/guides/home-assistant/">full documentation</a>.
  </p>
  <p align="center">
  <a href="https://www.python.org/"><img src="https://img.shields.io/badge/Python-3776AB?logo=python&logoColor=white" alt="Python" /></a>
  <a href="https://www.home-assistant.io/"><img src="https://img.shields.io/badge/Home%20Assistant-18BCF2?logo=homeassistant&logoColor=white" alt="Home Assistant" /></a>
  <a href="https://github.com/hacs/integration"><img src="https://img.shields.io/badge/HACS-Default-03A9F4" alt="HACS Default" /></a>
  <a href="https://github.com/features/actions"><img src="https://img.shields.io/badge/GitHub%20Actions-2088FF?logo=githubactions&logoColor=white" alt="GitHub Actions" /></a>
  </p>
  
  # Odio Remote - Home Assistant Integration

Control your Linux multimedia setup remotely from Home Assistant.

This integration connects to a Linux machine running the [go-odio-api server](https://github.com/b0bbywan/go-odio-api) and turns it into a discoverable and controllable media hub. Backends (audio, power, services, etc.) are configured and exposed **directly on the server side**. HA discovers them automatically via the API.

## Features

### Core
- Zeroconf (mDNS) auto-discovery
- One single “Odio Remote (`hostname`)” device grouping all entities
- Backends detected automatically from server config — no toggles in HA
- Main receiver `media_player` for the instance itself, `off` only while disconnected, whatever the backends
- Always-visible connectivity sensor (diagnostic)
- MAC address resolved via Device Tracker

### Real-time updates (SSE)
All state is pushed by the server via **Server-Sent Events** — no polling after initial fetch.
- One snapshot at startup, then everything stays in sync via SSE
- Automatic reconnection with exponential backoff (1s → 5min)
- Server down at HA boot? Entities start from cached data and go live on first connect
- Configurable server-side keepalive interval (default 30s, range 10–120s)

### Audio (PulseAudio / PipeWire backend)
- Global volume/mute on the main receiver
- **Audio output selection** via source list on the receiver. Unlike traditional media players, Odio has no exclusive source concept: all sources can be active simultaneously. The source list is used to select the **default audio output**, not to switch between inputs.
- Default output sensor with full output attributes
- Remote audio client entities (PipeWire tunnels from other machines)
- No local clients for now due to name collision risks
- **Audio processing** switches (odio-api 0.19+, when configured server-side): mono output, network sink (accept audio from other machines), discovery of the LAN's PulseAudio servers as outputs. A switch is on only while its feature is active; one that fails to apply reads off, with the server's reason in its `error` attribute.

### Services (systemd backend)
- Start/stop switch per user-scope service
- `media_player` entity per service mapped to an existing HA media player
- Optional mapping to an existing HA media player → inherits full playback controls & metadata

### MPRIS (media player backend)
- **Active player on the main receiver**: metadata, cover, transport, shuffle and repeat of the last started player. It stays there while paused so it can be resumed, unless a remote audio client is playing. Volume, mute and source remain those of the instance.
- `media_player` entity per active D-Bus MPRIS player (Spotify, Firefox, Chromium, mpd, etc.)
- Full transport controls: play/pause/stop/next/previous/seek (when the player supports them)
- Volume control, shuffle, and repeat mode
- Rich metadata: title, artist, album, album art (local covers included, served through the server's `/cover` proxy)
- **Queue support** (players exposing the MPRIS TrackList interface): browse the queue via the media browser, jump to a queued track, enqueue with add/next/play/replace, clear the playlist
- Live position tracking via SSE
- Players appear/disappear dynamically as they start and stop
- Optional mapping to an existing HA media player for fallback controls

### Bluetooth
Control your Bluetooth adapter directly from Home Assistant:
- **Power** switch — turn the adapter on or off
- **Pairing mode** button — make the device discoverable for 60 seconds (inbound: host acts as a speaker)
- **Pairing active** sensor — know when pairing is in progress (diagnostic)
- **Connected device** sensor — name of the currently connected device

Connect to **external Bluetooth speakers / headphones** (outbound):
- **Scan** switch — start/stop discovery of nearby Bluetooth audio devices
- **Pair device** select — lists devices found during a scan that aren't paired yet; pick one to connect & pair it. Available only while pairable devices are in range.
- **One switch per known device** (paired/bonded) — turn on to connect, off to disconnect. Created dynamically; a device that leaves the known list goes unavailable instead of disappearing.
- Once connected, the device becomes a PulseAudio/PipeWire sink — so it shows up in the receiver's **output source list** and is selectable as the default output, no extra setup.

### Remote controls (input backend)
odio-api 0.18+ reads remote controls itself (IR receivers, HDMI-CEC, GPIO buttons, Bluetooth/USB remotes named in its config) and acts on bound keys with no client. HA sees the key presses too:
- One `event` entity per remote, firing `pressed` / `released` with the `key`, its `code` and the bound `action`, ready for automations
- Only keys with a binding are published (no auto-repeat), so bind a key server-side to use it in HA
- Remotes are named after their device; one plugged in later is added on the fly, one unplugged or unreadable goes unavailable

### Power (power backend)
- Shutdown and reboot buttons
- **Reboot required** sensor (odio-api 0.18.2+) — on when the system asks for a reboot (e.g. after a kernel upgrade), with the packages behind it
- A **repair issue** is raised while a reboot is pending; fixing it reboots the machine, when the server allows reboot

### Upgrade (upgrade backend)
Exposes a server-configured upgrade as a native HA `update` entity, presented as **Firmware**. What gets detected and upgraded (version source, detection schedule, upgrade command) is **entirely configured on the go-odio-api server** — HA just reflects it.
- Installed/latest version tracking, "update available" when the server-side detector reports one
- **Install** button to start the upgrade (`POST /upgrade/start`), shown only when the server allows it
- Live progress percentage while a run is in flight
- Detection is fully server-driven (systemd timer + fsnotify push over SSE) — HA never polls or re-checks

### Mapping to existing media players
You can map Odio entities (services, remote clients, or MPRIS players) to any existing HA media_player entity via the configuration or reconfiguration flow.

Examples:
- Map a service like `mpd.service` to `media_player.music_player_daemon`
- Map an audio client like a PipeWire tunnel to `media_player.kodi_htpc`

When mapped, the Odio entity combines:
- Start/stop control via systemd (for services only)
- Independent volume and mute control via PulseAudio/PipeWire (global or per-client)
- All native features of the mapped entity: play/pause/stop/next/previous/seek/shuffle/repeat/select_source/media_title/media_artist/media_album_name/entity_picture (album art)/media_position/media_duration/shuffle/repeat/source/source_list/etc.

Without mapping, the Odio entity only provides basic volume/mute and playback state (playing/idle).

This way, Odio augments your existing players with Linux-level audio control and service management, without replacing their core playback features.

### Screenshots

**With poweroff and reboot enabled**

<img width="1644" height="921" alt="With poweroff and reboot enabled" src="https://github.com/user-attachments/assets/ef8c19a7-1bd3-40a5-98af-d7884375275e" />

  
**Without poweroff and reboot enabled**. Default on [go-odio-api](https://github.com/b0bbywan/go-odio-api)
  
<img width="1644" height="921" alt="Without poweroff and reboot enabled" src="https://github.com/user-attachments/assets/f9f5b949-87c3-4d3d-824c-22e1a3229653" />
  
**MPD Media Player**
  
<img width="1540" height="923" alt="image" src="https://github.com/user-attachments/assets/5795fb5d-c0fa-4888-bffe-01efbd6fe052" />
  
## Installation

### Via the Marketplace (recommended)

Odio Remote is available in the Home Assistant Marketplace: search for it there, or open it directly.

[![Open Odio Remote in the Home Assistant Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=b0bbywan&repository=odio-ha&category=integration)


### Manual installation

1. Download the latest release
2. Copy `custom_components/odio_remote` into your `config/custom_components/` folder
3. Restart Home Assistant

## Setup

Add your device via the Integration menu

[![Open your Home Assistant instance and start setting up a new integration.](https://my.home-assistant.io/badges/config_flow_start.svg)](https://my.home-assistant.io/redirect/config_flow_start/?domain=odio_remote)

1. Go to **Settings → Devices & Services → Add Integration**
2. Search for **Odio Remote**
3. It should auto-discover via Zeroconf (shows your Linux hostname)
   - If not, enter the API URL manually (`http://ip:port`)
4. No backend toggles in HA — everything depends on what your go-odio-api server exposes (see its config)

Required: [go-odio-api](https://github.com/b0bbywan/go-odio-api) running on your Linux machine. Check its README for setup, endpoints, and how to enable specific backends.


## Entities Created

All grouped under one device: **”Odio Remote (hostname)”**.

The entity IDs below are those of an English Home Assistant. HA builds them from the entity names in its own language when the entity is first added (`_connexion` instead of `_connection` in French), and may prefix them with the device's area (`switch.kitchen_odio_remote_[hostname]_mono_output`).

### Always present
| Entity | Description |
|--------|-------------|
| `media_player.odio_remote_[hostname]` | Main hub — state: `playing` / `paused` / `idle` / `off` (disconnected). Global volume/mute and audio output selection when audio backend enabled. With the MPRIS backend, shows the last started player (title, artist, cover…) and controls its playback; it stays there while paused, unless a remote audio client is playing. |
| `binary_sensor.odio_remote_[hostname]_connection` | SSE stream connected (diagnostic) |

### Audio backend (PulseAudio / PipeWire)
| Entity | Description |
|--------|-------------|
| `sensor.odio_remote_[hostname]_default_output` | Current default audio output with full attributes (name, volume, muted, state, driver, etc.) |
| `media_player.odio_remote_[hostname]_[client]` | Remote audio client (PulseAudio/PipeWire tunnel) — volume/mute, optional mapping |
| `switch.odio_remote_[hostname]_mono_output` | Mono output processing (odio-api 0.19+, when configured) |
| `switch.odio_remote_[hostname]_network_sink` | Network sink processing (odio-api 0.19+, when configured) |
| `switch.odio_remote_[hostname]_network_output_discovery` | Zeroconf discovery of network outputs (odio-api 0.19+, when configured) |

### Services backend (systemd)
| Entity | Description |
|--------|-------------|
| `switch.odio_remote_[hostname]_[service]` | Start/stop toggle per user-scope service |
| `media_player.odio_remote_[hostname]_[service]` | One per mapped service — start/stop, volume/mute, and the mapped player's playback controls |

### MPRIS backend
| Entity | Description |
|--------|-------------|
| `media_player.odio_remote_[hostname]_[player]` | One per MPRIS player (e.g. Spotify, Firefox) — transport controls, volume, metadata, position tracking, queue browsing/enqueue when the player supports TrackList |

### Bluetooth backend
| Entity | Description |
|--------|-------------|
| `switch.odio_remote_[hostname]_bluetooth` | Power the Bluetooth adapter on/off |
| `switch.odio_remote_[hostname]_bluetooth_scan` | Start/stop discovery of nearby Bluetooth audio devices |
| `select.odio_remote_[hostname]_pair_bluetooth_device` | Pair a newly discovered (unpaired) device by selecting it |
| `switch.odio_remote_[hostname]_[device]` | One per paired/bonded device — connect/disconnect (dynamic) |
| `button.odio_remote_[hostname]_bluetooth_pairing` | Trigger pairing mode (60s server-side timeout) |
| `binary_sensor.odio_remote_[hostname]_bluetooth_pairing` | Pairing mode currently active (diagnostic) |
| `sensor.odio_remote_[hostname]_connected_device` | Name of the connected device, `none` when there is none |

### Input backend
| Entity | Description |
|--------|-------------|
| `event.odio_remote_[hostname]_[remote]` | One per remote control — `pressed` / `released` with `key`, `code`, `action` (dynamic) |

### Power backend
| Entity | Description |
|--------|-------------|
| `button.odio_remote_[hostname]_power_off` | Shut down the machine |
| `button.odio_remote_[hostname]_reboot` | Reboot the machine |
| `binary_sensor.odio_remote_[hostname]_reboot_required` | Reboot pending, packages in `reboot_required_by` (diagnostic) |

### Upgrade backend
| Entity | Description |
|--------|-------------|
| `update.odio_remote_[hostname]_firmware` | Firmware update — installed/latest version, install button (when allowed), live progress |

## Roadmap

- More Sensors: Tell me what you need for your setup !
- Improved error reporting & options flow

**Note on backends**: Enabling/disabling features (audio, power, services…) is handled **exclusively on the go-odio-api server** for security reasons (exposing config via API would introduce risks). HA only reflects what the server makes available.

## Troubleshooting

Enable debug logs:

`configuration.yaml`
```yaml
logger:
  default: warning
  logs:
    custom_components.odio_remote: debug
    custom_components.odio_remote.config_flow: debug
    custom_components.odio_remote.media_player: debug
```

## Contributing

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

For issues and questions: [GitHub repository](https://github.com/b0bbywan/odio-ha)

## License

This project is licensed under the MIT License - see the LICENSE file for details.
