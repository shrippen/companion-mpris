# MPRIS media players

Controls media players on Linux (e.g. Spotify, VLC, Firefox, Chrome) from Companion and shows
what they play. It talks to them over MPRIS on D-Bus; `playerctl` is not needed.

## Requirements

- Linux with a D-Bus session bus.
- A running player that supports MPRIS.
- Companion running as the same user as the players.

## Setup

Add the connection. There are no settings.

## Player selection

Every action and feedback has a **Player** dropdown.

- **Auto** (default): the player that started playing last. When it pauses, Auto moves to
  another one that still plays, or stays if there is none. If none has played yet: the first one
  found.
- A named player: only that player. While it is not running, the button does nothing and its
  status is Stopped. It is found again after a restart. Several windows of one browser are
  one entry; the button uses the one that is playing or played last. Buttons made with
  version 1.0.0 for a browser: choose the player once more, so that it cannot be mistaken for
  another program built on the same browser.

## Actions

- **Play/Pause**
- **Play**
- **Pause**
- **Stop**
- **Next track**
- **Previous track**
- **Seek**: forward or, with a negative number, back by this many seconds
- **Set volume**: to a percentage
- **Change volume**: louder or, with a negative number, quieter; suits a dial
- **Shuffle**: toggle, on or off
- **Repeat**: next mode (off, playlist, track) or one of them

A player may ignore commands it does not support. For volume, shuffle and repeat the log then
says that the player has no such control; browsers often lack them. Chrome takes a volume but
does not change it, and seeks only where the web page supports it.

## Feedback

**Playback status**: changes the button style while the selected player is Playing, Paused or
Stopped. With no player found, the status is Stopped. Default style: black text on green.

**Shuffle**: while the player shuffles.

**Repeat**: while the player repeats the playlist, the track or nothing.

**Cover**: shows the cover of the current track on the button (PNG, JPEG or WebP). It works for
players that give a web address, e.g. Spotify. Browsers and VLC give a file on the disk, which
the module may not read; the button then stays as it is.

## Variables

Variables follow the Auto player. `mpris` is the label of the connection; use yours.

| Variable | Content |
|---|---|
| `$(mpris:player_name)` | Player name |
| `$(mpris:playback_status)` | Playing, Paused or Stopped |
| `$(mpris:track_title)` | Track title |
| `$(mpris:track_artist)` | Track artists, comma-separated |
| `$(mpris:track_album)` | Album |
| `$(mpris:track_position)`, `$(mpris:track_length)`, `$(mpris:track_remaining)` | Position, length and time remaining, e.g. 1:05 |
| `$(mpris:track_position_s)`, `$(mpris:track_length_s)`, `$(mpris:track_remaining_s)` | The same in seconds, for expressions |
| `$(mpris:track_progress)` | Progress in percent |
| `$(mpris:volume)` | Volume in percent; empty if the player has none |
| `$(mpris:shuffle)` | On or Off; empty if the player has none |
| `$(mpris:loop)` | None, Playlist or Track; empty if the player has none |

The time variables are empty where the player does not tell; a live stream has no length.

Changes show at once; players that do not announce them are checked every 10 seconds. While one
player hangs, changes of the others take up to 4 seconds.

## Presets

Category **MPRIS Transport Controls**: Play/Pause (green while playing), Previous track,
Next track, Stop, Play, Pause.

Category **MPRIS Track**: cover (press: Play/Pause) and title with the time remaining (press: Play/Pause).

Category **MPRIS Volume**: quieter, louder, and a dial (turn: volume, press: Play/Pause).

Category **MPRIS Seek, Shuffle, Repeat**: 10 seconds back and forward, Shuffle (green while on),
Repeat (green while it repeats).

All use Auto.

## Troubleshooting

**No players found** (the dropdown only offers Auto; a button press logs `No MPRIS player found`, or
`… was not found` for a named player)

- Start the player and some media; some players, such as browsers, appear only then.
- Check that the player supports MPRIS.
- Check that Companion runs as the same user, in the same session, as the player. A Companion
  system service under another user does not see your players.

**Connection failure**

- The module cannot reach the D-Bus session bus; the Companion log names the error.
- It uses `DBUS_SESSION_BUS_ADDRESS`, otherwise `$XDG_RUNTIME_DIR/bus`
  (`/run/user/<uid>/bus`). Check that the bus of your user exists there.
- The module tries again every 5 seconds; there is nothing to restart.
