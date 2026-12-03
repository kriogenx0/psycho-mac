# Forge: Psycho's original game data

Psycho ships no data from the original game. Everything the engine loads is
generated here from code: fonts, title screens, neighborhood art, collision
and layer maps, 3D characters and weapons, effect sprites, levels and enemy
logic tables.

## Build

Needs `libsdl2-dev`, Python 3, NumPy and Pillow.

    make forge                                   # bin/psycho-forge (engine-linked converter)
    python3 tools/forge/build.py --out data      # all steps, about 10 s
    python3 tools/forge/build.py --out data hoods realms   # selected steps

`data/` is a complete game folder of loose files. `POSTAL.INI` in it sets
`NoSakDir = .`, so the engine reads loose files instead of `.sak` archives.

Play a level straight from boot (skips the menus, which are not generated yet):

    cd data && ../bin/postal1-x86_64 -level res/levels/single/maple.rlm

## How it is put together

| Step | Module | Output |
| --- | --- | --- |
| ini | `ini.py` | `POSTAL.INI`, empty `res/res.sak` |
| fonts | `fonts.py` | `res/fonts/*.fnt` from the vendored DejaVu font (`fontsrc/`) |
| titles | `titles.py` | title cards and loading-screen backgrounds |
| hoods | `hoods.py`, `maps.py`, `palette.py` | 2D background, layer sprites, `.mp1` terrain and `.mp2` layer maps, light tables, transparency tables |
| models | `models.py`, `humans.py`, `props.py`, `rig.py` | low-poly 3D characters (all person types and skins), weapons, pickups, projectiles |
| sprites | `sprites.py` | explosions, fire, smoke, blood, shadows, editor icons |
| realms | `realms.py` | `.rlm` levels, `postal_plus_realms.ini`, `res/logics/*.lgk` |

- `palette.py` defines the 256 colour master palette: 16 ramps of 16 shades.
  Index 0 is reserved (transparent) and never used by art.
- Python draws everything and writes simple intermediate files. The
  `psycho-forge` tool (`tools/forge/*.cpp`, linked against the engine) turns
  those into engine formats with the engine's own classes, so the files
  always match what the loader expects.
- Levels: `maps.py` describes each neighborhood (roads, buildings, trees,
  cars, player and enemy spots). `realms.py` lays a navigation network of
  bouys over walkable ground, moves placements onto walkable spots and writes
  the level through `psycho-forge realm`.

## Testing aid

`PSYCHO_SCREENSHOT=<dir>` makes the engine write every Nth frame
(`PSYCHO_SCREENSHOT_EVERY`, default 60) as a `.ppm`, which works with
`SDL_VIDEODRIVER=dummy` for headless checks.

## Not generated yet

Menus, sounds and music (the game runs silently), the level editor's GUI
files, and the ostrich, band and other special enemies.
