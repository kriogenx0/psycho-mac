# Psycho: native 3D edition

A rewrite of Psycho as a browser-native 3D game: plain ES modules and
three.js, no build step, no WebAssembly. It is served at `/next/` next to the
classic (compiled C++) game until it matches it.

## Faithful to the classic game

The rules are ported from the C++, not reinvented:

- **Enemies** run the classic logic tables (`realms.LOGIC`) every 500 to 1000 ms
  and the `CDoofus` states: Guard, Engage (PositionSet/PositionMove), Hunt
  over the level's bouy network, Retreat, Panic, Walk, Helping, Shot, Die,
  Writhing, BlownUp. Constants (speeds, fight distances, timeouts, hit points)
  come from `doofus.cpp` and the personatorium.
- **The player** has 500 hit points, the classic speeds, the machine gun that
  never runs dry, the shotgun, grenades with the classic arc and fuse, the
  bullet damage chart, and executions (X) of writhing victims.
- **The level** is the classic realm: the same people, pickups and barrels in
  the same places, the same bouy network, and the same terrain attribute map
  for movement and line of fire. It is drawn from the same detailed 3D scene
  the classic level art is rendered from, under the same 45 degree
  orthographic view.
- **The goal** is the realm's: kill 80% of the hostiles, then press Enter.

## Run it locally

    python3 tools/forge/build.py --out /tmp/psycho-data                 # classic data build (makes the realms)
    python3 tools/forge/webgame.py --out game/data --tmp /tmp/.forge-tmp   # export content (about 10 s)

Then serve a folder that has `three.module.min.js` (from `web/`) at its root and
this folder as `next/`, and open `/next/`. The Dockerfile does the same.

URL flags for testing: `?god=1` (no damage), `?autostart=1`, `?fixed=1`
(fixed 1/30 s steps). `window.__psycho` exposes the running state.

## Where the content comes from

`tools/forge/webgame.py` exports the same sources the classic data build uses,
so map, character and prop changes reach both games:

| Source | Export |
| --- | --- |
| `maps.py` plans | `game.json` maps, `maps/<name>.ground.jpg` (HD ground), `maps/<name>.scene.bin` (the 3D level scene from `scene.py`) |
| realm specs and terrain (`--tmp`) | people, pickups, barrels, bouys and links, goal; `maps/<name>.terrain.png` (height and not-walkable flags) |
| `Personatorium.cpp`, `realms.py` | enemy types (hit points, weapons, timeouts) and logic tables |
| `humans.py`, `body.py` | skeleton, skinned bodies and colour schemes, animation clips as poses |
| `props.py` | weapons, pickups, barrel |
| `palette.py` | master palette |

## Code

| File | What it does |
| --- | --- |
| `src/consts.js` | units: plan pixels to world (north-south and heights x sqrt 2) |
| `src/world.js` | the level scene and ground; terrain queries (height, walkable, clear path) |
| `src/rig.js` | skinned people posed from the clips, weapon props |
| `src/logic.js` | logic tables and the bouy navigation network |
| `src/game.js` | `CDoofus`/`CPerson` states, `CDude`, bullets, grenades, explosions, pickups, goal |
| `src/fx.js` | particles, blood and scorch decals, tracers, flashes, explosions |
| `src/audio.js` | synthesised sound effects (Web Audio) |
| `src/main.js` | boot, render loop, camera, input (mouse, keys, twin-stick touch), HUD |

## Roadmap

1. **Done:** Maple Court ported from the classic rules and level data.
2. **Content parity:** the rest of the classic weapons (rockets, flamethrower,
   napalm, mines), civilians and the special enemies, more maps as `maps.py`
   gains them, level select.
3. **Feel:** first-person and chase cameras, real audio and music, better
   death and fire effects, saves between levels.
4. **Online co-op** on the new engine (reuse `server/relay.mjs`).
5. **Switch over:** make the native edition the main game at `/`, keep the
   classic one at a side address, then retire the WebAssembly build.
