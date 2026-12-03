////////////////////////////////////////////////////////////////////////////////
// Psycho: HD characters for the browser build.
//
// The engine draws the 3D characters (player, enemies, bystanders and what
// they carry) with its software renderer at the game's 480 lines. In the
// browser, CScene::Render3D() also renders each one again at WEBCHAR_K times
// the resolution into a separate HD layer, with the same meshes, lighting and
// fog. The normal low-resolution render is untouched, so gameplay, hit
// boxes and positions do not change.
//
// webchars.cpp keeps that layer in step with the frame:
//  - it records which screen pixels each character changed (and what was
//    under them) and which pixels its HD version covers,
//  - at present, a pixel keeps its HD character only if nothing else (a
//    building in front, blood, an explosion, the HUD) has drawn over it since,
//  - it hands the page the frame with the characters taken out and the HD
//    layer, and web/psycho-hd.js draws the HD characters over the (possibly
//    AI-upscaled) level at screen resolution.
////////////////////////////////////////////////////////////////////////////////
#ifndef WEBCHARS_H
#define WEBCHARS_H

#ifdef __EMSCRIPTEN__
#include "RSPiX.h"

// Resolution multiplier for the HD character layer.
#define WEBCHAR_K	3

// True if 3D sprites drawn into pimDst should also get an HD render.
bool WebCharsActive(const RImage* pimDst);

// Before / after a sprite's normal render: snapshot then diff the screen
// rectangle it can touch (already clipped by the caller is not required).
void WebCharsBeforeRender(const RImage* pimDst, int16_t sX, int16_t sY, int16_t sW, int16_t sH, const RRect* prcClip);
void WebCharsAfterRender(void);

// Copy the non-zero pixels of an HD render into the HD layer.
// (sSrcX, sSrcY, sW, sH) is the area of pimSrc to copy; (lDstX, lDstY) is
// where its top left lands in HD screen coordinates; prcClip is the
// low-resolution clip rectangle.
void WebCharsPutHD(const RImage* pimSrc, int16_t sSrcX, int16_t sSrcY, int16_t sW, int16_t sH,
	int32_t lDstX, int32_t lDstY, const RRect* prcClip);

// Called by rspPresentFrame() (Bdisp.cpp) before the page composes the
// frame. Returns the frame to show (the screen buffer, or a copy of it with
// valid HD character pixels replaced by what was under them) and passes the
// HD layer to the page.
const uint8_t* WebCharsFrame(const uint8_t* pFrame, int W, int H);
#endif

#endif
