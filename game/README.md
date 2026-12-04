# Psycho: native 3D edition

A rewrite of Psycho as a browser-native 3D game: plain ES modules and
three.js, no build step, no WebAssembly. It is served at `/next/` next to the
classic (compiled C++) game until it matches it.

## Run it locally

    python3 tools/forge/webgame.py --out game/data     # export content (about 1 s)

Then serve a folder that has `three.module.min.js` (from `web/`) at its root and
this folder as `next/`, and open `/next/`. The Dockerfile does the same.

URL flags for testing: `?god=1` (no damage), `?autostart=1`, `?fixed=1`
(fixed 1/30 s steps). `window.__psycho` exposes the running state.

## Where the content comes from

`tools/forge/webgame.py` exports the same sources the classic data build uses,
so map, character and prop changes reach both games:

| Source | Export |
| --- | --- |
| `maps.py` plans | `game.json` maps, `maps/<name>.ground.png` (ground only; 3D shapes are built in the browser) |
| `humans.py` | skeleton, family looks and colour schemes, animation clips as poses |
| `props.py` | weapons, pickups, barrel |
| `palette.py` | master palette |

## Code

| File | What it does |
| --- | --- |
| `src/consts.js` | units: plan pixels to world (north-south and heights x sqrt 2) |
| `src/world.js` | ground, buildings, trees, hedges, fences, cars, lamps; collision and ray casts |
| `src/rig.js` | box people posed from the clips, weapon props |
| `src/game.js` | player, hostiles (AI), weapons, grenades, pickups, barrels, win/lose |
| `src/fx.js` | particles, blood and scorch decals, tracers, flashes, explosions |
| `src/audio.js` | synthesised sound effects (Web Audio) |
| `src/main.js` | boot, render loop, camera, input (mouse, keys, twin-stick touch), HUD |

## Roadmap

1. **Done:** Maple Court playable end to end (move, aim, three weapons,
   12 hostiles with cover-seeking AI, pickups, barrels, win/lose, touch).
2. **Content parity:** the rest of the classic weapons (rockets, flamethrower,
   napalm, mines), civilians and the special enemies, more maps as `maps.py`
   gains them, level select.
3. **Feel:** first-person and chase cameras, real audio and music, better
   death and fire effects, saves between levels.
4. **Online co-op** on the new engine (reuse `server/relay.mjs`).
5. **Switch over:** make the native edition the main game at `/`, keep the
   classic one at a side address, then retire the WebAssembly build.
