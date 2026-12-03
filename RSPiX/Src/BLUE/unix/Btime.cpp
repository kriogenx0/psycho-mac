////////////////////////////////////////////////////////////////////////////////
//
// Copyright 2016 RWS Inc, All Rights Reserved
//
// This program is free software; you can redistribute it and/or modify
// it under the terms of version 2 of the GNU General Public License as published by
// the Free Software Foundation
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License along
// with this program; if not, write to the Free Software Foundation, Inc.,
// 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA
//
///////////////////////////////////////////////////////////////////////////////
//
//	btime.cpp
// 
// History:
//		06/03/04 RCG	Started.
//
//////////////////////////////////////////////////////////////////////////////
//
// Does all SDL specific time stuff.
//
//////////////////////////////////////////////////////////////////////////////

#include "Blue.h"
#include "SDL.h"
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#include <string.h>

// Psycho: game time is SDL's tick count plus an offset. Restoring a saved
// snapshot (web/psycho-extras.js) restarts SDL's clock and sets the offset so
// the game's clock carries on from the moment it was saved.
static Sint64 s_webTimeOffset = 0;
static inline Uint32 WebTicks(void) { return (Uint32)((Sint64)SDL_GetTicks64() + s_webTimeOffset); }
#define SDL_GetTicks WebTicks

// Psycho: the engine has a few busy-wait loops (fades, waiting for a sample to
// finish) that poll rspGetMilliseconds() without presenting a frame. In the
// browser those would freeze the tab, so yield if we haven't for a while.
static Uint32 s_lastWebYield = 0;
static bool s_webFramesStarted = false;
extern void rspWebNoteYield(void) { s_lastWebYield = SDL_GetTicks(); s_webFramesStarted = true; }
static void rspWebYieldIfStale(void)
	{
	// Not before the first frame: start-up (window, audio) must allocate the
	// same way every time, because save snapshots rely on the SDL window
	// sitting at the same address, and each yield allocates memory.
	if (!s_webFramesStarted)
		return;
	const Uint32 now = SDL_GetTicks();
	if (now - s_lastWebYield >= 30)
		{
		emscripten_sleep(0);
		s_lastWebYield = SDL_GetTicks();
		}
	}
#endif

static Uint32 MicrosecondsBase = 0;

#ifdef __EMSCRIPTEN__
extern "C" void SDL_TicksInit(void);
extern "C" void SDL_TicksQuit(void);
extern void rspWebReopenAudio(void);
extern void rspWebResetDisplayState(void);
extern void rspWebTextReset(void);

// Current game time in ms, for the page's snapshot code. Never yields.
extern "C" EMSCRIPTEN_KEEPALIVE double psycho_game_ms(void)
	{
	return (double)WebTicks();
	}

// Called by the page right after it restored a snapshot of memory, while the
// game is paused between frames. Brings the parts of the runtime that live
// outside wasm memory back in line with the restored state.
extern "C" EMSCRIPTEN_KEEPALIVE void psycho_after_restore(double dGameMs)
	{
	// SDL's clock base came from the saving session; restart it.
	SDL_TicksQuit();
	SDL_TicksInit();
	s_webTimeOffset = (Sint64)dGameMs - (Sint64)SDL_GetTicks64();
	s_lastWebYield = WebTicks();

	// The browser's audio node still points at this session's device.
	rspWebReopenAudio();

	// Re-apply this page's canvas size and scaling on the next frame.
	rspWebResetDisplayState();

	// HD text glyphs are cached by the page per session.
	rspWebTextReset();

	// Keys held when the snapshot was taken were released in another session.
	SDL_ResetKeyboard();
	SDL_FlushEvents(SDL_FIRSTEVENT, SDL_LASTEVENT);
	memset(rspGetKeyStatusArray(), 0, 128);
	rspClearKeyEvents();
	rspClearMouseEvents();
	}
#endif

//////////////////////////////////////////////////////////////////////////////
// Functions.
//////////////////////////////////////////////////////////////////////////////

//////////////////////////////////////////////////////////////////////////////
//
// Initializes the time module.
//
//////////////////////////////////////////////////////////////////////////////
extern void Time_Init(void)
	{
    MicrosecondsBase = SDL_GetTicks();
	}


//////////////////////////////////////////////////////////////////////////////
//
// Get the current Windows' time.
// Returns the time in a long.
//
//////////////////////////////////////////////////////////////////////////////
extern int32_t rspGetMilliseconds(void)
	{
#ifdef __EMSCRIPTEN__
        rspWebYieldIfStale();
#endif
        return (int32_t) (SDL_GetTicks());
	}

//////////////////////////////////////////////////////////////////////////////
//
// Get time since last rspGetMicroseconds(TRUE) call in microseconds.  May 
// not always be accurate to the nearest microsecond.  It is always on the
// Mac but possibly not in Windows; however, every machine tested produced
// good to excellent resolution.
// Returns the time in a long.
//
//////////////////////////////////////////////////////////////////////////////
extern int32_t rspGetMicroseconds(	// Returns microseconds between now and
											// last
	int16_t sReset /*= FALSE*/)		// Set to TRUE to reset timer.  If you never
											// reset the timer, it will wrap within
											// just over 35 minutes.
	{
    Uint32 microsecs = SDL_GetTicks();
    int32_t lTime = (int32_t) (microsecs - MicrosecondsBase);

		// If reset requested . . .
	if (sReset != FALSE)
		MicrosecondsBase = microsecs;

	return lTime * 1000;
	}

//////////////////////////////////////////////////////////////////////////////
//
// Get time since App started in microseconds.  This is safe for global use
// because it cannot be reset by anyone.  It requires 64-bit mathm however!
//
// May not always be accurate to the nearest microsecond.  It is always on the
// Mac but possibly not in Windows; however, every machine tested produced
// good to excellent resolution.
//
// Returns the time in an __int64.
//
//////////////////////////////////////////////////////////////////////////////
extern S64 rspGetAppMicroseconds()
	{
        return ((S64) SDL_GetTicks()) * 1000;
	}

//////////////////////////////////////////////////////////////////////////////
// EOF
//////////////////////////////////////////////////////////////////////////////
