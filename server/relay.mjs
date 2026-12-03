// Psycho co-op relay.
//
// Browsers in an online co-op game can't reach each other directly, so each
// one opens a WebSocket to /net/<ROOM> and this server passes packets between
// the members of a room. It knows nothing about the game: the engine's own
// network code runs on top (ProtoWeb.cpp, web/psycho-coop.js).
//
//  * The first browser in a room is its host (slot 1); others get slots 2-4.
//    When the host leaves, the room closes.
//  * Binary message from a browser: [destination slot][packet]
//    (255 = everyone else). Delivered as [source slot][packet].
//  * Text messages are small JSON notes between pages. The relay adds
//    "from" and passes them to the slot in "to", or to everyone else.
//  * The relay itself sends: welcome {slot, host, members}, join {slot, name},
//    leave {slot}, full, closed.
//
// Plain Node, no dependencies. Listens on RELAY_PORT (default 8081); nginx
// proxies /net/ to it.

import http from 'node:http';
import crypto from 'node:crypto';

const PORT = Number(process.env.RELAY_PORT || 8081);
const MAX_PLAYERS = Number(process.env.RELAY_MAX_PLAYERS || 4);
const MAX_ROOMS = Number(process.env.RELAY_MAX_ROOMS || 200);
const MAX_MESSAGE = 64 * 1024;
const BROADCAST = 255;

const rooms = new Map();   // code -> { members: Map(slot -> Conn), host }

function log(...a) { console.log(new Date().toISOString(), ...a); }

class Conn {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.frags = [];
    this.fragOp = 0;
    this.closed = false;
    this.alive = true;
    socket.setNoDelay(true);
    socket.on('data', (d) => this.onData(d));
    socket.on('close', () => this.finish());
    socket.on('error', () => this.finish());
  }

  onData(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) {
        if (this.buf.length < 10) return;
        const hi = this.buf.readUInt32BE(2);
        if (hi !== 0) return this.close(1009);
        len = this.buf.readUInt32BE(6); off = 10;
      }
      if (len > MAX_MESSAGE) return this.close(1009);
      if (!masked) return this.close(1002);
      if (this.buf.length < off + 4 + len) return;
      const mask = this.buf.subarray(off, off + 4);
      const payload = Buffer.from(this.buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buf = this.buf.subarray(off + 4 + len);
      this.alive = true;

      if (op === 0x8) return this.close(1000);
      if (op === 0x9) { this.sendFrame(0xA, payload); continue; }
      if (op === 0xA) continue;
      if (op === 0x0) {
        this.frags.push(payload);
        if (this.frags.reduce((n, f) => n + f.length, 0) > MAX_MESSAGE) return this.close(1009);
        if (fin) { const all = Buffer.concat(this.frags); this.frags = []; this.onMessage(this.fragOp, all); }
        continue;
      }
      if (op === 0x1 || op === 0x2) {
        if (fin) this.onMessage(op, payload);
        else { this.fragOp = op; this.frags = [payload]; }
        continue;
      }
      return this.close(1002);
    }
  }

  sendFrame(op, data) {
    if (this.closed) return;
    const len = data.length;
    let head;
    if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
    else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[1] = 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
    head[0] = 0x80 | op;
    this.socket.write(Buffer.concat([head, data]));
  }
  sendJSON(o) { this.sendFrame(0x1, Buffer.from(JSON.stringify(o))); }
  sendBinary(b) { this.sendFrame(0x2, b); }

  close(code) {
    if (this.closed) return;
    const b = Buffer.alloc(2); b.writeUInt16BE(code || 1000, 0);
    try { this.sendFrame(0x8, b); } catch (e) {}
    this.socket.end();
    this.finish();
  }

  finish() {
    if (this.closed) return;
    this.closed = true;
    try { this.socket.destroy(); } catch (e) {}
    if (this.onClose) this.onClose();
  }

  onMessage() {}
}

function joinRoom(conn, code, name) {
  let room = rooms.get(code);
  if (!room) {
    if (rooms.size >= MAX_ROOMS) { conn.sendJSON({ t: 'full' }); return conn.close(1013); }
    room = { members: new Map(), host: 1 };
    rooms.set(code, room);
  }
  let slot = 0;
  for (let s = 1; s <= MAX_PLAYERS; s++) if (!room.members.has(s)) { slot = s; break; }
  if (!slot) { conn.sendJSON({ t: 'full' }); return conn.close(1000); }
  if (room.members.size === 0) room.host = slot;

  conn.slot = slot;
  conn.name = name;
  for (const m of room.members.values()) m.sendJSON({ t: 'join', slot, name });
  room.members.set(slot, conn);
  conn.sendJSON({
    t: 'welcome', slot, host: room.host, room: code,
    members: [...room.members.values()].map((m) => ({ slot: m.slot, name: m.name })),
  });
  log('join', code, slot, room.members.size);

  conn.onMessage = (op, data) => {
    if (op === 0x2) {
      if (data.length < 2) return;
      const dst = data[0];
      data[0] = slot;
      if (dst === BROADCAST) { for (const m of room.members.values()) if (m !== conn) m.sendBinary(data); }
      else { const m = room.members.get(dst); if (m) m.sendBinary(data); }
      return;
    }
    let o;
    try { o = JSON.parse(data.toString('utf8')); } catch (e) { return; }
    if (!o || typeof o !== 'object') return;
    o.from = slot;
    const s = JSON.stringify(o);
    if (o.to) { const m = room.members.get(o.to); if (m) m.sendFrame(0x1, Buffer.from(s)); }
    else for (const m of room.members.values()) if (m !== conn) m.sendFrame(0x1, Buffer.from(s));
  };

  conn.onClose = () => {
    room.members.delete(slot);
    log('leave', code, slot, room.members.size);
    if (slot === room.host) {
      for (const m of room.members.values()) { m.sendJSON({ t: 'closed' }); m.close(1000); }
      room.members.clear();
    } else {
      for (const m of room.members.values()) m.sendJSON({ t: 'leave', slot });
    }
    if (room.members.size === 0 && rooms.get(code) === room) rooms.delete(code);
  };
}

const server = http.createServer((req, res) => {
  if (req.url === '/net/healthz') { res.writeHead(200); return res.end('ok\n'); }
  res.writeHead(426, { 'Content-Type': 'text/plain' });
  res.end('WebSocket only\n');
});

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://x');
  const m = /^\/net\/([A-Za-z0-9]{4,12})$/.exec(url.pathname);
  const key = req.headers['sec-websocket-key'];
  if (!m || !key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return;
  }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const name = (url.searchParams.get('name') || 'Player').replace(/[\u0000-\u001f]/g, '').slice(0, 15) || 'Player';
  const conn = new Conn(socket);
  joinRoom(conn, m[1].toUpperCase(), name);
});

// Ping everyone now and then so idle connections survive proxies, and drop
// browsers that stopped answering.
const conns = () => [...rooms.values()].flatMap((r) => [...r.members.values()]);
setInterval(() => {
  for (const c of conns()) {
    if (!c.alive) { c.finish(); continue; }
    c.alive = false;
    c.sendFrame(0x9, Buffer.alloc(0));
  }
}, 20000);

server.listen(PORT, () => log('relay listening on', PORT));
