"""Media player platform for Odio Remote."""
from __future__ import annotations

import logging
import re
from dataclasses import asdict, dataclass
from typing import Any

from homeassistant.components import media_source
from homeassistant.components.media_player import (
    ATTR_MEDIA_ENQUEUE,
    BrowseError,
    BrowseMedia,
    MediaClass,
    MediaPlayerDeviceClass,
    MediaPlayerEnqueue,
    MediaPlayerEntity,
    MediaPlayerEntityFeature,
    MediaPlayerState,
    MediaType,
    async_process_play_media_url,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from pyodio import (
    ADDED,
    REMOVED,
    AudioClient,
    AudioClientState,
    Backends,
    OdioError,
    OdioHub,
    Player,
    Service,
    ServiceState,
    Track,
)

from . import OdioConfigEntry
from .const import (
    ATTR_APP,
    ATTR_BACKEND,
    ATTR_CLIENT_ID,
    ATTR_CORKED,
    ATTR_HOST,
    ATTR_SERVICE_ACTIVE,
    ATTR_SERVICE_ENABLED,
    ATTR_SERVICE_SCOPE,
    ATTR_USER,
    DOMAIN,
)
from .entity import OdioEntity
from .helpers import (
    api_command,
    extract_mpris_app_name,
    register_dynamic_entities,
)
from .mixins import MappedEntityMixin, PlayerControlMixin

PARALLEL_UPDATES = 0

_LOGGER = logging.getLogger(__name__)

# Root media_content_id of the MPRIS tracklist in the media browser.
_TRACKLIST_ROOT = "tracklist"


# =============================================================================
# Platform context
# =============================================================================


@dataclass
class _MediaPlayerContext:
    """Shared setup state for media player platform helpers."""

    entry_id: str
    hub: OdioHub
    device_info: DeviceInfo
    service_mappings: dict[str, str]
    backends: Backends
    server_hostname: str | None


def _is_remote_client(ctx: _MediaPlayerContext, state: AudioClientState) -> bool:
    """Whether an audio client comes from another host than the odio server."""
    hostname = ctx.server_hostname
    return bool(hostname and state.host and state.host != hostname and state.name)


# =============================================================================
# Platform setup
# =============================================================================


def _build_service_entities(ctx: _MediaPlayerContext) -> list[MediaPlayerEntity]:
    """Build service media player entities for mapped services."""
    return [
        OdioServiceMediaPlayer(ctx, service.state)
        for service in ctx.hub.services.values()
        if service.state.exists and service.state.key in ctx.service_mappings
    ]


def _build_remote_client_entities(ctx: _MediaPlayerContext) -> list[MediaPlayerEntity]:
    """Build standalone remote client entities from the hub's audio clients."""
    return [
        OdioPulseClientMediaPlayer(ctx, client.state)
        for client in ctx.hub.audio.clients.values()
        if _is_remote_client(ctx, client.state)
    ]


def _build_mpris_entities(ctx: _MediaPlayerContext) -> list[MediaPlayerEntity]:
    """Build MPRIS media player entities from the hub's players.

    Deduplicates by app name so multi-instance players (e.g. Chrome) produce
    only one entity.
    """
    entities: list[MediaPlayerEntity] = []
    seen_app_names: set[str] = set()
    for player in ctx.hub.players.values():
        if not player.bus_name or not player.available:
            continue
        app_name = extract_mpris_app_name(player.bus_name)
        if app_name in seen_app_names:
            continue
        seen_app_names.add(app_name)
        entities.append(OdioMPRISMediaPlayer(ctx, player))
    return entities


def _register_dynamic_services(
    config_entry: OdioConfigEntry,
    ctx: _MediaPlayerContext,
    async_add_entities: AddEntitiesCallback,
    initial_entities: list[MediaPlayerEntity],
) -> None:
    """Register listener for late-discovered service entities."""

    def _select_key(obj: Any) -> str | None:
        if not isinstance(obj, Service):
            return None
        key = obj.state.key
        if obj.state.exists and key in ctx.service_mappings:
            return key
        return None

    register_dynamic_entities(
        config_entry,
        ctx.hub.services.on_change,
        select_key=_select_key,
        factory=lambda service: OdioServiceMediaPlayer(ctx, service.state),
        initial_keys={
            e.service_key
            for e in initial_entities
            if isinstance(e, OdioServiceMediaPlayer)
        },
        label="service media_player(s)",
        async_add_entities=async_add_entities,
    )


def _register_dynamic_clients(
    config_entry: OdioConfigEntry,
    ctx: _MediaPlayerContext,
    async_add_entities: AddEntitiesCallback,
    initial_entities: list[MediaPlayerEntity],
) -> None:
    """Register listener for newly discovered remote audio clients."""

    def _select_key(obj: Any) -> str | None:
        if not isinstance(obj, AudioClient):
            return None
        return obj.name if _is_remote_client(ctx, obj.state) else None

    register_dynamic_entities(
        config_entry,
        ctx.hub.audio.on_change,
        select_key=_select_key,
        factory=lambda client: OdioPulseClientMediaPlayer(ctx, client.state),
        initial_keys={
            entity._client_name
            for entity in initial_entities
            if isinstance(entity, OdioPulseClientMediaPlayer)
        },
        label="remote client media_player(s)",
        async_add_entities=async_add_entities,
    )


def _register_dynamic_mpris(
    config_entry: OdioConfigEntry,
    ctx: _MediaPlayerContext,
    async_add_entities: AddEntitiesCallback,
    initial_entities: list[MediaPlayerEntity],
) -> None:
    """Register listener for newly discovered MPRIS players."""
    known_mpris_players: dict[str, OdioMPRISMediaPlayer] = {
        entity._player_name: entity
        for entity in initial_entities
        if isinstance(entity, OdioMPRISMediaPlayer)
    }
    known_app_names: set[str] = {e._app_name for e in known_mpris_players.values()}

    def _rebind(entity: OdioMPRISMediaPlayer, bus_name: str) -> None:
        known_mpris_players.pop(entity._player_name, None)
        entity._player_name = bus_name
        known_mpris_players[bus_name] = entity
        entity.async_write_ha_state()

    @callback
    def _handle_player_change(change: str, player: Any) -> None:
        if not isinstance(player, Player) or not player.bus_name:
            return
        bus_name = player.bus_name
        if change == REMOVED:
            # The replacement instance may have been ADDED while this one was
            # still alive (overlapping restart) — that event was dropped, so
            # look for a live sibling of the same app to rebind onto now.
            entity = known_mpris_players.get(bus_name)
            if entity is None:
                return
            sibling = next(
                (
                    p for p in ctx.hub.players.values()
                    if extract_mpris_app_name(p.bus_name) == entity._app_name
                    and p.bus_name not in known_mpris_players
                ),
                None,
            )
            if sibling is not None:
                _rebind(entity, sibling.bus_name)
            return
        if change != ADDED or bus_name in known_mpris_players:
            return
        app_name = extract_mpris_app_name(bus_name)
        if app_name in known_app_names:
            # The app already has an entity — rebind it if it is currently
            # unavailable (e.g. Chrome restarted with a new bus_name / PID).
            existing = next(
                (
                    e for e in known_mpris_players.values()
                    if e._app_name == app_name and not e.available
                ),
                None,
            )
            if existing is not None:
                _rebind(existing, bus_name)
            return
        entity = OdioMPRISMediaPlayer(ctx, player)
        known_mpris_players[bus_name] = entity
        known_app_names.add(app_name)
        _LOGGER.info("Adding new MPRIS player entity for %s", bus_name)
        async_add_entities([entity])

    config_entry.async_on_unload(ctx.hub.players.on_change(_handle_player_change))


async def async_setup_entry(
    hass: HomeAssistant,
    config_entry: OdioConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up Odio Remote media player based on a config entry."""
    rd = config_entry.runtime_data
    server_info = rd.server_info
    ctx = _MediaPlayerContext(
        entry_id=config_entry.entry_id,
        hub=rd.hub,
        device_info=rd.device_info,
        service_mappings=rd.service_mappings,
        backends=server_info.backends,
        server_hostname=server_info.hostname or None,
    )

    entities: list[MediaPlayerEntity] = [OdioReceiverMediaPlayer(ctx)]
    if server_info.backends.systemd:
        entities += _build_service_entities(ctx)
    if server_info.backends.pulseaudio:
        entities += _build_remote_client_entities(ctx)
    if server_info.backends.mpris:
        entities += _build_mpris_entities(ctx)

    _LOGGER.info(
        "Creating %d media_player entities (1 receiver + %d services + %d standalone clients + %d mpris)",
        len(entities),
        len([e for e in entities if isinstance(e, OdioServiceMediaPlayer)]),
        len([e for e in entities if isinstance(e, OdioPulseClientMediaPlayer)]),
        len([e for e in entities if isinstance(e, OdioMPRISMediaPlayer)]),
    )
    async_add_entities(entities)

    if server_info.backends.systemd:
        _register_dynamic_services(config_entry, ctx, async_add_entities, entities)
    if server_info.backends.pulseaudio:
        _register_dynamic_clients(config_entry, ctx, async_add_entities, entities)
    if server_info.backends.mpris:
        _register_dynamic_mpris(config_entry, ctx, async_add_entities, entities)


# =============================================================================
# Entities
# =============================================================================


class OdioReceiverMediaPlayer(PlayerControlMixin, OdioEntity, MediaPlayerEntity):
    """Representation of the main Odio Remote receiver (the Odio instance).

    Mirrors the active MPRIS player (metadata and transport); volume, mute and
    source stay those of the instance.
    """

    _attr_name = None
    _attr_device_class = MediaPlayerDeviceClass.RECEIVER
    _unique_suffix = "receiver"

    def __init__(self, ctx: _MediaPlayerContext) -> None:
        """Initialize the receiver."""
        super().__init__(ctx.hub, ctx.entry_id, ctx.device_info)
        self._ctx = ctx
        self._backends = ctx.backends
        # Bus names of the playing players, in the order they started.
        self._playing: list[str] = []
        # Last player to have been active; kept once paused so it can be resumed.
        self._active_bus_name: str | None = None
        self._track_active_player()

    async def async_added_to_hass(self) -> None:
        """Subscribe, then catch up on what changed since __init__."""
        await super().async_added_to_hass()
        self._track_active_player()

    @callback
    def _handle_hub_change(self, change: str, obj: Any) -> None:
        if isinstance(obj, Player):
            self._track_active_player()
        super()._handle_hub_change(change, obj)

    def _track_active_player(self) -> None:
        """Elect the most recently started player among those playing."""
        if not self._backends.mpris:
            return
        playing = [player.bus_name for player in self._hub.players.playing]
        self._playing = [name for name in self._playing if name in playing]
        self._playing += [name for name in playing if name not in self._playing]
        if self._playing:
            self._active_bus_name = self._playing[-1]

    def _player(self) -> Player | None:
        """Return the active player: playing, or paused with nothing else playing."""
        if not self._hub.connected or self._active_bus_name is None:
            return None
        player = self._hub.players.get(self._active_bus_name)
        if player is None or player.is_playing:
            return player
        # Only remote clients count as "something else": local sources have their
        # own MPRIS player, and a paused one may keep its stream uncorked.
        if player.playback_status != "Paused" or self._is_remote_client_playing():
            return None
        return player

    def _is_remote_client_playing(self) -> bool:
        return self._backends.pulseaudio and any(
            not client.corked and _is_remote_client(self._ctx, client.state)
            for client in self._hub.audio.clients.values()
        )

    def _change_sources(self) -> tuple:
        sources = []
        if self._backends.pulseaudio:
            sources.append(self._hub.audio.on_change)
        if self._backends.mpris:
            sources.append(self._hub.players.on_change)
        return tuple(sources)

    @property
    def available(self) -> bool:
        """The receiver is always shown; connectivity is reflected in its state."""
        return True

    @property
    def state(self) -> MediaPlayerState | None:
        """Return the state of the device."""
        if not self._hub.connected:
            return MediaPlayerState.OFF

        player = self._player()
        if player is not None:
            return MediaPlayerState.PLAYING if player.is_playing else MediaPlayerState.PAUSED

        if self._backends.pulseaudio and any(
            not client.corked for client in self._hub.audio.clients.values()
        ):
            return MediaPlayerState.PLAYING

        return MediaPlayerState.IDLE

    @property
    def supported_features(self) -> MediaPlayerEntityFeature:
        """Flag media player features that are supported."""
        features = self._transport_features()
        if self._backends.pulseaudio:
            features |= (
                MediaPlayerEntityFeature.VOLUME_SET
                | MediaPlayerEntityFeature.VOLUME_MUTE
                | MediaPlayerEntityFeature.SELECT_SOURCE
            )
        return features

    @property
    def app_name(self) -> str | None:
        """Name of the active player."""
        player = self._player()
        return player.identity or None if player is not None else None

    @property
    def volume_level(self) -> float | None:
        """Volume level of the media player (0..1) — the default output sink."""
        return self._hub.audio.volume

    @property
    def is_volume_muted(self) -> bool:
        """Boolean if volume is currently muted."""
        return bool(self._hub.audio.muted)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Return extra state attributes."""
        attrs: dict[str, Any] = {
            "backends": asdict(self._backends),
        }
        if self._backends.pulseaudio:
            clients = list(self._hub.audio.clients.values())
            attrs["active_clients"] = len(clients)
            attrs["playing_clients"] = len([c for c in clients if not c.corked])
        return attrs

    @property
    def source_list(self) -> list[str] | None:
        """Return the list of available audio outputs."""
        outputs = list(self._hub.audio.outputs.values())
        if not outputs:
            return None
        return [o.description or o.name for o in outputs]

    @property
    def source(self) -> str | None:
        """Return the current default audio output."""
        default = self._hub.audio.default_output
        if default is None:
            return None
        return default.description or default.name

    @api_command
    async def async_select_source(self, source: str) -> None:
        """Set the default audio output."""
        for output in self._hub.audio.outputs.values():
            if (output.description or output.name) == source:
                await output.make_default()
                return

    @api_command
    async def async_set_volume_level(self, volume: float) -> None:
        """Set volume level, range 0..1."""
        await self._hub.audio.set_volume(volume)

    @api_command
    async def async_mute_volume(self, mute: bool) -> None:
        """Mute the volume."""
        await self._hub.audio.set_muted(mute)


class OdioServiceMediaPlayer(MappedEntityMixin, OdioEntity, MediaPlayerEntity):
    """Representation of an Odio Remote service using MappedEntityMixin.

    A service entity is a simple ON/OFF wrapper around a systemd service.
    It has no native media capabilities — playback state, volume, and media
    metadata are all delegated to the mapped entity via MappedEntityMixin.
    """

    def __init__(self, ctx: _MediaPlayerContext, state: ServiceState) -> None:
        """Initialize the service."""
        self._key = state.key
        self._scope = state.scope
        self._service_name = state.name
        self._initial_enabled = state.enabled
        self._unique_suffix = f"service_{state.scope}_{state.name}"
        super().__init__(ctx.hub, ctx.entry_id, ctx.device_info)
        self._service_mappings = ctx.service_mappings
        self._attr_name = f"{state.name} ({state.scope})"

    @property
    def service_key(self) -> str:
        """Return the ``scope/name`` key of the backing service."""
        return self._key

    @property
    def _mapping_key(self) -> str:
        """Return the key used in service_mappings."""
        return self._key

    def _change_sources(self) -> tuple:
        return (self._hub.services.on_change,)

    def _relevant_change(self, change: str, obj: Any) -> bool:
        return isinstance(obj, Service) and obj.state.key == self._key

    def _service(self) -> Service | None:
        return self._hub.services.get(self._key)

    def _is_service_running(self) -> bool:
        """Check if the service is running."""
        service = self._service()
        return bool(service and service.running)

    @property
    def state(self) -> MediaPlayerState:
        """Return the state of the device."""
        mapped_state = self._map_state_from_entity(self._is_service_running)
        if mapped_state is not None:
            return mapped_state

        if not self._is_service_running():
            return MediaPlayerState.OFF

        return MediaPlayerState.IDLE

    @property
    def supported_features(self) -> MediaPlayerEntityFeature:
        """Flag media player features that are supported."""
        base_features = (
            MediaPlayerEntityFeature.TURN_ON
            | MediaPlayerEntityFeature.TURN_OFF
        )
        mapped_features = self._get_mapped_attribute("supported_features")
        return self._get_supported_features(base_features, mapped_features)

    @property
    def volume_level(self) -> float | None:
        """Volume level of the media player (0..1)."""
        return self._get_mapped_attribute("volume_level")

    @property
    def is_volume_muted(self) -> bool:
        """Boolean if volume is currently muted."""
        return self._get_mapped_attribute("is_volume_muted") or False

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Return extra state attributes."""
        service = self._service()
        attrs = {
            ATTR_SERVICE_SCOPE: self._scope,
            ATTR_SERVICE_ENABLED: service.enabled if service else self._initial_enabled,
        }
        if service is not None:
            attrs[ATTR_SERVICE_ACTIVE] = service.state.active_state
            attrs["running"] = service.running
        if self._mapped_entity:
            attrs["mapped_entity"] = self._mapped_entity
        return attrs

    @api_command
    async def async_turn_on(self) -> None:
        """Turn the media player on."""
        _LOGGER.debug("Turning on service %s", self._key)
        await self._hub.client.service_enable(self._scope, self._service_name)

    @api_command
    async def async_turn_off(self) -> None:
        """Turn the media player off."""
        _LOGGER.debug("Turning off service %s", self._key)
        await self._hub.client.service_disable(self._scope, self._service_name)

    @api_command
    async def async_set_volume_level(self, volume: float) -> None:
        """Set volume level, range 0..1."""
        await self._delegate_to_hass("volume_set", {"volume_level": volume})

    @api_command
    async def async_mute_volume(self, mute: bool) -> None:
        """Mute the volume."""
        await self._delegate_to_hass("volume_mute", {"is_volume_muted": mute})


class OdioPulseClientMediaPlayer(MappedEntityMixin, OdioEntity, MediaPlayerEntity):
    """Representation of a standalone audio client using MappedEntityMixin."""

    def __init__(self, ctx: _MediaPlayerContext, state: AudioClientState) -> None:
        """Initialize the standalone client."""
        self._client_name = state.name
        self._client_host = state.host

        safe_name = re.sub(r"[^a-z0-9_]+", "_", self._client_name.lower()).strip("_")
        self._unique_suffix = f"remote_{safe_name}"
        super().__init__(ctx.hub, ctx.entry_id, ctx.device_info)
        self._service_mappings = ctx.service_mappings
        self._server_hostname = ctx.server_hostname
        self._attr_name = self._client_name

        _LOGGER.debug(
            "Created standalone client entity for '%s' from host '%s' with unique_id '%s'",
            self._client_name,
            self._client_host,
            self._attr_unique_id,
        )

    @property
    def _mapping_key(self) -> str:
        """Return the key used in service_mappings."""
        return f"client:{self._client_name}"

    def _change_sources(self) -> tuple:
        return (self._hub.audio.on_change,)

    def _relevant_change(self, change: str, obj: Any) -> bool:
        return isinstance(obj, AudioClient) and obj.name == self._client_name

    def _client(self) -> AudioClient | None:
        """Return the live audio client, or None when disconnected."""
        return self._hub.audio.clients.get(self._client_name)

    @property
    def state(self) -> MediaPlayerState:
        """Return the state of the device."""
        mapped_state = self._map_state_from_entity(self._client)
        if mapped_state is not None:
            return mapped_state
        client = self._client()
        if client is None:
            return MediaPlayerState.OFF
        if not client.corked:
            return MediaPlayerState.PLAYING
        return MediaPlayerState.IDLE

    @property
    def supported_features(self) -> MediaPlayerEntityFeature:
        """Flag media player features that are supported."""
        base_features = MediaPlayerEntityFeature.VOLUME_MUTE | MediaPlayerEntityFeature.VOLUME_SET
        mapped_features = self._get_mapped_attribute("supported_features")
        return self._get_supported_features(base_features, mapped_features)

    @property
    def volume_level(self) -> float | None:
        """Volume level of the media player (0..1)."""
        volume = self._get_mapped_attribute("volume_level")
        if volume is not None:
            return volume
        client = self._client()
        if client is not None:
            return client.volume
        return None

    @property
    def is_volume_muted(self) -> bool:
        """Boolean if volume is currently muted."""
        muted = self._get_mapped_attribute("is_volume_muted")
        if muted is not None:
            return muted
        client = self._client()
        if client is not None:
            return client.muted
        return False

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Return extra state attributes."""
        client = self._client()
        attrs = {
            "client_name": self._client_name,
            "remote_host": self._client_host,
            "server_hostname": self._server_hostname,
        }
        if self._mapped_entity:
            attrs["mapped_entity"] = self._mapped_entity
        if client is None:
            attrs["status"] = "disconnected"
            return attrs
        state = client.state
        attrs["status"] = "connected"
        attrs[ATTR_CLIENT_ID] = state.id
        attrs[ATTR_APP] = state.app
        attrs[ATTR_BACKEND] = state.backend
        attrs[ATTR_USER] = state.user
        attrs[ATTR_HOST] = state.host
        attrs[ATTR_CORKED] = state.corked
        props = state.props
        if "native-protocol.peer" in props:
            attrs["connection"] = props["native-protocol.peer"]
        if "application.process.host" in props:
            attrs["remote_host"] = props["application.process.host"]
        if "application.version" in props:
            attrs["app_version"] = props["application.version"]
        return attrs

    @api_command
    async def async_set_volume_level(self, volume: float) -> None:
        """Set volume level, range 0..1."""
        await self._set_volume_with_fallback(volume, self._client)

    @api_command
    async def async_mute_volume(self, mute: bool) -> None:
        """Mute the volume."""
        await self._mute_with_fallback(mute, self._client)


class OdioMPRISMediaPlayer(PlayerControlMixin, MappedEntityMixin, OdioEntity, MediaPlayerEntity):
    """MPRIS media player entity with full native MPRIS support."""

    def __init__(self, ctx: _MediaPlayerContext, player: Player) -> None:
        """Initialize the MPRIS media player."""
        self._player_name = player.bus_name
        self._app_name = extract_mpris_app_name(self._player_name)

        safe_name = re.sub(r"[^a-z0-9_]+", "_", self._app_name.lower()).strip("_")
        self._unique_suffix = f"mpris_{safe_name}"
        super().__init__(ctx.hub, ctx.entry_id, ctx.device_info)
        self._service_mappings = ctx.service_mappings

        if player.identity:
            self._attr_name = player.identity
        else:
            self._attr_name = self._app_name.replace("_", " ").title()

        _LOGGER.debug(
            "Initialized MPRIS player: unique_id=%s, name=%s, bus_name=%s",
            self._attr_unique_id,
            self._attr_name,
            self._player_name,
        )

    @property
    def _mapping_key(self) -> str:
        """Return the key used in service_mappings.

        Keyed by app name (stable across browser/HA restarts), not the
        volatile bus_name — see also unique_id derivation in __init__.
        """
        return f"mpris:{self._app_name}"

    def _change_sources(self) -> tuple:
        return (self._hub.players.on_change,)

    def _relevant_change(self, change: str, obj: Any) -> bool:
        return isinstance(obj, Player) and obj.bus_name == self._player_name

    def _player(self) -> Player | None:
        """Return the live player, or None when gone."""
        return self._hub.players.get(self._player_name)

    @property
    def available(self) -> bool:
        """Return True if the player is reported by the hub and not removed."""
        player = self._player()
        return self._hub.connected and player is not None and player.available

    @property
    def state(self) -> MediaPlayerState:
        """Return the state of the player."""
        if not self.available:
            return MediaPlayerState.OFF

        player = self._player()
        if player is None:
            return MediaPlayerState.OFF

        if player.playback_status == "Playing":
            return MediaPlayerState.PLAYING
        if player.playback_status == "Paused":
            return MediaPlayerState.PAUSED
        return MediaPlayerState.IDLE

    @property
    def supported_features(self) -> MediaPlayerEntityFeature:
        """Return supported features based on MPRIS capabilities and mapped entity."""
        player = self._player()
        mapped_features = self._get_mapped_attribute("supported_features")

        features = self._transport_features()

        if player is not None:
            caps = player.capabilities
            if caps.can_control and player.volume is not None:
                features |= MediaPlayerEntityFeature.VOLUME_SET | MediaPlayerEntityFeature.VOLUME_STEP
            if player.tracklist_supported:
                # PLAY_MEDIA covers GoTo on a browsed entry; editing needs AddTrack.
                features |= (
                    MediaPlayerEntityFeature.BROWSE_MEDIA | MediaPlayerEntityFeature.PLAY_MEDIA
                )
                if player.can_edit_tracks:
                    features |= (
                        MediaPlayerEntityFeature.MEDIA_ENQUEUE
                        | MediaPlayerEntityFeature.CLEAR_PLAYLIST
                    )

        return self._get_supported_features(features, mapped_features)

    @property
    def volume_level(self) -> float | None:
        """Volume level of the media player (0..1)."""
        player = self._player()
        if player is not None:
            return player.volume
        return None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Return additional state attributes."""
        player = self._player()
        if player is None:
            return {}

        caps = player.capabilities
        attrs = {
            "player_name": self._player_name,
            "identity": player.identity,
            "playback_status": player.playback_status,
            "can_control": caps.can_control,
            "can_play": caps.can_play,
            "can_pause": caps.can_pause,
            "can_seek": caps.can_seek,
            "can_go_next": caps.can_go_next,
            "can_go_previous": caps.can_go_previous,
        }
        if self._mapped_entity:
            attrs["mapped_entity"] = self._mapped_entity
        return attrs

    @api_command
    async def async_set_volume_level(self, volume: float) -> None:
        """Set volume level (0..1)."""
        player = self._player()
        if player is not None and player.capabilities.can_control and player.volume is not None:
            _LOGGER.debug("MPRIS set volume %s: %s", volume, self._player_name)
            await player.set_volume(volume)
            return
        await self._delegate_to_hass("volume_set", {"volume_level": volume})

    @api_command
    async def async_volume_up(self) -> None:
        """Volume up by 5%."""
        current = self.volume_level
        if current is not None:
            await self.async_set_volume_level(min(1.0, current + 0.05))

    @api_command
    async def async_volume_down(self) -> None:
        """Volume down by 5%."""
        current = self.volume_level
        if current is not None:
            await self.async_set_volume_level(max(0.0, current - 0.05))

    # Tracklist — the MPRIS TrackList mapped onto HA's browse/enqueue surfaces

    async def async_browse_media(
        self,
        media_content_type: MediaType | str | None = None,
        media_content_id: str | None = None,
    ) -> BrowseMedia:
        """Browse the player's tracklist."""
        player = self._player()
        if player is None or not player.tracklist_supported:
            raise BrowseError(f"{self._attr_name} has no tracklist")

        if player.tracklist is None:
            # The eager sync failed, or the player showed up after it.
            try:
                await player.refresh_tracklist()
            except OdioError as err:
                raise BrowseError(f"Cannot fetch the tracklist of {self._player_name}") from err

        return BrowseMedia(
            media_class=MediaClass.PLAYLIST,
            media_content_type=MediaType.PLAYLIST,
            media_content_id=_TRACKLIST_ROOT,
            title=self._attr_name or self._app_name,
            can_play=False,
            can_expand=True,
            children=[_browse_track(track) for track in player.tracks],
            children_media_class=MediaClass.TRACK,
        )

    @api_command
    async def async_play_media(
        self, media_type: MediaType | str, media_id: str, **kwargs: Any
    ) -> None:
        """Play a tracklist entry, or add a URI to the tracklist."""
        player = self._player()
        if player is None or not player.tracklist_supported:
            await self._delegate_to_hass(
                "play_media",
                {"media_content_type": media_type, "media_content_id": media_id},
            )
            return

        # A browsed media_id is a track_id — a D-Bus object path. URIs never
        # start with a bare "/", so an object path must never reach add_track.
        if media_id.startswith("/"):
            if not any(track.track_id == media_id for track in player.tracks):
                await player.refresh_tracklist()
            if not any(track.track_id == media_id for track in player.tracks):
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="track_not_found",
                    translation_placeholders={"track_id": media_id},
                )
            _LOGGER.debug("MPRIS goto %s: %s", media_id, self._player_name)
            await player.go_to(media_id)
            return

        # HA-internal URIs (TTS, local media) -> absolute http(s) URL.
        if media_source.is_media_source_id(media_id):
            sourced = await media_source.async_resolve_media(
                self.hass, media_id, self.entity_id
            )
            media_id = async_process_play_media_url(self.hass, sourced.url)

        enqueue = kwargs.get(ATTR_MEDIA_ENQUEUE)
        if enqueue == MediaPlayerEnqueue.ADD:
            await player.add_track(media_id)
            return
        if enqueue == MediaPlayerEnqueue.REPLACE:
            await self.async_clear_playlist()
            await player.add_track(media_id, set_as_current=True)
            return
        # NEXT and PLAY both insert after the current track; PLAY (and no
        # enqueue at all) also jumps to it.
        await player.add_track(
            media_id,
            after_track=player.current_track,
            set_as_current=enqueue != MediaPlayerEnqueue.NEXT,
        )

    @api_command
    async def async_clear_playlist(self) -> None:
        """Empty the tracklist — MPRIS only removes one entry at a time."""
        player = self._player()
        if player is None:
            return
        for track in list(player.tracks):
            await player.remove_track(track)


def _browse_track(track: Track) -> BrowseMedia:
    """Map a tracklist entry to a browsable, playable media item."""
    title = track.title or track.track_id
    if track.artist:
        title = f"{title} — {track.artist}"
    art_url = track.art_url
    return BrowseMedia(
        media_class=MediaClass.TRACK,
        media_content_type=MediaType.MUSIC,
        media_content_id=track.track_id,
        title=title,
        can_play=True,
        can_expand=False,
        # file:// artwork is only reachable through the per-player /cover proxy.
        thumbnail=art_url if art_url and art_url.startswith("http") else None,
    )
