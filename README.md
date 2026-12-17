# Steezridez

Steezridez is a free motorcycle wheelie game for the browser. Balance the gas, hold long wheelies, unlock bikes and parts, and race friends in multiplayer. No install and no frameworks: the game is a static HTML/JS/CSS site with procedural graphics and Web Audio sound.

## Play

- Live: <https://rian2acc.github.io/steezridez-game/>
- Local: `python3 -m http.server 3000 --directory game`, then open <http://localhost:3000>.

## Controls

| Key | Action |
| --- | --- |
| `D` / `→` | Gas |
| `A` / `←` | Brake (rear brake in a wheelie) |
| `Space` | Pop the front wheel |
| `W` / `S` / `F` / `C` / `V` / `G` / `Z` | Seat stand, knee knock, side saddle, crisscross, foot over bar, bike surf, dih drag |
| `E` / `Q` | Throttle hand off, brake hand off |
| `R` | No-hander while riding; Ride again after a crash or finish (short lock right after a crash) |
| `X` | Knee switch / foot swap / side switch |
| `T` | Traction control |
| `=` / `-` or `1`–`3` | Ride mode up or down |
| `P` / `Esc` | Pause |
| `M` | Mute |

The full trick list is in the in-game **How to ride** screen.

## Features

- Free ride, Jump Trails (Dirt and Snow), Cop Chase and Multiplayer.
- Garage with bikes, mods, paint, rider gear and saved builds.
- Daily challenge, records, ghosts and combo discovery.
- Save data lives in `localStorage` under `steezycentral_v6`.

## Multiplayer

Multiplayer uses PeerJS (WebRTC) over the static build. A host creates a lobby with a 6-character code; up to 4 players join and play Stunt or Race. The host is authoritative and rejects invalid or implausible guest messages (wrong types or sizes, scores or distance growing too fast, backward jumps, finish times that do not fit the distance).

STUN servers are included and work on most home networks. On strict networks a TURN relay is needed. Do not commit TURN credentials to the repository. Either set `window.STEEZY_TURN = { urls, username, credential }` before a peer is created (for example from a separate local config script), or replace the `TURN_PLACEHOLDER` values in `game/assets/mp.js` locally. Without credentials the placeholder is ignored.

## Promo codes

Promo codes are checked in the browser. Codes are stored as salted SHA-256 hashes in `game/assets/game.12111bdb.js`. Five failed attempts lock the form for 60 seconds. Because there is no backend, this makes guessing harder but does not stop an offline attack; a server-side check would be needed for strong protection. Codes already redeemed in older saves stay redeemed.

## Save data

Settings → **Save data** can export the save to a file or text and import it again on this or another device. Export includes the guard state; import validates the data, restores it and reloads the page.

If the guard rejects a save, it writes a backup of the original save under `steezycentral_v6_backup` before anything is rolled back or replaced.

## Christmas Village

Christmas Village is seasonal. It is visible from December 1 to January 6 (local time) and is hidden automatically outside that window, including in the title banner, map list and multiplayer map picker. A save that had Christmas Village selected falls back to Container Docks out of season.

## Project layout

- `game/` – working game files (`index.html`, `assets/…`)
- `original/` – reference copy, read-only
- `FEATURES.md` – code and feature analysis

## License

MIT. See [LICENSE](LICENSE).
