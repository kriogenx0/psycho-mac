# Psycho

A browser port of Postal (1997, Running With Scissors), built from the official GPL-2.0 source release.

## Source

- Upstream: https://github.com/RWS-Studios/POSTAL-SourceCode (imported at commit `adb5a30`)
- License: GPL-2.0 (see `LICENSE`). Keep upstream copyright notices intact.
- "Postal" is a trademark of Running With Scissors; this port is named Psycho.

## Game data

This repo contains no data from the original game, and that data must not be committed here.

Psycho has its own original data, generated from code in `tools/forge/` (see
its README): fonts, title screens, a neighborhood map (Maple Court), 3D
characters and weapons, effects and enemy AI. `make forge && python3
tools/forge/build.py --out data` builds it. Menus, sounds and music are still
to come, so for now start the level directly with `-level
res/levels/single/maple.rlm`.

The browser build can still load other game files through its "load your
game files" screen.

## Building

Native (Linux, needs `libsdl2-dev`):

    make            # -> bin/postal1-x86_64

Browser (needs the Emscripten SDK on PATH):

    make EMSCRIPTEN=1    # -> bin-web/psycho.html, .js, .wasm

Serve `bin-web/` over HTTP and open `psycho.html`. The `Dockerfile` does the
same build and serves it with nginx; that is how psycho.kriogenx.com is deployed
(Coolify on the DigitalOcean droplet).

## How the browser port works

- Built with `-sASYNCIFY`. `rspPresentFrame()` (Bdisp.cpp) calls
  `emscripten_sleep()` once per frame to hand control back to the browser, and
  `rspGetMilliseconds()` (Btime.cpp) yields if the engine has gone 30 ms
  without one, which covers the busy-wait loops in fades and sound waits.
- The window is a fixed 640x480 canvas, scaled by the page. Fullscreen is a
  button on the page.
- `web/shell.html` is the page. It mounts IDBFS at `/game` (game data) and
  `/home/web_user` (settings and saved games), asks for the game folder once,
  copies it into browser storage, then runs `main()` from `/game`.
- `postal_plus.ini` is embedded at `/defaults/` and copied into `/game` if the
  player's folder has none.

## Status

1. Native Linux/SDL2 build: compiles and links.
2. Emscripten build: compiles, links and starts. Not yet played against real
   game data, so expect fixes in audio, input and timing.
3. Data loading page: done (folder picker + IndexedDB persistence).
