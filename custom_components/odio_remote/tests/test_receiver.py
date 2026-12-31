"""Tests for OdioReceiverMediaPlayer: source (audio output) and active player."""

from unittest.mock import MagicMock

import pytest
from homeassistant.components.media_player import MediaPlayerEntityFeature, MediaPlayerState
from pyodio import Backends

from custom_components.odio_remote.media_player import (
    OdioReceiverMediaPlayer,
    _MediaPlayerContext,
)

from .conftest import (
    MOCK_CLIENTS,
    MOCK_DEVICE_INFO,
    MOCK_OUTPUTS,
    MOCK_PLAYERS,
    make_hub,
    push_event,
    set_connected,
)

ENTRY_ID = "test_entry_id"


def _make_receiver(outputs=None, backends=None, seed_audio=True):
    audio = None
    if seed_audio:
        audio = {"kind": "pipewire", "clients": MOCK_CLIENTS, "outputs": outputs or []}
    hub = make_hub(audio=audio)
    ctx = _MediaPlayerContext(
        entry_id=ENTRY_ID,
        hub=hub,
        device_info=MOCK_DEVICE_INFO,
        service_mappings={},
        backends=backends if backends is not None else hub.server.backends,
        server_hostname="htpc",
    )
    return OdioReceiverMediaPlayer(ctx), hub


# ---------------------------------------------------------------------------
# source_list
# ---------------------------------------------------------------------------


class TestReceiverSourceList:
    def test_returns_output_descriptions(self):
        receiver, _ = _make_receiver(outputs=MOCK_OUTPUTS)
        sources = receiver.source_list
        assert len(sources) == 5
        assert "Built-in Audio Analog Stereo" in sources
        assert "SnapAir" in sources
        assert "Audio interne Stéréo on pi@rasponkyold" in sources

    def test_returns_none_when_no_outputs(self):
        receiver, _ = _make_receiver(outputs=[])
        assert receiver.source_list is None

    def test_returns_none_when_no_audio_data(self):
        receiver, _ = _make_receiver(seed_audio=False)
        assert receiver.source_list is None


# ---------------------------------------------------------------------------
# source (current)
# ---------------------------------------------------------------------------


class TestReceiverSource:
    def test_returns_default_output(self):
        receiver, _ = _make_receiver(outputs=MOCK_OUTPUTS)
        assert receiver.source == "Audio interne Stéréo on pi@rasponkyold"

    def test_returns_none_when_no_default(self):
        outputs = [{"id": 1, "name": "sink", "description": "Sink", "default": False}]
        receiver, _ = _make_receiver(outputs=outputs)
        assert receiver.source is None

    def test_returns_none_when_no_audio_data(self):
        receiver, _ = _make_receiver(seed_audio=False)
        assert receiver.source is None


# ---------------------------------------------------------------------------
# async_select_source
# ---------------------------------------------------------------------------


class TestReceiverSelectSource:
    async def test_calls_api_with_output_name(self):
        receiver, hub = _make_receiver(outputs=MOCK_OUTPUTS)

        await receiver.async_select_source("SnapAir")

        hub.client.set_default_output.assert_awaited_once_with(
            "raop_sink.nas-2.local.2a01:cb0c:796:200:3285:a9ff:fe40:f90f.5000"
        )

    async def test_unknown_source_does_nothing(self):
        receiver, hub = _make_receiver(outputs=MOCK_OUTPUTS)

        await receiver.async_select_source("Nonexistent")

        hub.client.set_default_output.assert_not_awaited()


# ---------------------------------------------------------------------------
# supported_features includes SELECT_SOURCE
# ---------------------------------------------------------------------------


class TestReceiverSupportedFeatures:
    def test_includes_select_source_with_pulseaudio(self):
        receiver, _ = _make_receiver(outputs=MOCK_OUTPUTS)
        assert receiver.supported_features & MediaPlayerEntityFeature.SELECT_SOURCE

    def test_includes_select_source_even_without_outputs(self):
        receiver, _ = _make_receiver(outputs=[])
        assert receiver.supported_features & MediaPlayerEntityFeature.SELECT_SOURCE

    def test_no_select_source_when_no_pulseaudio(self):
        receiver, _ = _make_receiver(outputs=MOCK_OUTPUTS, backends=Backends())
        assert not (receiver.supported_features & MediaPlayerEntityFeature.SELECT_SOURCE)


# ---------------------------------------------------------------------------
# Active player — metadata and transport of the playing MPRIS player
# ---------------------------------------------------------------------------

SPOTIFY = MOCK_PLAYERS[0]
MPD = {
    "bus_name": "org.mpris.MediaPlayer2.mpd",
    "identity": "Music Player Daemon",
    "playback_status": "Stopped",
    "metadata": {"xesam:title": "MPD title"},
    "capabilities": {"can_play": True, "can_pause": True, "can_control": True},
}
LOCAL_CLIENT = {"name": "Playback", "host": "htpc", "corked": False}
REMOTE_CLIENT = {"name": "Tunnel for me@laptop", "host": "laptop", "corked": False}


class TestReceiverActivePlayer:
    async def _make(self, *players, clients=(), outputs=(), backends=None):
        hub = make_hub(
            audio={"kind": "pipewire", "clients": list(clients), "outputs": list(outputs)},
            players=list(players),
        )
        receiver = OdioReceiverMediaPlayer(
            _MediaPlayerContext(
                entry_id=ENTRY_ID,
                hub=hub,
                device_info=MOCK_DEVICE_INFO,
                service_mappings={},
                backends=backends or Backends(mpris=True, pulseaudio=True),
                server_hostname="htpc",
            )
        )
        receiver.hass = MagicMock()
        receiver.async_write_ha_state = MagicMock()
        await receiver.async_added_to_hass()
        return receiver, hub

    @staticmethod
    def _set_status(hub, player, status):
        push_event(hub, "player.updated", {"data": {**player, "playback_status": status}})

    async def test_mirrors_playing_player(self):
        receiver, hub = await self._make(MPD, SPOTIFY)
        player = hub.players[SPOTIFY["bus_name"]]
        assert receiver.state == MediaPlayerState.PLAYING
        assert receiver.app_name == "Spotify"
        assert receiver.media_title == "Narcozik"
        assert receiver.media_artist == player.artist
        assert receiver.media_album_name == "Etoiles du sol"
        assert receiver.media_duration == 223
        assert receiver.media_position == 28
        assert receiver.media_image_url == player.cover_url

    async def test_no_player_playing(self):
        receiver, _ = await self._make(MPD, {**SPOTIFY, "playback_status": "Paused"})
        assert receiver.state == MediaPlayerState.IDLE
        assert receiver.app_name is None
        assert receiver.media_title is None
        assert receiver.media_content_type is None
        assert not receiver.supported_features & MediaPlayerEntityFeature.PLAY

    async def test_features_follow_player_and_keep_receiver_ones(self):
        receiver, _ = await self._make({**MPD, "playback_status": "Playing"})
        features = receiver.supported_features
        assert features & MediaPlayerEntityFeature.PAUSE
        assert features & MediaPlayerEntityFeature.SELECT_SOURCE
        assert features & MediaPlayerEntityFeature.VOLUME_SET
        assert not features & MediaPlayerEntityFeature.NEXT_TRACK
        assert not features & MediaPlayerEntityFeature.SHUFFLE_SET

    @pytest.mark.parametrize("clients", [[], [LOCAL_CLIENT]], ids=["no_stream", "own_stream_uncorked"])
    async def test_paused_player_is_kept_and_can_resume(self, clients):
        receiver, hub = await self._make(SPOTIFY, clients=clients)
        self._set_status(hub, SPOTIFY, "Paused")

        assert receiver.state == MediaPlayerState.PAUSED
        assert receiver.media_title == "Narcozik"
        await receiver.async_media_play()
        hub.client.player_play.assert_awaited_once_with(SPOTIFY["bus_name"])

    async def test_stopped_player_is_dropped(self):
        receiver, hub = await self._make(SPOTIFY)
        self._set_status(hub, SPOTIFY, "Stopped")
        assert receiver.state == MediaPlayerState.IDLE
        assert receiver.media_title is None

    async def test_removed_player_is_dropped(self):
        receiver, hub = await self._make(SPOTIFY)
        push_event(hub, "player.removed", {"bus_name": SPOTIFY["bus_name"]})
        assert receiver.state == MediaPlayerState.IDLE
        assert receiver.media_title is None

    async def test_last_started_player_wins(self):
        # MPD comes first in the hub, so insertion order alone would pick Spotify.
        receiver, hub = await self._make(MPD, SPOTIFY)
        self._set_status(hub, MPD, "Playing")
        assert receiver.app_name == "Music Player Daemon"

        # An update of the older one is not a new start.
        self._set_status(hub, SPOTIFY, "Playing")
        assert receiver.app_name == "Music Player Daemon"

    async def test_falls_back_to_player_still_playing(self):
        receiver, hub = await self._make(MPD, SPOTIFY)
        self._set_status(hub, MPD, "Playing")
        self._set_status(hub, MPD, "Paused")
        assert receiver.state == MediaPlayerState.PLAYING
        assert receiver.app_name == "Spotify"

    async def test_remote_client_hides_paused_player(self):
        receiver, hub = await self._make(SPOTIFY, clients=[REMOTE_CLIENT])
        assert receiver.media_title == "Narcozik"

        self._set_status(hub, SPOTIFY, "Paused")
        assert receiver.state == MediaPlayerState.PLAYING
        assert receiver.app_name is None
        assert receiver.media_title is None

    async def test_corked_remote_client_does_not_hide_paused_player(self):
        receiver, hub = await self._make(SPOTIFY, clients=[{**REMOTE_CLIENT, "corked": True}])
        self._set_status(hub, SPOTIFY, "Paused")
        assert receiver.state == MediaPlayerState.PAUSED

    async def test_disconnected(self):
        receiver, hub = await self._make(SPOTIFY)
        set_connected(hub, False)
        assert receiver.state == MediaPlayerState.OFF
        assert receiver.media_title is None

    async def test_ignored_without_mpris_backend(self):
        receiver, _ = await self._make(SPOTIFY, backends=Backends(pulseaudio=True))
        assert receiver.state == MediaPlayerState.IDLE
        assert receiver.media_title is None

    async def test_volume_stays_the_instance_one(self):
        outputs = [{"name": "sink", "default": True, "volume": 0.42}]
        receiver, hub = await self._make(SPOTIFY, outputs=outputs)
        assert receiver.volume_level == pytest.approx(0.42)

        await receiver.async_set_volume_level(0.5)
        hub.client.set_master_volume.assert_awaited_once_with(0.5)
        hub.client.player_set_volume.assert_not_awaited()

    async def test_active_player_attr_true_while_playing(self):
        receiver, _ = await self._make(SPOTIFY)
        assert receiver.extra_state_attributes["active_player"] is True

    async def test_active_player_attr_false_without_player(self):
        receiver, _ = await self._make(MPD)
        assert receiver.extra_state_attributes["active_player"] is False

    async def test_active_player_attr_false_when_paused_under_remote_client(self):
        receiver, hub = await self._make(SPOTIFY, clients=[REMOTE_CLIENT])
        self._set_status(hub, SPOTIFY, "Paused")
        assert receiver.extra_state_attributes["active_player"] is False

    async def test_active_player_attr_true_when_paused_alone(self):
        receiver, hub = await self._make(SPOTIFY)
        self._set_status(hub, SPOTIFY, "Paused")
        assert receiver.extra_state_attributes["active_player"] is True

    async def test_playing_remote_clients_lists_uncorked_remote_only(self):
        other = {"name": "Tunnel for you@desk", "host": "desk", "corked": False}
        corked = {"name": "Tunnel for x@nas", "host": "nas", "corked": True}
        receiver, _ = await self._make(clients=[other, LOCAL_CLIENT, corked, REMOTE_CLIENT])
        assert receiver.extra_state_attributes["playing_remote_clients"] == [
            "Tunnel for me@laptop",
            "Tunnel for you@desk",
        ]

    async def test_playing_remote_clients_absent_without_pulseaudio(self):
        receiver, _ = await self._make(SPOTIFY, backends=Backends(mpris=True))
        attrs = receiver.extra_state_attributes
        assert "playing_remote_clients" not in attrs
        assert attrs["active_player"] is True
