// Psycho: online co-op, the page side. Linked into psycho.js with --post-js.
//
// Players in a co-op game share a room on the relay server (server/relay.mjs,
// at /net/<ROOM> on this site). This file:
//  * keeps the room's WebSocket and hands packets to and from the engine's
//    virtual network (Module.psychoNet, read by ProtoWeb.cpp);
//  * asks the engine to host or join when it is at the main menu, and passes
//    Start and Leave to its lobby (Module.psychoCoop, read by WebCoop.cpp);
//  * shows the co-op panel: invite link, players, Start.
//
// The room's creator hosts. Opening an invite link (?room=CODE) joins: the
// page waits for the host's lobby to open and then joins it by itself.
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  var $ = function (id) { return document.getElementById(id); };
  var CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var invited = (/[?&]room=([A-Za-z0-9]{4,12})/.exec(location.search) || [])[1];
  if (invited) invited = invited.toUpperCase();

  var net = Module.psychoNet = { slot: 0, hostSlot: 0, inbox: [], send: function () {} };
  // Game speed for co-op (the host's choice applies to everyone): one game
  // frame every frameMs, and up to lag frames for packets to arrive in.
  // Tunable for testing with localStorage psycho-coop-frame / psycho-coop-lag.
  var coop = Module.psychoCoop = { request: 0, command: 0, name: '', onStatus: onStatus,
    frameMs: Number(store('psycho-coop-frame')) || 33, lag: Number(store('psycho-coop-lag')) || 4 };

  // Page state: idle (no room), room (in a room, engine not in a co-op game),
  // asked (waiting for the engine to pick up host/join), lobby, playing.
  var state = 'idle', ws = null, room = '', members = [], engine = { state: '', players: [], msg: '' };
  var hostLobbyOpen = false, note = '';

  // Sync check: every player's game must stay identical (the engine only
  // swaps inputs). Each page shares the game's random state every 64 frames
  // and compares it with its own for the same frame.
  var frames = {}, theirs = {}, outOfSync = '';
  coop.stats = { frames: 0, checked: 0, mismatches: 0 };
  coop.onFrame = function (seq, r) {
    frames[seq] = r;
    delete frames[seq - 1024];
    coop.stats.frames++;
    if (seq % 64 === 0) say({ t: 'sync', seq: seq, r: r });
    if (theirs[seq]) { theirs[seq].forEach(function (t) { compare(t.from, seq, t.r); }); delete theirs[seq]; }
  };
  function compare(from, seq, r) {
    coop.stats.checked++;
    if (frames[seq] === r) return;
    coop.stats.mismatches++;
    if (outOfSync) return;
    var who = members.filter(function (m) { return m.slot === from; })[0];
    outOfSync = 'Your game fell out of sync with ' + (who ? who.name : 'another player') + '\'s. Quit and start a new game.';
    console.warn('psycho co-op: out of sync at frame ' + seq);
    note = outOfSync; render(); openPanel(true);
  }
  function resetSync() { frames = {}; theirs = {}; outOfSync = ''; }

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'class') e.className = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function playerName() { return (store('psycho-coop-name') || '').trim() || 'Player'; }
  function isHost() { return net.slot && net.slot === net.hostSlot; }
  function inviteLink() { return location.origin + location.pathname + '?room=' + room; }
  function newCode() {
    var a = new Uint8Array(5), s = '';
    crypto.getRandomValues(a);
    for (var i = 0; i < a.length; i++) s += CODE_CHARS[a[i] % CODE_CHARS.length];
    return s;
  }

  // ---- Room connection --------------------------------------------------------
  function connect(code) {
    if (ws) return;
    room = code;
    note = 'Connecting…';
    coop.name = playerName();
    var url = (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/net/' + code +
      '?name=' + encodeURIComponent(coop.name);
    ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    net.send = function (dst, bytes) {
      if (!ws || ws.readyState !== 1) return;
      var m = new Uint8Array(bytes.length + 1);
      m[0] = dst; m.set(bytes, 1);
      ws.send(m);
    };
    ws.onmessage = function (ev) {
      if (typeof ev.data !== 'string') { net.inbox.push(new Uint8Array(ev.data)); return; }
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      onRelay(m);
    };
    ws.onclose = function () {
      var wasPlaying = state === 'playing' || state === 'lobby';
      ws = null; net.slot = 0; net.send = function () {};
      Module.psychoCoopActive = state === 'playing';   // The engine's game carries on until quit.
      if (state !== 'idle') {
        note = note === 'left' ? '' : wasPlaying ? 'Lost the connection to the room.' : (note || 'Disconnected from the room.');
        if (state !== 'playing') state = 'idle';
      }
      render();
    };
    render();
  }

  function onRelay(m) {
    switch (m.t) {
      case 'welcome':
        net.slot = m.slot; net.hostSlot = m.host; members = m.members || [];
        Module.psychoCoopActive = true;
        state = 'room'; note = '';
        if (isHost()) ask('host');
        else note = 'Waiting for the host to open the game…';
        break;
      case 'join':
        members.push({ slot: m.slot, name: m.name });
        if (isHost() && engine.state === 'lobby') say({ t: 'lobby' });
        break;
      case 'leave':
        members = members.filter(function (x) { return x.slot !== m.slot; });
        break;
      case 'full':
        note = 'That game is full (4 players).';
        break;
      case 'closed':
        note = 'The host left, so the game closed.';
        break;
      case 'lobby':   // From the host: its lobby is open.
        hostLobbyOpen = true;
        if (!isHost() && state === 'room') ask('join');
        break;
      case 'nolobby':
        hostLobbyOpen = false;
        break;
      case 'sync':
        if (state !== 'playing') return;
        if (frames[m.seq] !== undefined) compare(m.from, m.seq, m.r);
        else (theirs[m.seq] = theirs[m.seq] || []).push({ from: m.from, r: m.r });
        return;
    }
    render();
  }
  function say(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }

  function ask(what) {
    coop.request = what;
    coop.name = playerName();
    state = 'asked';
    note = engineRunning() ? 'Go to the main menu to ' + (what === 'host' ? 'open' : 'join') + ' the game.' : 'Starting…';
  }

  function leave() {
    if (state === 'playing') {
      if (!confirm('Leave this co-op game? The page reloads.')) return;
      if (ws) ws.close();
      location.href = location.pathname;
      return;
    }
    if (state === 'lobby') coop.command = 'leave';
    coop.request = 0;
    note = 'left';
    if (ws) ws.close();
    state = 'idle';
    room = '';
    Module.psychoCoopActive = false;
    if (invited) history.replaceState(null, '', location.pathname);
    invited = '';
    render();
  }

  // ---- Engine status (WebCoop.cpp) ---------------------------------------------
  function onStatus(s) {
    engine = s;
    if (s.state === 'connecting') { state = 'lobby'; note = s.msg; }
    else if (s.state === 'lobby') {
      state = 'lobby'; note = '';
      if (isHost() && !hostLobbyOpen) { hostLobbyOpen = true; say({ t: 'lobby' }); }
    } else if (s.state === 'starting') { note = 'Starting…'; }
    else if (s.state === 'playing') { state = 'playing'; note = ''; resetSync(); openPanel(false); if (isHost()) { hostLobbyOpen = false; say({ t: 'nolobby' }); } }
    else if (s.state === 'ended' || s.state === 'error') {
      if (isHost()) { hostLobbyOpen = false; say({ t: 'nolobby' }); }
      note = s.msg || (state === 'playing' ? 'Game over.' : '');
      state = ws ? 'room' : 'idle';
      if (!ws) Module.psychoCoopActive = false;
      // Joiners go straight back in when the host opens the next game.
      if (ws && !isHost() && hostLobbyOpen) ask('join');
    }
    render();
  }
  function engineRunning() { return $('stage') && $('stage').style.display === 'block'; }

  // ---- UI -----------------------------------------------------------------
  var css = [
    '#coop-panel{position:absolute;left:8px;top:44px;width:min(calc(100% - 16px),400px);background:#161618;color:#e8e6e3;',
    ' border:1px solid #2a2a2e;border-radius:10px;padding:14px 18px;display:none;z-index:6;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}',
    '#coop-panel h2,#coop-card h2{margin:0 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:#9a968f;font-weight:600}',
    '.coop-link{display:flex;gap:8px;margin:6px 0 4px}.coop-link input{flex:1;min-width:0}',
    '.coop-in{font:inherit;color:#e8e6e3;background:#0b0b0c;border:1px solid #2a2a2e;border-radius:6px;padding:8px 10px}',
    '.coop-players{list-style:none;margin:6px 0;padding:0}.coop-players li{padding:3px 0;border-bottom:1px solid #2a2a2e}',
    '.coop-players li:last-child{border-bottom:0}.coop-players .you{color:#9a968f;font-size:12px;margin-left:6px}',
    '.coop-note{color:#9a968f;font-size:13px;min-height:1.4em;margin:6px 0}',
    '.coop-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}',
    '#coop-card{margin:0 0 16px;padding:14px 16px;border:1px solid #2a2a2e;border-radius:8px;background:#0b0b0c}',
    '#coop-card p{margin:0 0 10px}'
  ].join('\n');
  document.head.appendChild(el('style', { text: css }));

  var panel = null;
  function openPanel(open) {
    if (!panel) return;
    panel.style.display = open ? 'block' : 'none';
    var b = $('coop-btn'); if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function nameInput() {
    return el('input', { class: 'coop-in', value: playerName(), maxlength: '15', 'aria-label': 'Your name',
      oninput: function (ev) { store('psycho-coop-name', ev.target.value.trim()); } });
  }
  function copyButton() {
    return el('button', { class: 'ghost', text: 'Copy', onclick: function (ev) {
      var b = ev.currentTarget;
      navigator.clipboard.writeText(inviteLink()).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1500); });
    } });
  }

  function render() {
    renderPanel();
    renderCard();
    var b = $('coop-btn');
    if (b) b.textContent = state === 'idle' ? 'Co-op' : 'Co-op (' + Math.max(1, members.length) + ')';
  }

  function renderPanel() {
    if (!panel) return;
    panel.textContent = '';
    var shown = note && note !== 'left' ? note : '';
    if (state === 'idle') {
      panel.appendChild(el('h2', { text: 'Online co-op' }));
      panel.appendChild(el('p', { text: 'Play Maple Court together with up to 3 friends. You host, and get a link to send them.' }));
      panel.appendChild(el('div', { class: 'coop-row' }, [el('label', { text: 'Your name' }), nameInput()]));
      panel.appendChild(el('p', { class: 'coop-note', text: shown }));
      panel.appendChild(el('div', { class: 'coop-row' }, [el('button', { text: 'Host a co-op game', onclick: function () { connect(newCode()); } })]));
      return;
    }
    panel.appendChild(el('h2', { text: 'Co-op room ' + room }));
    if (isHost() || state !== 'playing') {
      panel.appendChild(el('div', { text: isHost() ? 'Send this link to friends:' : 'Invite link:' }));
      panel.appendChild(el('div', { class: 'coop-link' }, [el('input', { class: 'coop-in', readonly: '', value: inviteLink(),
        onfocus: function (ev) { ev.target.select(); } }), copyButton()]));
    }
    var list = el('ul', { class: 'coop-players' });
    var inGame = (engine.state === 'lobby' || engine.state === 'starting' || state === 'playing') ? engine.players : [];
    members.slice().sort(function (a, b) { return a.slot - b.slot; }).forEach(function (m) {
      var ready = inGame.indexOf(m.name) >= 0;
      list.appendChild(el('li', null, [m.name, m.slot === net.hostSlot ? el('span', { class: 'you', text: 'host' }) : null,
        m.slot === net.slot ? el('span', { class: 'you', text: 'you' }) : null,
        state !== 'playing' && engine.state === 'lobby' && !ready ? el('span', { class: 'you', text: 'joining…' }) : null]));
    });
    panel.appendChild(list);
    if (!shown && state === 'playing') shown = 'Keep this tab in front while you play: everyone waits for the slowest game.';
    panel.appendChild(el('p', { class: 'coop-note', text: shown }));
    var row = el('div', { class: 'coop-row' });
    if (isHost() && state === 'lobby' && engine.state === 'lobby') {
      var waiting = members.length > inGame.length;
      row.appendChild(el('button', { text: inGame.length > 1 ? 'Start (' + inGame.length + ' players)' : 'Start alone',
        onclick: function () { coop.command = 'start'; } }));
      if (waiting) row.appendChild(el('span', { class: 'hint', text: 'Someone is still joining.' }));
    }
    if (isHost() && state === 'room') row.appendChild(el('button', { text: 'Play again', onclick: function () { ask('host'); render(); } }));
    if (ws || state === 'playing') row.appendChild(el('button', { class: 'ghost', text: state === 'playing' ? 'Leave game' : 'Leave room', onclick: leave }));
    panel.appendChild(row);
  }

  // Start screen: a co-op card when opened from an invite link, and a
  // "Play co-op" button next to Play.
  function renderCard() {
    var ready = $('ready');
    if (!ready || engineRunning()) return;
    var card = $('coop-card');
    if (!invited) { if (card) card.remove(); return; }
    if (!card) { card = el('div', { id: 'coop-card' }); ready.insertBefore(card, ready.firstChild); }
    card.textContent = '';
    card.appendChild(el('h2', { text: 'Co-op invite' }));
    card.appendChild(el('p', { text: 'You\'re invited to play Maple Court together (room ' + invited + ').' }));
    card.appendChild(el('div', { class: 'coop-row' }, [el('label', { text: 'Your name' }), nameInput(),
      el('button', { text: 'Join game', onclick: function () { start(invited); } })]));
  }

  function start(code) {
    connect(code);
    var play = $('play');
    if (play && !engineRunning()) play.click();
    openPanel(true);
  }

  function setup() {
    var stage = $('stage'), hud = $('hud');
    if (!stage) return;
    panel = el('div', { id: 'coop-panel', role: 'dialog', 'aria-label': 'Online co-op' });
    stage.appendChild(panel);
    var btn = el('button', { id: 'coop-btn', class: 'ghost', text: 'Co-op', 'aria-expanded': 'false',
      onmousedown: function (ev) { ev.preventDefault(); },
      onclick: function (ev) { ev.currentTarget.blur(); openPanel(panel.style.display !== 'block'); } });
    if (hud) hud.insertBefore(btn, hud.firstChild); else stage.appendChild(btn);
    var play = $('play');
    if (play && !$('coop-start')) {
      play.parentNode.insertBefore(el('button', { id: 'coop-start', class: 'ghost', text: 'Play co-op',
        onclick: function () { start(newCode()); } }), play.nextSibling);
    }
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup); else setup();
})();
