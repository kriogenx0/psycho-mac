////////////////////////////////////////////////////////////////////////////////
//
// WebCoop.cpp
//
// Psycho: online co-op in the browser.
//
// The page (web/psycho-coop.js) joins a room on the relay server, which makes
// this browser a host on a small virtual network (ProtoWeb.cpp). It then asks
// the engine, while the main menu is up, to host (room creator) or join the
// game. WebCoop_Lobby() stands in for the original network dialogs
// (DoNetGameDialog() in NetDlg.cpp, whose screens Psycho doesn't have): it
// runs the same client/server handshake while the page shows the lobby, and
// starts the game when the host presses Start.
//
////////////////////////////////////////////////////////////////////////////////
#ifdef __EMSCRIPTEN__

#include "RSPiX.h"
#include "CompileOptions.h"
#include "GameSettings.h"
#include "game.h"
#include "update.h"
#include "netclient.h"
#include "netserver.h"
#include "WebCoop.h"

#include <emscripten.h>
#include <string>
#include <stdio.h>

// ---- JS bridge (web/psycho-coop.js) -------------------------------------------

// 1 when the page wants this browser to host a co-op game, 2 to join one.
EM_JS(int, psycho_coop_take_request, (void), {
	var c = Module.psychoCoop;
	if (!c || !c.request) return 0;
	var r = c.request; c.request = 0;
	return r === 'host' ? 1 : 2;
});

// 1 = start (host), 2 = leave.
EM_JS(int, psycho_coop_take_command, (void), {
	var c = Module.psychoCoop;
	if (!c || !c.command) return 0;
	var r = c.command; c.command = 0;
	return r === 'start' ? 1 : r === 'leave' ? 2 : 0;
});

EM_JS(void, psycho_coop_status, (const char* json), {
	var c = Module.psychoCoop;
	if (c && c.onStatus) c.onStatus(JSON.parse(UTF8ToString(json)));
});

// Player name, game speed (ms per frame) and allowed lag (frames).
EM_JS(void, psycho_coop_settings, (char* name, int max, int* frameMs, int* lag), {
	var c = Module.psychoCoop || {};
	stringToUTF8((c.name || 'Player').slice(0, 15), name, max);
	HEAP32[frameMs >> 2] = c.frameMs || 50;
	HEAP32[lag >> 2] = c.lag || 4;
});

EM_JS(int, psycho_coop_my_slot, (void), {
	var n = Module.psychoNet;
	return (n && n.slot) ? n.slot : 0;
});

EM_JS(int, psycho_coop_host_slot, (void), {
	var n = Module.psychoNet;
	return (n && n.hostSlot) ? n.hostSlot : 1;
});

// ---- Lobby ------------------------------------------------------------------

namespace
	{
	int16_t NoBlock(void)
		{
		return 0;
		}

	void JsonString(std::string& out, const char* s)
		{
		out += '"';
		for (; *s; s++)
			{
			unsigned char c = (unsigned char)*s;
			if (c == '"' || c == '\\')
				{ out += '\\'; out += (char)c; }
			else if (c < 0x20)
				out += ' ';
			else
				out += (char)c;
			}
		out += '"';
		}

	void Status(const char* state, const char* msg, CNetClient* pclient, bool bHost)
		{
		std::string j = "{\"state\":";
		JsonString(j, state);
		j += ",\"msg\":";
		JsonString(j, msg ? msg : "");
		j += ",\"host\":";
		j += bHost ? "true" : "false";
		j += ",\"players\":[";
		bool bFirst = true;
		if (pclient && pclient->GetID() != Net::InvalidID)
			{
			for (Net::ID id = 0; id < Net::MaxNumIDs; id++)
				{
				if (!pclient->DoesPlayerNeedDude(id))
					continue;
				if (!bFirst)
					j += ',';
				bFirst = false;
				JsonString(j, pclient->GetPlayerName(id));
				}
			}
		j += "]}";
		psycho_coop_status(j.c_str());
		}
	}

EM_JS(void, psycho_coop_frame, (uint32_t seq, int32_t rand), {
	var c = Module.psychoCoop;
	if (c && c.onFrame) c.onFrame(seq, rand);
});

extern void WebCoop_FrameCheck(uint32_t seq, int32_t rand)
	{
	psycho_coop_frame(seq, rand);
	}

extern void WebCoop_GameOver(void)
	{
	Status("ended", "", NULL, false);
	}

extern int16_t WebCoop_Request(void)
	{
	return psycho_coop_take_request();
	}

extern int16_t WebCoop_Lobby(CNetClient* pclient, CNetServer* pserver, NetMsg* pmsgOut)
	{
	const bool bHost = pserver != NULL;
	pmsgOut->msg.nothing.ucType = NetMsg::NOTHING;

	char szName[Net::MaxPlayerNameSize];
	int frameMs = 50, lag = 4;
	psycho_coop_settings(szName, sizeof(szName), &frameMs, &lag);
	strncpy(g_GameSettings.m_szPlayerName, szName, sizeof(g_GameSettings.m_szPlayerName) - 1);
	int slot = psycho_coop_my_slot();
	uint8_t ucColor = (uint8_t)((slot > 0 ? slot - 1 : 0) % 8);

	Status("connecting", bHost ? "Opening the game…" : "Connecting to the host…", NULL, bHost);

	if (bHost && pserver->Startup(g_GameSettings.m_usServerPort, g_GameSettings.m_szHostName, &NoBlock) != 0)
		{
		Status("error", "Couldn't open the game.", NULL, bHost);
		return -1;
		}

	char szHost[32];
	sprintf(szHost, "10.77.0.%d", bHost ? slot : psycho_coop_host_slot());
	RSocket::Address addressHost;
	if (RSocket::GetAddress(szHost, g_GameSettings.m_usServerPort, &addressHost) != 0)
		{
		Status("error", "Couldn't find the host.", NULL, bHost);
		if (bHost)
			pserver->Shutdown();
		return -1;
		}

	pclient->Startup(&NoBlock);
	pclient->StartJoinProcess(&addressHost, szName, ucColor, 0, g_GameSettings.m_sNetBandwidth);

	bool bStart = false, bAbort = false;
	bool bEndServer = false, bEndClient = false;
	bool bServerDone = !bHost, bClientDone = false;
	bool bJoined = false;
	const char* pszEnd = NULL;
	int32_t lLastStatus = 0;
	int32_t lAbortTime = 0;
	NetMsg msg;

	while (!(bServerDone && bClientDone))
		{
		emscripten_sleep(10);
		UpdateSystem();
		int cmd = psycho_coop_take_command();
		if (rspGetQuitStatus())
			cmd = 2;
		switch (cmd)
			{
			case 1:
				if (bHost && bJoined && !bStart && !bAbort)
					{
					pserver->StartGame(
						pclient->GetID(),
						0,								// RealmCoopNet1
						"",
						g_GameSettings.m_sDifficulty,
						1,								// Rejuvenate: respawn after dying
						-1,							// No time limit
						-1,							// No kill limit
						1,								// Cooperative levels
						1,								// Cooperative mode
						frameMs,
						lag);
					bEndServer = true;
					Status("starting", "Starting…", pclient, bHost);
					}
				break;
			case 2:
				if (!bAbort && !bStart)
					{
					bAbort = true;
					lAbortTime = rspGetMilliseconds();
					if (bHost)
						pserver->AbortGame(NetMsg::UserAbortedGame);
					else
						pclient->Drop();
					bEndServer = true;
					bEndClient = true;
					}
				break;
			}

		// Give up waiting for the goodbyes to go out.
		if (bAbort && rspGetMilliseconds() - lAbortTime > 1500)
			break;

		if (bHost && !bServerDone)
			{
			pserver->Update();
			if (bEndServer)
				{
				if (!pserver->IsMoreToSend())
					bServerDone = true;
				}
			else
				{
				pserver->GetMsg(&msg);
				if (msg.msg.nothing.ucType == NetMsg::ERR && (msg.ucSenderID == Net::InvalidID || msg.ucSenderID == pclient->GetID()))
					{
					pszEnd = "The game closed because of a network error.";
					bEndServer = bEndClient = true;
					}
				}
			}

		if (!bClientDone)
			{
			pclient->Update();
			if (bEndClient)
				{
				if (!pclient->IsMoreToSend())
					bClientDone = true;
				}
			else
				{
				pclient->GetMsg(&msg);
				switch (msg.msg.nothing.ucType)
					{
					case NetMsg::ERR:
						pszEnd = bJoined ? "Lost the connection to the host." : "Couldn't join the host's game. It may have already started.";
						pclient->Drop();
						bEndServer = bEndClient = true;
						break;
					case NetMsg::STAT:
						if (msg.msg.stat.status == NetMsg::LoginAccepted && bHost)
							pserver->SetLocalClientID(pclient->GetID());
						if (msg.msg.stat.status == NetMsg::JoinAccepted)
							bJoined = true;
						lLastStatus = 0;
						break;
					case NetMsg::JOINED:
					case NetMsg::CHANGED:
						lLastStatus = 0;
						break;
					case NetMsg::DROPPED:
						lLastStatus = 0;
						if (msg.msg.dropped.id == Net::InvalidID || msg.msg.dropped.id == pclient->GetID())
							{
							pszEnd = "You left the game.";
							bClientDone = true;
							}
						break;
					case NetMsg::START_GAME:
						*pmsgOut = msg;
						bStart = true;
						bClientDone = true;
						break;
					case NetMsg::ABORT_GAME:
						pszEnd = "The host closed the game.";
						bClientDone = true;
						if (bHost)
							bEndServer = true;
						break;
					default:
						break;
					}
				}
			}

		// Keep the page's player list current.
		if (!bStart && !bAbort && !pszEnd && rspGetMilliseconds() - lLastStatus > 500)
			{
			lLastStatus = rspGetMilliseconds();
			Status(bJoined ? "lobby" : "connecting", bJoined ? "" : "Connecting to the host…", pclient, bHost);
			}
		}

	if (bStart)
		{
		Status("playing", "", pclient, bHost);
		return 0;
		}
	pclient->Shutdown();
	if (bHost)
		pserver->Shutdown();
	Status("ended", pszEnd ? pszEnd : "", NULL, bHost);
	return -1;
	}

#endif // __EMSCRIPTEN__
