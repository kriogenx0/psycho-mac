////////////////////////////////////////////////////////////////////////////////
//
// ProtoWeb.cpp
//
// Psycho: the browser build's version of RProtocolBSDIP (see ProtoBSDIP.h).
//
// Browsers can't open sockets, so the engine's network code runs on a small
// virtual network instead. Every browser in a co-op room is one host on it,
// with the address 10.77.0.<slot> (the room's relay server hands out slots;
// the host is slot 1). Packets travel through the relay over one WebSocket
// per browser (web/psycho-coop.js, server/relay.mjs); packets to our own
// address never leave this module.
//
// Stream sockets are TCP-like connections (SYN, SYNACK, DATA, FIN, RST), and
// datagram sockets are UDP-like. Since the relay is reliable and ordered,
// neither needs retransmission or reordering.
//
// Every packet starts with: kind (1 byte), source port, destination port
// (2 bytes each, little endian).
//
////////////////////////////////////////////////////////////////////////////////
#ifdef __EMSCRIPTEN__

#include "RSPiX.h"
#include "socket.h"
#include "ProtoBSDIP.h"

#include <emscripten.h>
#include <deque>
#include <vector>
#include <string.h>

// ---- JS bridge (web/psycho-coop.js) -------------------------------------------

EM_JS(int, psycho_net_slot, (void), {
	var n = Module.psychoNet;
	return (n && n.slot) ? n.slot : 0;
});

EM_JS(void, psycho_net_send, (int dst, const uint8_t* p, int len), {
	var n = Module.psychoNet;
	if (n && n.send) n.send(dst, HEAPU8.slice(p, p + len));
});

// Copies the next received packet to buf as [source slot][packet] and returns
// its length, or 0 if there is none.
EM_JS(int, psycho_net_recv, (uint8_t* buf, int max), {
	var n = Module.psychoNet;
	if (!n || !n.inbox || !n.inbox.length) return 0;
	var m = n.inbox.shift();
	if (m.length > max) return -1;
	HEAPU8.set(m, buf);
	return m.length;
});

// ---- Virtual network --------------------------------------------------------

namespace
	{
	enum
		{
		PktDgram = 1,
		PktSyn = 2,
		PktSynAck = 3,
		PktData = 4,
		PktFin = 5,
		PktRst = 6,

		HeaderSize = 5,
		MaxPacket = 16384,
		MaxDgramSize = 1024,
		NetBase = 0x0A4D0000,		// 10.77.0.0
		BroadcastSlot = 255,
		FirstEphemeral = 49152
		};

	struct Dgram
		{
		uint8_t slot;
		uint16_t port;
		std::vector<uint8_t> data;
		};

	struct WebSock
		{
		bool used;
		int16_t type;
		uint16_t port;
		bool listening, connecting, connected, peerClosed, error;
		uint8_t rslot;
		uint16_t rport;
		std::deque<uint8_t> stream;
		std::deque<Dgram> dgrams;
		std::deque<std::pair<uint8_t, uint16_t> > backlog;

		void Clear()
			{
			used = listening = connecting = connected = peerClosed = error = false;
			type = 0; port = 0; rslot = 0; rport = 0;
			stream.clear(); dgrams.clear(); backlog.clear();
			}
		};

	std::vector<WebSock> s_socks;
	std::deque<std::vector<uint8_t> > s_loopback;	// [src slot][packet], to ourselves
	uint16_t s_nextEphemeral = FirstEphemeral;
	uint32_t s_lastYield = 0;

	int MySlot()
		{
		return psycho_net_slot();
		}

	uint8_t SlotOf(const RSocket::Address* paddress)
		{
		const RProtocolBSDIP::AddressIP* pip = (const RProtocolBSDIP::AddressIP*)paddress;
		uint32_t ip = ntohl(pip->address.sin_addr.s_addr);
		if (ip == 0xFFFFFFFF)
			return BroadcastSlot;
		if (ip == 0x7F000001)
			return (uint8_t)MySlot();
		if ((ip & 0xFFFFFF00) != NetBase)
			return 0;
		return (uint8_t)(ip & 0xFF);
		}

	void MakeAddress(uint8_t slot, uint16_t port, RSocket::Address* paddress)
		{
		memset(paddress, 0, sizeof(*paddress));
		RProtocolBSDIP::AddressIP* pip = (RProtocolBSDIP::AddressIP*)paddress;
		pip->prototype = RSocket::TCPIP;
		pip->lAddressLen = sizeof(pip->address);
		pip->address.sin_family = AF_INET;
		pip->address.sin_port = htons(port);
		pip->address.sin_addr.s_addr = htonl(slot == BroadcastSlot ? 0xFFFFFFFF : (NetBase | slot));
		}

	WebSock* Sock(int h)
		{
		if (h < 0 || h >= (int)s_socks.size() || !s_socks[h].used)
			return NULL;
		return &s_socks[h];
		}

	int NewSock()
		{
		for (size_t i = 0; i < s_socks.size(); i++)
			if (!s_socks[i].used)
				{
				s_socks[i].Clear();
				s_socks[i].used = true;
				return (int)i;
				}
		s_socks.push_back(WebSock());
		s_socks.back().Clear();
		s_socks.back().used = true;
		return (int)s_socks.size() - 1;
		}

	bool PortInUse(int16_t type, uint16_t port)
		{
		for (size_t i = 0; i < s_socks.size(); i++)
			if (s_socks[i].used && s_socks[i].type == type && s_socks[i].port == port)
				return true;
		return false;
		}

	void NetSend(uint8_t dst, uint8_t kind, uint16_t sport, uint16_t dport, const void* data, int32_t len)
		{
		std::vector<uint8_t> pkt(1 + HeaderSize + len);
		int me = MySlot();
		pkt[0] = (uint8_t)me;
		pkt[1] = kind;
		pkt[2] = sport & 0xFF; pkt[3] = sport >> 8;
		pkt[4] = dport & 0xFF; pkt[5] = dport >> 8;
		if (len > 0)
			memcpy(&pkt[1 + HeaderSize], data, len);
		if (dst == me)
			s_loopback.push_back(pkt);
		else if (me != 0)
			psycho_net_send(dst, &pkt[1], (int)pkt.size() - 1);
		}

	WebSock* FindConn(uint16_t port, uint8_t rslot, uint16_t rport)
		{
		for (size_t i = 0; i < s_socks.size(); i++)
			{
			WebSock& s = s_socks[i];
			if (s.used && s.type == RSocket::typStream && !s.listening && s.port == port &&
				s.rslot == rslot && s.rport == rport && (s.connected || s.connecting))
				return &s;
			}
		return NULL;
		}

	void Deliver(const uint8_t* p, int32_t n)
		{
		if (n < 1 + HeaderSize)
			return;
		uint8_t src = p[0];
		uint8_t kind = p[1];
		uint16_t sport = p[2] | (p[3] << 8);
		uint16_t dport = p[4] | (p[5] << 8);
		const uint8_t* data = p + 1 + HeaderSize;
		int32_t len = n - 1 - HeaderSize;

		switch (kind)
			{
			case PktDgram:
				for (size_t i = 0; i < s_socks.size(); i++)
					{
					WebSock& s = s_socks[i];
					if (s.used && s.type == RSocket::typDatagram && s.port == dport)
						{
						if (s.dgrams.size() < 1024)
							{
							Dgram d;
							d.slot = src; d.port = sport; d.data.assign(data, data + len);
							s.dgrams.push_back(d);
							}
						break;
						}
					}
				break;

			case PktSyn:
				{
				WebSock* pl = NULL;
				for (size_t i = 0; i < s_socks.size(); i++)
					if (s_socks[i].used && s_socks[i].listening && s_socks[i].port == dport)
						pl = &s_socks[i];
				if (pl && pl->backlog.size() < 16)
					pl->backlog.push_back(std::make_pair(src, sport));
				else
					NetSend(src, PktRst, dport, sport, NULL, 0);
				}
				break;

			case PktSynAck:
				{
				WebSock* ps = FindConn(dport, src, sport);
				if (ps && ps->connecting)
					{
					ps->connecting = false;
					ps->connected = true;
					}
				}
				break;

			case PktData:
				{
				WebSock* ps = FindConn(dport, src, sport);
				if (ps && ps->connected)
					ps->stream.insert(ps->stream.end(), data, data + len);
				}
				break;

			case PktFin:
				{
				WebSock* ps = FindConn(dport, src, sport);
				if (ps)
					ps->peerClosed = true;
				}
				break;

			case PktRst:
				{
				WebSock* ps = FindConn(dport, src, sport);
				if (ps)
					{
					ps->error = true;
					ps->connecting = false;
					}
				}
				break;
			}
		}

	// Takes in everything that has arrived. When bYield is set and nothing has,
	// hands control to the browser now and then so the WebSocket can deliver
	// more (the engine polls its sockets in tight loops while it waits).
	void Pump(bool bYield)
		{
		static uint8_t buf[MaxPacket + 16];
		bool bGot = false;
		while (!s_loopback.empty())
			{
			std::vector<uint8_t> pkt;
			pkt.swap(s_loopback.front());
			s_loopback.pop_front();
			Deliver(&pkt[0], (int32_t)pkt.size());
			bGot = true;
			}
		for (;;)
			{
			int n = psycho_net_recv(buf, sizeof(buf));
			if (n == 0)
				break;
			if (n > 0)
				Deliver(buf, n);
			bGot = true;
			}
		if (bYield && !bGot)
			{
			uint32_t now = emscripten_get_now();
			if (now - s_lastYield >= 4)
				{
				s_lastYield = now;
				emscripten_sleep(0);
				}
			}
		}
	}

// ---- RProtocolBSDIP ---------------------------------------------------------

WSADATA	RProtocolBSDIP::ms_WSAData;
bool		RProtocolBSDIP::ms_bDidStartup;
bool		RProtocolBSDIP::ms_bWSAStartup;

RProtocolBSDIP::RProtocolBSDIP(void)
	{
	Init();
	}

RProtocolBSDIP::~RProtocolBSDIP(void)
	{
	if (m_sock != INVALID_SOCKET)
		Close();
	}

void RProtocolBSDIP::Reset(void)
	{
	Close();
	Init();
	RProtocol::Reset();
	}

void RProtocolBSDIP::Init(void)
	{
	m_sock = INVALID_SOCKET;
	m_sType = 0;
	RProtocol::Init();
	}

int16_t RProtocolBSDIP::Startup(void)
	{
	// The page must have joined a room first.
	if (MySlot() == 0)
		return -1;
	ms_bDidStartup = true;
	ms_prototype = RSocket::TCPIP;
	return 0;
	}

void RProtocolBSDIP::Shutdown(void)
	{
	for (size_t i = 0; i < s_socks.size(); i++)
		s_socks[i].Clear();
	s_loopback.clear();
	ms_prototype = RSocket::NO_PROTOCOL;
	ms_bDidStartup = false;
	}

int16_t RProtocolBSDIP::Open(uint16_t usPort, int16_t sType, int16_t sOptionFlags, RSocket::BLOCK_CALLBACK callback)
	{
	if (!ms_bDidStartup || m_sock != INVALID_SOCKET)
		return -1;
	if (sType != RSocket::typStream && sType != RSocket::typDatagram)
		return -1;
	if (callback != NULL)
		m_callback = callback;
	if (usPort == 0)
		{
		do	{
			usPort = s_nextEphemeral++;
			if (s_nextEphemeral < FirstEphemeral)
				s_nextEphemeral = FirstEphemeral;
			} while (PortInUse(sType, usPort));
		}
	else if (PortInUse(sType, usPort))
		{
		return -1;
		}
	m_sock = NewSock();
	m_sType = sType;
	WebSock* ps = Sock(m_sock);
	ps->type = sType;
	ps->port = usPort;
	m_bListening = false;
	m_bConnected = false;
	m_bConnecting = false;
	return 0;
	}

int16_t RProtocolBSDIP::Close(bool bForceNow)
	{
	WebSock* ps = Sock(m_sock);
	if (ps)
		{
		if (ps->type == RSocket::typStream && (ps->connected || ps->connecting) && !ps->peerClosed && !ps->error)
			NetSend(ps->rslot, PktFin, ps->port, ps->rport, NULL, 0);
		// Refuse whoever is still waiting to be accepted.
		for (size_t i = 0; i < ps->backlog.size(); i++)
			NetSend(ps->backlog[i].first, PktRst, ps->port, ps->backlog[i].second, NULL, 0);
		ps->Clear();
		}
	m_sock = INVALID_SOCKET;
	m_bListening = false;
	m_bConnected = false;
	m_bConnecting = false;
	return 0;
	}

int16_t RProtocolBSDIP::Broadcast(void)
	{
	WebSock* ps = Sock(m_sock);
	return (ps && !ps->listening) ? 0 : -1;
	}

int16_t RProtocolBSDIP::Listen(int16_t sMaxQueued)
	{
	WebSock* ps = Sock(m_sock);
	if (!ps || ps->type != RSocket::typStream || ps->listening)
		return -1;
	ps->listening = true;
	m_bListening = true;
	return 0;
	}

int16_t RProtocolBSDIP::Accept(RSocket::RProtocol* pProtocolClient, RSocket::Address* paddressClient)
	{
	WebSock* ps = Sock(m_sock);
	if (!ps || !ps->listening)
		return -1;
	RProtocolBSDIP* pc = (RProtocolBSDIP*)pProtocolClient;
	if (pc->m_sock != INVALID_SOCKET)
		return -1;
	Pump(false);
	ps = Sock(m_sock);
	if (ps->backlog.empty())
		return RSocket::errWouldBlock;
	std::pair<uint8_t, uint16_t> peer = ps->backlog.front();
	ps->backlog.pop_front();
	uint16_t port = ps->port;

	pc->m_sock = NewSock();		// May move s_socks: don't use ps after this.
	pc->m_sType = RSocket::typStream;
	WebSock* pn = Sock(pc->m_sock);
	pn->type = RSocket::typStream;
	pn->port = port;
	pn->rslot = peer.first;
	pn->rport = peer.second;
	pn->connected = true;
	pc->m_bConnected = true;
	pc->m_bConnecting = false;
	NetSend(peer.first, PktSynAck, port, peer.second, NULL, 0);
	if (paddressClient)
		MakeAddress(peer.first, peer.second, paddressClient);
	return 0;
	}

int16_t RProtocolBSDIP::Connect(RSocket::Address* paddress)
	{
	WebSock* ps = Sock(m_sock);
	if (!ps || ps->listening || ps->type != RSocket::typStream)
		return -1;
	if (ps->connected)
		return 0;
	if (!ps->connecting)
		{
		uint8_t slot = SlotOf(paddress);
		if (slot == 0 || slot == BroadcastSlot)
			return -1;
		ps->rslot = slot;
		ps->rport = GetAddressPort(paddress);
		ps->connecting = true;
		ps->error = false;
		m_bConnecting = true;
		NetSend(slot, PktSyn, ps->port, ps->rport, NULL, 0);
		}
	Pump(true);
	ps = Sock(m_sock);
	if (ps->connected)
		{
		m_bConnecting = false;
		m_bConnected = true;
		return 0;
		}
	if (ps->error)
		{
		m_bConnecting = false;
		return -1;
		}
	return RSocket::errWouldBlock;
	}

int16_t RProtocolBSDIP::Send(void* pBuf, int32_t lNumBytes, int32_t* plActualBytes)
	{
	*plActualBytes = 0;
	WebSock* ps = Sock(m_sock);
	if (!ps || !ps->connected || ps->error || ps->peerClosed)
		return -1;
	const uint8_t* p = (const uint8_t*)pBuf;
	int32_t left = lNumBytes;
	while (left > 0)
		{
		int32_t n = left < (MaxPacket - HeaderSize) ? left : (MaxPacket - HeaderSize);
		NetSend(ps->rslot, PktData, ps->port, ps->rport, p, n);
		p += n;
		left -= n;
		}
	*plActualBytes = lNumBytes;
	return 0;
	}

int16_t RProtocolBSDIP::SendTo(void* pBuf, int32_t lNumBytes, int32_t* plActualBytes, RSocket::Address* paddress)
	{
	*plActualBytes = 0;
	WebSock* ps = Sock(m_sock);
	if (!ps || ps->type != RSocket::typDatagram || lNumBytes > MaxDgramSize)
		return -1;
	uint8_t slot = SlotOf(paddress);
	if (slot == 0)
		return -1;
	NetSend(slot, PktDgram, ps->port, GetAddressPort(paddress), pBuf, lNumBytes);
	*plActualBytes = lNumBytes;
	return 0;
	}

int16_t RProtocolBSDIP::Receive(void* pBuf, int32_t lMaxBytes, int32_t* plActualBytes)
	{
	*plActualBytes = 0;
	WebSock* ps = Sock(m_sock);
	if (!ps || ps->listening || !ps->connected)
		return -1;
	Pump(false);
	ps = Sock(m_sock);
	if (!ps->stream.empty())
		{
		int32_t n = (int32_t)ps->stream.size() < lMaxBytes ? (int32_t)ps->stream.size() : lMaxBytes;
		std::copy(ps->stream.begin(), ps->stream.begin() + n, (uint8_t*)pBuf);
		ps->stream.erase(ps->stream.begin(), ps->stream.begin() + n);
		*plActualBytes = n;
		return 0;
		}
	if (ps->peerClosed || ps->error)
		return -1;
	return RSocket::errWouldBlock;
	}

int16_t RProtocolBSDIP::ReceiveFrom(void* pBuf, int32_t lMaxBytes, int32_t* plActualBytes, RSocket::Address* paddress)
	{
	*plActualBytes = 0;
	WebSock* ps = Sock(m_sock);
	if (!ps || ps->listening)
		return -1;
	Pump(true);
	ps = Sock(m_sock);
	if (ps->dgrams.empty())
		return RSocket::errWouldBlock;
	Dgram& d = ps->dgrams.front();
	int32_t n = (int32_t)d.data.size() < lMaxBytes ? (int32_t)d.data.size() : lMaxBytes;
	if (n > 0)
		memcpy(pBuf, &d.data[0], n);
	*plActualBytes = n;
	if (paddress)
		MakeAddress(d.slot, d.port, paddress);
	ps->dgrams.pop_front();
	return 0;
	}

bool RProtocolBSDIP::CanAcceptWithoutBlocking(void)
	{
	Pump(true);
	WebSock* ps = Sock(m_sock);
	return ps && ps->listening && !ps->backlog.empty();
	}

bool RProtocolBSDIP::CanSendWithoutBlocking(void)
	{
	WebSock* ps = Sock(m_sock);
	return ps && !ps->listening && (ps->type == RSocket::typDatagram || ps->connected);
	}

bool RProtocolBSDIP::CanReceiveWithoutBlocking(void)
	{
	return CheckReceivableBytes() > 0;
	}

int32_t RProtocolBSDIP::CheckReceivableBytes(void)
	{
	Pump(true);
	WebSock* ps = Sock(m_sock);
	if (!ps || ps->listening)
		return 0;
	if (ps->type == RSocket::typDatagram)
		return ps->dgrams.empty() ? 0 : (int32_t)ps->dgrams.front().data.size();
	if (!ps->stream.empty())
		return (int32_t)ps->stream.size();
	// Report a closed connection as readable so the next Receive() fails.
	return (ps->connected && (ps->peerClosed || ps->error)) ? 1 : 0;
	}

bool RProtocolBSDIP::IsError(void)
	{
	WebSock* ps = Sock(m_sock);
	return ps && ps->error;
	}

void RProtocolBSDIP::SetCallback(RSocket::BLOCK_CALLBACK callback)
	{
	m_callback = callback;
	}

RSocket::BLOCK_CALLBACK RProtocolBSDIP::GetCallback(void)
	{
	return m_callback;
	}

int16_t RProtocolBSDIP::GetMaxDatagramSize(int32_t* plSize)
	{
	*plSize = MaxDgramSize;
	return 0;
	}

int16_t RProtocolBSDIP::GetMaxSockets(int32_t* plNum)
	{
	*plNum = 64;
	return 0;
	}

int16_t RProtocolBSDIP::GetAddress(char* pszName, uint16_t usPort, RSocket::Address* paddress)
	{
	if (!ms_bDidStartup || pszName == NULL)
		return -1;
	if (strcmp(pszName, "localhost") == 0 || pszName[0] == '\0')
		{
		MakeAddress((uint8_t)MySlot(), usPort, paddress);
		return 0;
		}
	unsigned a, b, c, d;
	char extra;
	if (sscanf(pszName, "%u.%u.%u.%u%c", &a, &b, &c, &d, &extra) != 4 || a > 255 || b > 255 || c > 255 || d > 255)
		return -1;
	RProtocolBSDIP::AddressIP* pip = (RProtocolBSDIP::AddressIP*)paddress;
	memset(paddress, 0, sizeof(*paddress));
	pip->prototype = RSocket::TCPIP;
	pip->lAddressLen = sizeof(pip->address);
	pip->address.sin_family = AF_INET;
	pip->address.sin_port = htons(usPort);
	pip->address.sin_addr.s_addr = htonl((a << 24) | (b << 16) | (c << 8) | d);
	return 0;
	}

void RProtocolBSDIP::CreateBroadcastAddress(uint16_t usPort, RSocket::Address* paddress)
	{
	MakeAddress(BroadcastSlot, usPort, paddress);
	}

uint16_t RProtocolBSDIP::GetAddressPort(RSocket::Address* paddress)
	{
	PSOCKADDR_IN pin = (PSOCKADDR_IN) &(paddress->address);
	return ntohs(pin->sin_port);
	}

void RProtocolBSDIP::SetAddressPort(uint16_t usPort, RSocket::Address* paddress)
	{
	PSOCKADDR_IN pin = (PSOCKADDR_IN) &(paddress->address);
	pin->sin_port = htons(usPort);
	}

#endif // __EMSCRIPTEN__
