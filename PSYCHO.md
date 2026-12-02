# Psycho

A browser port of Postal (1997, Running With Scissors), built from the official GPL-2.0 source release.

## Source

- Upstream: https://github.com/RWS-Studios/POSTAL-SourceCode (imported at commit `adb5a30`)
- License: GPL-2.0 (see `LICENSE`). Keep upstream copyright notices intact.
- "Postal" is a trademark of Running With Scissors; this port is named Psycho.

## Game data

This repo contains the engine only, with no maps, sprites, sounds or music. The game data comes from the freeware release (2019) and must not be committed here. The browser build will load it through a "load your game files" screen.

## Plan

1. Get the Linux/SDL2 build compiling natively (`makefile`).
2. Port to Emscripten/WebAssembly: fix the main loop, file I/O, audio and input.
3. Add data loading in the browser, then test against the original game data.
