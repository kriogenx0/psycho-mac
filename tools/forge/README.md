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

Run the game from the data folder (`cd data && ../bin/psycho-x86_64`), or
start a level straight from boot with `-level res/levels/single/maple.rlm`.

## How it is put together

| Step | Module | Output |
| --- | --- | --- |
| ini | `ini.py` | `POSTAL.INI`, empty `res/res.sak` |
| fonts | `fonts.py` | `res/fonts/*.fnt` from the vendored DejaVu font (`fontsrc/`) |
| titles | `titles.py` | title cards and loading-screen backgrounds |
| menus | `menus.py`, `gui.cpp` | menu backgrounds, bullet, sliders, check boxes and text fields (`menu/*.gui`) |
| hoods | `hoods.py`, `scene.py`, `raster.py`, `maps.py`, `palette.py` | 2D background, layer sprites, `.mp1` terrain and `.mp2` layer maps, light tables, transparency tables, HD art in `hd/` |
| models | `models.py`, `humans.py`, `body.py`, `props.py`, `rig.py` | smooth skinned 3D characters (all person types and skins), weapons, pickups, projectiles |
| sprites | `sprites.py` | explosions, fire, smoke, blood, shadows, editor icons |
| realms | `realms.py` | `.rlm` levels, `postal_plus_realms.ini`, `res/logics/*.lgk` |

- `palette.py` defines the 256 colour master palette: 16 ramps of 16 shades.
  Index 0 is reserved (transparent) and never used by art.
- Python draws everything and writes simple intermediate files. The
  `psycho-forge` tool (`tools/forge/*.cpp`, linked against the engine) turns
  those into engine formats with the engine's own classes, so the files
  always match what the loader expects.
- Level art: `scene.py` builds each plan as 3D geometry (walls with siding
  or brick, windows, doors, hip roofs, shop fronts, trees, hedges, fences,
  cars, lamp posts, street furniture), rasterises it with `raster.py` in the
  engine's 45 degree view at 2x and lights it per pixel: sun with shadow-map
  shadows, sky light, contact shadows and procedural materials. The ground
  (grass, asphalt, walks, curbs, markings) is painted procedurally. The 2x
  render is the HD art (`hd/`, served as `data/hd/`); halved and reduced to
  the palette it is the background and occluder layer the engine uses.
  Small props in `maps.py` (`props`) also become solid ground.
- People: `body.py` lofts each body part from rings and skins every vertex
  to one or two bones (so joints bend smoothly), with lighting baked into
  each triangle's colour. `humans.py` holds the shapes, looks and clips.
- Levels: `maps.py` describes each neighborhood (roads, buildings, trees,
  cars, player and enemy spots). `realms.py` lays a navigation network of
  bouys over walkable ground, moves placements onto walkable spots and writes
  the level through `psycho-forge realm`.

## Testing aid

`PSYCHO_SCREENSHOT=<dir>` makes the engine write every Nth frame
(`PSYCHO_SCREENSHOT_EVERY`, default 60) as a `.ppm`, which works with
`SDL_VIDEODRIVER=dummy` for headless checks. `PSYCHO_INPUT="1700:Return,1750:Down"`
presses keys at given frame numbers, which is enough to drive the menus.

## Not generated yet

Sounds and music (the game runs silently), the level editor's GUI files,
and the ostrich, band and other special enemies. The bonus and extra level
menus are empty until there are more levels.
