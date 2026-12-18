"""Mixins for media_player entities: mapped-entity delegation and MPRIS player control."""
from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from homeassistant.components.media_player import (
    MediaPlayerEntity,
    MediaPlayerEntityFeature,
    MediaPlayerState,
    MediaType,
    RepeatMode,
)
from homeassistant.core import callback
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.event import async_track_state_change_event
from pyodio import AudioClient, Player

from .helpers import api_command

_LOGGER = logging.getLogger(__name__)


class MappedEntityMixin(Entity):
    """Mixin for entities that can delegate to mapped entities.

    Subclasses must set ``self._service_mappings`` (the entry's mapping dict)
    before ``async_added_to_hass`` and implement the ``_mapping_key`` property.
    """

    _service_mappings: dict[str, str]

    async def async_added_to_hass(self) -> None:
        """Track state changes of the mapped entity.

        Without this, properties delegated to the mapped entity (media_title,
        position, etc.) only refresh when our own data pushes an update.
        Under SSE that happens rarely, so the wrapper would appear frozen
        whenever the underlying player's state changed independently.
        """
        await super().async_added_to_hass()
        mapped = self._mapped_entity
        if mapped:
            self.async_on_remove(
                async_track_state_change_event(
                    self.hass, [mapped], self._handle_mapped_state_change
                )
            )

    @callback
    def _handle_mapped_state_change(self, event) -> None:
        """Refresh this entity when the mapped entity's state changes."""
        self.async_write_ha_state()

    @property
    def _mapping_key(self) -> str:
        """Return the key used in service_mappings. Must be implemented by subclass."""
        raise NotImplementedError("Subclass must implement _mapping_key")

    @property
    def _mapped_entity(self) -> str | None:
        """Get the mapped entity_id, if configured."""
        return self._service_mappings.get(self._mapping_key)

    def _get_mapped_state(self):
        """Get the state object of the mapped entity."""
        if not self._mapped_entity or not self.hass:
            return None
        return self.hass.states.get(self._mapped_entity)

    def _get_mapped_attribute(self, attribute: str) -> Any | None:
        """Get an attribute from the mapped entity."""
        mapped_state = self._get_mapped_state()
        if mapped_state:
            return mapped_state.attributes.get(attribute)
        return None

    def _get_supported_features(
        self,
        base_features: MediaPlayerEntityFeature,
        mapped_features: MediaPlayerEntityFeature | None,
    ) -> MediaPlayerEntityFeature:
        """Add mapped features to base features.

        Args:
            base_features: Native features of this entity
            mapped_features: Features from the mapped entity (or None)

        Returns:
            Combined features
        """
        if mapped_features is None:
            return base_features

        features = base_features
        delegatable = {
            MediaPlayerEntityFeature.PLAY,
            MediaPlayerEntityFeature.PAUSE,
            MediaPlayerEntityFeature.STOP,
            MediaPlayerEntityFeature.NEXT_TRACK,
            MediaPlayerEntityFeature.PREVIOUS_TRACK,
            MediaPlayerEntityFeature.SEEK,
            MediaPlayerEntityFeature.SELECT_SOURCE,
            MediaPlayerEntityFeature.SHUFFLE_SET,
            MediaPlayerEntityFeature.REPEAT_SET,
        }

        for feature in delegatable:
            if mapped_features & feature:
                features |= feature

        return features

    async def _delegate_to_hass(self, service: str, data: dict | None = None) -> bool:
        """Delegate a media_player service call to the mapped entity.

        Args:
            service: Service name (e.g., "media_play")
            data: Optional service data

        Returns:
            True if delegation succeeded, False otherwise
        """
        if not self._mapped_entity or not self.hass:
            _LOGGER.debug("No mapped entity available for %s", service)
            return False

        if data is None:
            data = {}

        data.setdefault("entity_id", self._mapped_entity)
        _LOGGER.debug("Delegating %s to %s with %s", service, self._mapped_entity, data)

        try:
            await self.hass.services.async_call(
                "media_player",
                service,
                data,
                blocking=True,
            )
            return True
        except Exception as err:  # noqa: BLE001 - mapped entity belongs to another integration; any failure must stay contained
            _LOGGER.warning(
                "Failed to delegate %s to %s: %s", service, self._mapped_entity, err
            )
            return False

    # =========================================================================
    # Media properties delegated to mapped entity
    # =========================================================================

    @property
    def media_content_id(self) -> str | None:
        """Content ID of current playing media."""
        return self._get_mapped_attribute("media_content_id")

    @property
    def media_content_type(self) -> str | None:
        """Content type of current playing media."""
        return self._get_mapped_attribute("media_content_type")

    @property
    def media_duration(self) -> int | None:
        """Duration of current playing media in seconds."""
        return self._get_mapped_attribute("media_duration")

    @property
    def media_position(self) -> int | None:
        """Position of current playing media in seconds."""
        return self._get_mapped_attribute("media_position")

    @property
    def media_position_updated_at(self):
        """When was the position of the current playing media valid."""
        return self._get_mapped_attribute("media_position_updated_at")

    @property
    def media_title(self) -> str | None:
        """Title of current playing media."""
        return self._get_mapped_attribute("media_title")

    @property
    def media_artist(self) -> str | None:
        """Artist of current playing media."""
        return self._get_mapped_attribute("media_artist")

    @property
    def media_album_name(self) -> str | None:
        """Album name of current playing media."""
        return self._get_mapped_attribute("media_album_name")

    @property
    def media_track(self) -> int | None:
        """Track number of current playing media."""
        return self._get_mapped_attribute("media_track")

    @property
    def media_image_url(self) -> str | None:
        """Image url of current playing media."""
        return self._get_mapped_attribute("entity_picture")

    @property
    def shuffle(self) -> bool | None:
        """Boolean if shuffle is enabled."""
        return self._get_mapped_attribute("shuffle")

    @property
    def repeat(self) -> str | None:
        """Return current repeat mode."""
        return self._get_mapped_attribute("repeat")

    @property
    def source(self) -> str | None:
        """Name of the current input source."""
        return self._get_mapped_attribute("source")

    @property
    def source_list(self) -> list[str] | None:
        """List of available input sources."""
        return self._get_mapped_attribute("source_list")

    # =========================================================================
    # Media control actions delegated to mapped entity
    # =========================================================================

    async def async_media_play(self) -> None:
        """Send play command."""
        await self._delegate_to_hass("media_play")

    async def async_media_pause(self) -> None:
        """Send pause command."""
        await self._delegate_to_hass("media_pause")

    async def async_media_stop(self) -> None:
        """Send stop command."""
        await self._delegate_to_hass("media_stop")

    async def async_media_next_track(self) -> None:
        """Send next track command."""
        await self._delegate_to_hass("media_next_track")

    async def async_media_previous_track(self) -> None:
        """Send previous track command."""
        await self._delegate_to_hass("media_previous_track")

    async def async_media_seek(self, position: float) -> None:
        """Send seek command."""
        await self._delegate_to_hass("media_seek", {"seek_position": position})

    async def async_set_shuffle(self, shuffle: bool) -> None:
        """Enable/disable shuffle mode."""
        await self._delegate_to_hass("shuffle_set", {"shuffle": shuffle})

    async def async_set_repeat(self, repeat: RepeatMode) -> None:
        """Set repeat mode."""
        await self._delegate_to_hass("repeat_set", {"repeat": repeat})

    async def async_select_source(self, source: str) -> None:
        """Select input source."""
        await self._delegate_to_hass("select_source", {"source": source})

    # =========================================================================
    # State mapping helper
    # =========================================================================

    def _map_state_from_entity(self, is_available_func) -> MediaPlayerState | None:
        """Map state from mapped entity if available.

        Args:
            is_available_func: Callable that returns truthy if device is available

        Returns:
            Mapped MediaPlayerState or None if no mapping available
        """
        if not self._mapped_entity or not self.hass:
            return None

        mapped_state = self.hass.states.get(self._mapped_entity)
        if not mapped_state:
            return None

        # Check availability first
        if not is_available_func():
            return MediaPlayerState.OFF

        # Map the state from the mapped entity
        # Note: we intentionally do NOT map "off" here — the mapped entity
        # being "off" doesn't mean our entity should be off (e.g. MPD entity
        # reports "off" when idle, but the systemd service is still running).
        # Let the caller's fallback logic decide the correct state.
        if mapped_state.state == "playing":
            return MediaPlayerState.PLAYING
        if mapped_state.state == "paused":
            return MediaPlayerState.PAUSED
        if mapped_state.state in ("idle", "on"):
            return MediaPlayerState.IDLE

        return None

    # =========================================================================
    # Volume control with delegation fallback
    # =========================================================================

    async def _control_with_fallback(
        self,
        service_name: str,
        service_data: dict,
        get_client: Callable[[], AudioClient | None],
        client_action: Callable[[AudioClient], Any],
    ) -> None:
        """Delegate to the mapped entity first, else act on the audio client.

        Args:
            service_name: Service to call on mapped entity (e.g., "volume_set")
            service_data: Data for the service call
            get_client: Callable returning the pyodio AudioClient for fallback
            client_action: Awaitable-returning action applied to the client
        """
        if await self._delegate_to_hass(service_name, service_data):
            return

        client = get_client()
        if client is None:
            _LOGGER.warning("Cannot %s: audio client not available", service_name)
            return

        await client_action(client)

    async def _set_volume_with_fallback(
        self,
        volume: float,
        get_client: Callable[[], AudioClient | None],
    ) -> None:
        """Set volume level with delegation to mapped entity first."""
        await self._control_with_fallback(
            "volume_set",
            {"volume_level": volume},
            get_client,
            lambda client: client.set_volume(volume),
        )

    async def _mute_with_fallback(
        self,
        mute: bool,
        get_client: Callable[[], AudioClient | None],
    ) -> None:
        """Mute volume with delegation to mapped entity first."""
        await self._control_with_fallback(
            "volume_mute",
            {"is_volume_muted": mute},
            get_client,
            lambda client: client.set_muted(mute),
        )


class PlayerControlMixin(MediaPlayerEntity):
    """Metadata and transport of the MPRIS player returned by ``_player()``.

    List it before ``MappedEntityMixin``: commands the player cannot handle go
    to ``super()``, i.e. the mapped entity when there is one.
    """

    def _player(self) -> Player | None:
        """Return the live player to mirror, or None. Must be implemented by subclass."""
        raise NotImplementedError("Subclass must implement _player")

    def _transport_features(self) -> MediaPlayerEntityFeature:
        """Return the transport features the player supports."""
        features = MediaPlayerEntityFeature(0)
        player = self._player()
        if player is None:
            return features
        caps = player.capabilities
        if caps.can_play:
            features |= MediaPlayerEntityFeature.PLAY
        if caps.can_pause:
            features |= MediaPlayerEntityFeature.PAUSE
        if caps.can_control:
            features |= MediaPlayerEntityFeature.STOP
        if caps.can_go_next:
            features |= MediaPlayerEntityFeature.NEXT_TRACK
        if caps.can_go_previous:
            features |= MediaPlayerEntityFeature.PREVIOUS_TRACK
        if caps.can_seek:
            features |= MediaPlayerEntityFeature.SEEK
        if player.shuffle is not None:
            features |= MediaPlayerEntityFeature.SHUFFLE_SET
        if player.loop_status is not None:
            features |= MediaPlayerEntityFeature.REPEAT_SET
        return features

    @property
    def media_content_type(self) -> str | None:
        """Content type of current playing media."""
        return MediaType.MUSIC if self._player() is not None else None

    @property
    def media_duration(self) -> int | None:
        """Duration of current playing media in seconds."""
        player = self._player()
        if player is not None and player.duration is not None:
            return player.duration // 1_000_000
        return None

    @property
    def media_position(self) -> int | None:
        """Position of current playing media in seconds.

        The raw beacon position is returned together with
        ``media_position_updated_at`` — HA extrapolates while playing.
        """
        player = self._player()
        if player is not None and player.state.position is not None:
            return player.state.position // 1_000_000
        return None

    @property
    def media_position_updated_at(self) -> datetime | None:
        """When was the position of the current playing media valid."""
        player = self._player()
        if player is None:
            return None
        updated_at = player.state.position_updated_at
        if updated_at is not None and updated_at.tzinfo is None:
            updated_at = updated_at.replace(tzinfo=UTC)
        return updated_at

    @property
    def media_title(self) -> str | None:
        """Title of current playing media."""
        player = self._player()
        return player.title if player is not None else None

    @property
    def media_artist(self) -> str | None:
        """Artist of current playing media."""
        player = self._player()
        return player.artist if player is not None else None

    @property
    def media_album_name(self) -> str | None:
        """Album name of current playing media."""
        player = self._player()
        return player.album if player is not None else None

    @property
    def media_image_url(self) -> str | None:
        """Image url of current playing media.

        Routes through the go-odio-api /cover proxy so file:// artwork
        (served from the Odio host's filesystem) is reachable by HA, while
        http(s) URLs are redirected by the proxy. Cache-busts on trackid and
        artUrl, matching the go-odio-api UI.
        """
        player = self._player()
        if player is not None and player.art_url:
            return player.cover_url
        return None

    @property
    def shuffle(self) -> bool | None:
        """Boolean if shuffle is enabled."""
        player = self._player()
        return player.shuffle if player is not None else None

    @property
    def repeat(self) -> RepeatMode | None:
        """Return current repeat mode."""
        player = self._player()
        if player is not None:
            if player.loop_status == "None":
                return RepeatMode.OFF
            if player.loop_status == "Track":
                return RepeatMode.ONE
            if player.loop_status == "Playlist":
                return RepeatMode.ALL
        return None

    # Transport — the player's own API when it has the capability, else the next class

    @api_command
    async def async_media_play(self) -> None:
        """Send play command."""
        player = self._player()
        if player is not None and player.capabilities.can_play:
            _LOGGER.debug("MPRIS play: %s", player.bus_name)
            await player.play()
            return
        await super().async_media_play()

    @api_command
    async def async_media_pause(self) -> None:
        """Send pause command."""
        player = self._player()
        if player is not None and player.capabilities.can_pause:
            _LOGGER.debug("MPRIS pause: %s", player.bus_name)
            await player.pause()
            return
        await super().async_media_pause()

    @api_command
    async def async_media_stop(self) -> None:
        """Send stop command."""
        player = self._player()
        if player is not None and player.capabilities.can_control:
            _LOGGER.debug("MPRIS stop: %s", player.bus_name)
            await player.stop()
            return
        await super().async_media_stop()

    @api_command
    async def async_media_next_track(self) -> None:
        """Send next track command."""
        player = self._player()
        if player is not None and player.capabilities.can_go_next:
            _LOGGER.debug("MPRIS next: %s", player.bus_name)
            await player.next()
            return
        await super().async_media_next_track()

    @api_command
    async def async_media_previous_track(self) -> None:
        """Send previous track command."""
        player = self._player()
        if player is not None and player.capabilities.can_go_previous:
            _LOGGER.debug("MPRIS previous: %s", player.bus_name)
            await player.previous()
            return
        await super().async_media_previous_track()

    @api_command
    async def async_media_seek(self, position: float) -> None:
        """Seek to position (in seconds)."""
        player = self._player()
        if player is not None and player.capabilities.can_seek:
            _LOGGER.debug("MPRIS seek to %s: %s", position, player.bus_name)
            await player.set_position(int(position * 1_000_000))
            return
        await super().async_media_seek(position)

    @api_command
    async def async_set_shuffle(self, shuffle: bool) -> None:
        """Enable/disable shuffle mode."""
        player = self._player()
        if player is not None and player.shuffle is not None:
            _LOGGER.debug("MPRIS set shuffle %s: %s", shuffle, player.bus_name)
            await player.set_shuffle(shuffle)
            return
        await super().async_set_shuffle(shuffle)

    @api_command
    async def async_set_repeat(self, repeat: RepeatMode) -> None:
        """Set repeat mode."""
        player = self._player()
        if player is not None and player.loop_status is not None:
            _LOGGER.debug("MPRIS set repeat %s: %s", repeat, player.bus_name)
            if repeat == RepeatMode.ONE:
                loop_status = "Track"
            elif repeat == RepeatMode.ALL:
                loop_status = "Playlist"
            else:
                loop_status = "None"
            await player.set_loop(loop_status)
            return
        await super().async_set_repeat(repeat)
