////////////////////////////////////////////////////////////////////////////////
// WebCoop.h: online co-op in the browser (see WebCoop.cpp).
////////////////////////////////////////////////////////////////////////////////
#ifndef WEBCOOP_H
#define WEBCOOP_H

#ifdef __EMSCRIPTEN__
#include "netclient.h"
#include "netserver.h"

// 1 if the page asked to host a co-op game, 2 to join one, 0 for neither.
extern int16_t WebCoop_Request(void);

// Lobby: connects (and hosts, with pserver) and waits for the host to start.
// Returns 0 with pmsgOut set to the START_GAME message, non-zero otherwise.
extern int16_t WebCoop_Lobby(CNetClient* pclient, CNetServer* pserver, NetMsg* pmsgOut);

// Records the random state at the start of each frame (sync check).
extern void WebCoop_FrameCheck(uint32_t seq, int32_t rand);

// Tells the page a co-op game has ended.
extern void WebCoop_GameOver(void);
#endif

#endif // WEBCOOP_H
