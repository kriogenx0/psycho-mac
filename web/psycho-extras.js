// Psycho: page-side extras, linked into psycho.js with --post-js so they share
// scope with the Emscripten runtime (HEAPU8, Asyncify, FS, wasmMemory...).
//
//  * Save anywhere: a snapshot of the whole game (wasm memory plus the few
//    bits of runtime state that live in JS) taken between two frames, stored
//    in IndexedDB. F8 quick-saves, F9 quick-loads, and the Saves panel has
//    slots with thumbnails.
//  * Controls panel: rebind keyboard, mouse and gamepad by pressing the key
//    or button, pick the mouse mode, and apply it to the running game.
//
// The UI adds two buttons to the in-game HUD (#hud when the page has one) and
// a Controls button to the start screen.
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  var INI = (Module.psychoGameDir || '/game') + '/POSTAL.INI', DEFAULT_INI = '/defaults/POSTAL.INI';
  var SAVE_KEY = 'F8', LOAD_KEY = 'F9';
  var running = false, paused = false, gateWaiters = [];
  var $ = function (id) { return document.getElementById(id); };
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
  function sync() {
    return new Promise(function (res) { try { FS.syncfs(false, function () { res(); }); } catch (e) { res(); } });
  }
  function wasmFn(name) {
    try { var f = eval('typeof _' + name + ' === "function" ? _' + name + ' : null'); if (f) return f; } catch (e) {}
    return Module['_' + name] || null;
  }

  // ---- Running state and pausing -----------------------------------------
  // The engine hands control to the browser once per frame through
  // emscripten_sleep(). Holding the wake-up pauses the game exactly between
  // two frames, which is also the only moment a snapshot is consistent.
  var origCallMain = Module.callMain;
  Module.callMain = function (args) { running = true; showHud(); return origCallMain(args); };

  Asyncify.handleAsync = function (startAsync) {
    return Asyncify.handleSleep(async function (wakeUp) {
      var v = await startAsync();
      if (paused) await new Promise(function (r) { gateWaiters.push(r); });
      wakeUp(v);
    });
  };
  function setPaused(p) {
    paused = p;
    if (!p) { var w = gateWaiters; gateWaiters = []; w.forEach(function (r) { r(); }); }
  }
  function betweenFrames() {
    return running && Asyncify.currData && Asyncify.state === Asyncify.State.Normal &&
      Asyncify.exportCallStack.length === 0;
  }

  // ---- Snapshots ----------------------------------------------------------
  var buildId = null;
  var buildIdPromise = fetch('psycho.wasm').then(function (r) { return r.arrayBuffer(); })
    .then(function (b) { return crypto.subtle.digest('SHA-256', b); })
    .then(function (h) {
      buildId = Array.prototype.map.call(new Uint8Array(h).slice(0, 12), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
      return buildId;
    }, function () { buildId = 'unknown'; return buildId; });

  function snapshotKeys() {
    var f = wasmFn('psycho_snapshot_key'), k = [];
    for (var i = 0; i < 6; i++) k.push(f(i));
    return k;
  }
  function openStreams() {
    var out = [];
    FS.streams.forEach(function (s, fd) {
      if (!s || fd < 3 || !s.path || !s.node || !FS.isFile(s.node.mode)) return;
      out.push({ fd: fd, path: s.path, flags: s.flags, pos: s.position });
    });
    return out;
  }
  function restoreStreams(want) {
    var byFd = {};
    want.forEach(function (w) { byFd[w.fd] = w; });
    FS.streams.forEach(function (s, fd) {
      if (!s || fd < 3) return;
      var w = byFd[fd];
      if (!w || w.path !== s.path) { try { FS.close(s); } catch (e) { FS.streams[fd] = null; } }
    });
    want.forEach(function (w) {
      var cur = FS.streams[w.fd];
      if (!cur) {
        // O_CREAT | O_EXCL | O_TRUNC must not be repeated on reopen.
        cur = FS.open(w.path, w.flags & ~(64 | 128 | 512));
        if (cur.fd !== w.fd) { FS.streams[cur.fd] = null; cur.fd = w.fd; FS.streams[w.fd] = cur; }
      }
      cur.position = w.pos;
    });
  }
  function thumbnail() {
    try {
      var k = snapshotKeys(), w = k[4], h = k[5], ptr = wasmFn('psycho_frame_ptr')();
      if (!ptr || !w || !h) return null;
      var src = HEAPU8.subarray(ptr, ptr + w * h * 4);
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      var cx = c.getContext('2d'), img = cx.createImageData(w, h), d = img.data;
      for (var i = 0; i < w * h * 4; i += 4) { d[i] = src[i + 2]; d[i + 1] = src[i + 1]; d[i + 2] = src[i]; d[i + 3] = 255; }
      cx.putImageData(img, 0, 0);
      var t = document.createElement('canvas'); t.height = 120; t.width = Math.round(120 * w / h);
      t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
      return t.toDataURL('image/jpeg', 0.75);
    } catch (e) { return null; }
  }
  function capture() {
    if (!betweenFrames()) throw new Error('The game is not running.');
    var meta = {
      v: 1, build: buildId, keys: snapshotKeys(), sp: stackSave(), currData: Asyncify.currData,
      gameMs: wasmFn('psycho_game_ms')(), streams: openStreams(), when: Date.now()
    };
    return { meta: meta, mem: HEAPU8.slice(), thumb: thumbnail() };
  }
  function checkCompatible(meta) {
    if (meta.build !== buildId)
      return 'This save was made with an earlier version of the game and can\'t be loaded by this one.';
    var k = snapshotKeys();
    if (meta.keys[4] !== k[4] || meta.keys[5] !== k[5])
      return 'This save was made with the game ' + meta.keys[4] + ' pixels wide, and it is ' + k[4] +
        ' now. Change the screen shape back and restart the game to load it.';
    // The SDL window, renderer and texture: the browser's event handlers hold
    // pointers to the window's data, so these must sit at the same addresses.
    for (var i = 0; i < 3; i++) if (meta.keys[i] !== k[i])
      return 'This save doesn\'t match how the game started this time (settings may have changed). Reload the page and try again.';
    return null;
  }
  function restore(meta, mem) {
    if (!betweenFrames()) throw new Error('Start the game first.');
    var problem = checkCompatible(meta);
    if (problem) throw new Error(problem);
    // SDL's audio node calls into this session's device structure, which is
    // about to be overwritten. Silence it; psycho_after_restore() reopens the
    // device (SDL only disconnects the node, which can still fire queued events).
    var sdl2 = Module['SDL2'];
    if (sdl2 && sdl2.audio) {
      if (sdl2.audio.silenceTimer !== undefined) { clearInterval(sdl2.audio.silenceTimer); sdl2.audio.silenceTimer = undefined; }
      if (sdl2.audio.scriptProcessorNode) {
        sdl2.audio.scriptProcessorNode.onaudioprocess = null;
        try { sdl2.audio.scriptProcessorNode.disconnect(); } catch (e) {}
      }
    }
    var have = wasmMemory.buffer.byteLength;
    if (mem.length > have) { wasmMemory.grow(Math.ceil((mem.length - have) / 65536)); updateMemoryViews(); }
    HEAPU8.set(mem, 0);
    if (HEAPU8.length > mem.length) HEAPU8.fill(0, mem.length);
    stackRestore(meta.sp);
    Asyncify.currData = meta.currData;
    restoreStreams(meta.streams);
    wasmFn('psycho_after_restore')(meta.gameMs);
  }

  // ---- Save storage (IndexedDB, separate from the game's file system) ---
  var dbp = null;
  function db() {
    if (!dbp) dbp = new Promise(function (res, rej) {
      var r = indexedDB.open(Module.psychoEdition === 'postal' ? 'psycho-saves-postal' : 'psycho-saves', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('slots', { keyPath: 'slot' }); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }
  function tx(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction('slots', mode), st = t.objectStore('slots'), out;
        var r = fn(st);
        if (r) r.onsuccess = function () { out = r.result; };
        t.oncomplete = function () { res(out); };
        t.onerror = t.onabort = function () { rej(t.error || new Error('Storage error')); };
      });
    });
  }
  function listSaves() {
    return tx('readonly', function (st) { return st.getAll(); }).then(function (all) {
      var map = {};
      (all || []).forEach(function (s) { delete s.data; map[s.slot] = s; });
      return map;
    });
  }
  function gzip(u8) {
    return new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
  }
  function gunzip(blob) {
    return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      .then(function (b) { return new Uint8Array(b); });
  }
  var busy = false;
  // Snapshots can't work in an online co-op game (web/psycho-coop.js): the
  // other players' games carry on without this one.
  function coopBlocks(opts) {
    if (!Module.psychoCoopActive) return false;
    if (!opts.quiet) toast('Saving and loading are off during online co-op.', true);
    return true;
  }
  function saveTo(slot, opts) {
    opts = opts || {};
    if (busy || coopBlocks(opts)) return Promise.resolve(false);
    var snap;
    try { snap = capture(); } catch (e) { if (!opts.quiet) toast(e.message, true); return Promise.resolve(false); }
    busy = true;
    if (!opts.quiet) toast('Saving…');
    return buildIdPromise.then(function () {
      snap.meta.build = buildId;
      return gzip(snap.mem);
    }).then(function (blob) {
      snap.mem = null;
      return tx('readwrite', function (st) {
        return st.put({ slot: slot, when: snap.meta.when, thumb: snap.thumb, size: blob.size, meta: snap.meta, data: blob });
      });
    }).then(function () {
      if (!opts.quiet) toast(slot === 'quick' ? 'Quick saved. ' + LOAD_KEY + ' loads it.' : 'Saved to ' + slotName(slot) + '.');
      refreshSaves();
      return true;
    }, function (e) {
      if (!opts.quiet) toast('Could not save: ' + (e && e.message || e) + '. The browser may be out of storage space.', true);
      return false;
    }).then(function (ok) { busy = false; return ok; });
  }
  function loadFrom(slot, opts) {
    opts = opts || {};
    if (busy || coopBlocks(opts)) return Promise.resolve(false);
    if (!running) { toast('Start the game first, then load.', true); return Promise.resolve(false); }
    busy = true;
    if (!opts.quiet) toast('Loading…');
    return Promise.all([buildIdPromise, tx('readonly', function (st) { return st.get(slot); })]).then(function (r) {
      var rec = r[1];
      if (!rec) throw new Error(slot === 'quick' ? 'No quick save yet. ' + SAVE_KEY + ' makes one.' : 'That slot is empty.');
      var problem = checkCompatible(rec.meta);
      if (problem) throw new Error(problem);
      return (rec.raw ? rec.data.arrayBuffer().then(function (b) { return new Uint8Array(b); }) : gunzip(rec.data)).then(function (mem) {
        restore(rec.meta, mem);
        closeModal();
        toast(opts.done || 'Loaded ' + slotName(slot) + '.');
        focusGame();
        return true;
      });
    }).catch(function (e) { toast((opts.failPrefix || '') + (e && e.message || String(e)), true); return false; })
      .then(function (ok) { busy = false; return ok; });
  }
  function deleteSlot(slot) {
    return tx('readwrite', function (st) { return st.delete(slot); }).then(refreshSaves);
  }
  function slotName(slot) { return slot === 'quick' ? 'the quick save' : slot === AUTO ? 'the autosave' : 'slot ' + slot; }

  // ---- Autosave and resume -------------------------------------------------
  // The game is saved to the 'auto' slot every AUTO_EVERY ms of play, when the
  // tab is hidden, and (uncompressed, since there is no time to compress) as
  // the page unloads. Opening the page again resumes it, so a refresh lands
  // back where you were.
  var AUTO = 'auto', AUTO_EVERY = 15000;
  var autoReady = false, lastAuto = 0, reloading = false;
  function autoSave() {
    if (!autoReady || !running || busy || paused || !betweenFrames()) return;
    lastAuto = Date.now();
    saveTo(AUTO, { quiet: true });
  }
  setInterval(function () {
    if (!document.hidden && Date.now() - lastAuto >= AUTO_EVERY) autoSave();
  }, 5000);
  document.addEventListener('visibilitychange', function () { if (document.hidden) autoSave(); });
  window.addEventListener('pagehide', function () {
    if (!autoReady || !running || !betweenFrames() || !buildId || !dbp || Module.psychoCoopActive) return;
    try {
      var snap = capture();
      snap.meta.build = buildId;
      var blob = new Blob([snap.mem]);
      snap.mem = null;
      dbp.then(function (d) {
        d.transaction('slots', 'readwrite').objectStore('slots').put({ slot: AUTO, when: snap.meta.when, thumb: snap.thumb,
          size: blob.size, meta: snap.meta, data: blob, raw: true });
      });
    } catch (e) {}
  });

  // On page load: if there is a compatible autosave, start the game by itself
  // and restore it as soon as the engine has set up its window and audio.
  function resumeOnLoad() {
    if (/[?&]room=/.test(location.search)) { autoReady = true; return; }   // Joining a co-op game.
    Promise.all([buildIdPromise, tx('readonly', function (st) { return st.get(AUTO); }).catch(function () { return null; })]).then(function (r) {
      var rec = r[1];
      if (!rec || !rec.meta || rec.meta.build !== buildId) { autoReady = true; return; }
      var tries = 0;
      (function waitReady() {
        var play = $('play'), ready = $('ready');
        if (!play || !ready || ready.style.display === 'none' || $('loader').style.display === 'none') {
          if (running) { autoReady = true; return; }   // Started by hand meanwhile.
          if (++tries < 600) setTimeout(waitReady, 100); else autoReady = true;
          return;
        }
        var st = $('status'); if (st) st.textContent = 'Resuming where you left off…';
        cover(true);
        play.click();
        var t0 = Date.now();
        (function waitEngine() {
          var sdl2 = Module['SDL2'];
          var up = betweenFrames() && sdl2 && sdl2.audio && snapshotKeys()[3] && Date.now() - t0 > 1000;
          if (!up) { if (Date.now() - t0 < 30000) setTimeout(waitEngine, 50); else { cover(false); autoReady = true; } return; }
          loadFrom(AUTO, { quiet: true, done: 'Resumed where you left off.', failPrefix: 'Couldn\'t resume: ' }).then(function () {
            cover(false); autoReady = true; lastAuto = Date.now();
          });
        })();
      })();
    });
  }
  function cover(on) {
    var c = $('psx-cover');
    if (on && !c) {
      c = el('div', { id: 'psx-cover', text: 'Resuming where you left off…' });
      ($('stage') || document.body).appendChild(c);
    } else if (!on && c) c.remove();
  }

  // ---- Styles and shared UI ----------------------------------------------
  document.head.appendChild(el('style', { text: [
    '#psx-hud{position:absolute;left:8px;top:8px;display:flex;gap:6px;opacity:.35;transition:opacity .2s;z-index:5}',
    '#psx-hud:hover,#psx-hud:focus-within{opacity:1}',
    '.psx-hudbtn{padding:4px 10px!important;font-size:12px!important;background:rgba(11,11,12,.7)!important}',
    '#psx-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:rgba(22,22,24,.95);color:#e8e6e3;',
    ' border:1px solid #2a2a2e;border-radius:8px;padding:8px 14px;font:14px/1.4 system-ui,sans-serif;z-index:30;',
    ' max-width:min(90vw,560px);pointer-events:none;opacity:0;transition:opacity .2s}',
    '#psx-toast.show{opacity:1}#psx-toast.err{border-color:#c8102e}',
    '#psx-modal{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;z-index:20;padding:16px}',
    '#psx-modal .box{background:#161618;color:#e8e6e3;border:1px solid #2a2a2e;border-radius:10px;width:min(100%,720px);',
    ' max-height:calc(100vh - 32px);overflow:auto;padding:18px 20px;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}',
    '#psx-modal h2{margin:0 0 4px;font-size:18px}#psx-modal .sub{color:#9a968f;margin:0 0 14px;font-size:13px}',
    '#psx-modal h3{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#9a968f;margin:18px 0 8px;font-weight:600}',
    '#psx-modal button{font:inherit;font-weight:600;color:#fff;background:#c8102e;border:0;border-radius:6px;padding:7px 14px;cursor:pointer}',
    '#psx-modal button.ghost{background:transparent;color:#e8e6e3;border:1px solid #2a2a2e;font-weight:500}',
    '#psx-modal button:disabled{opacity:.4;cursor:default}',
    '#psx-modal .foot{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:16px}',
    '.psx-slot{display:flex;gap:12px;align-items:center;padding:8px 0;border-top:1px solid #2a2a2e}',
    '.psx-slot .th{width:120px;height:90px;flex:none;background:#000 center/cover no-repeat;border-radius:4px;border:1px solid #2a2a2e}',
    '.psx-slot .info{flex:1;min-width:0}.psx-slot .name{font-weight:600}.psx-slot .when{color:#9a968f;font-size:13px}',
    '.psx-slot .act{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}',
    '.psx-seg{display:inline-flex;border:1px solid #2a2a2e;border-radius:6px;overflow:hidden;flex-wrap:wrap}',
    '.psx-seg button{background:transparent!important;border-radius:0!important;font-weight:500!important;padding:6px 11px!important}',
    '.psx-seg button+button{border-left:1px solid #2a2a2e!important}.psx-seg button[aria-pressed=true]{background:#c8102e!important}',
    '.psx-opt{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:0 0 6px}.psx-opt>span{width:90px;color:#9a968f}',
    '.psx-hint{color:#9a968f;font-size:13px;margin:4px 0 0}',
    'table.psx-binds{width:100%;border-collapse:collapse}',
    'table.psx-binds th{text-align:left;color:#9a968f;font-weight:500;font-size:12px;padding:4px 6px}',
    'table.psx-binds td{padding:3px 6px;border-top:1px solid #222225}',
    'table.psx-binds td.lbl{white-space:nowrap}',
    'table.psx-binds button.bind{width:100%;min-width:90px;background:#0f0f11!important;border:1px solid #2a2a2e!important;',
    ' font-weight:500!important;padding:4px 8px!important;text-align:left;color:#e8e6e3}',
    'table.psx-binds button.bind.none{color:#5d5a55}',
    'table.psx-binds button.bind.listen{border-color:#c8102e!important;color:#fff;background:#2a0a10!important}',
    '#psx-status{min-height:1.4em;color:#9a968f;font-size:13px;margin-top:8px}',
    '#psx-cover{position:absolute;inset:0;background:#000;color:#9a968f;display:flex;align-items:center;justify-content:center;',
    ' font:15px/1.5 system-ui,sans-serif;z-index:15}'
  ].join('\n') }));

  var toastTimer = null;
  function toast(msg, err) {
    var t = $('psx-toast');
    if (!t) { t = el('div', { id: 'psx-toast' }); document.body.appendChild(t); }
    t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = ''; }, err ? 6000 : 2500);
  }
  function focusGame() { var c = $('canvas'); if (c && running) c.focus(); }

  var modalCleanup = null;
  function openModal(box, onClose) {
    closeModal();
    var m = el('div', { id: 'psx-modal', onmousedown: function (ev) { if (ev.target === m) closeModal(); } }, [box]);
    ($('stage') && running ? $('stage') : document.body).appendChild(m);
    modalCleanup = onClose || null;
    if (running) setPaused(true);
  }
  function closeModal() {
    var m = $('psx-modal');
    if (!m) return;
    if (modalCleanup) { try { modalCleanup(); } catch (e) {} modalCleanup = null; }
    m.remove();
    setPaused(false);
    focusGame();
  }

  // ---- Saves panel --------------------------------------------------------
  var SLOTS = ['auto', 'quick', 1, 2, 3, 4, 5, 6];
  var savesBox = null;
  function fmtWhen(t) {
    var d = new Date(t);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' +
      d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  function openSaves() {
    savesBox = el('div', { class: 'box' }, [
      el('h2', { text: 'Saves' }),
      el('p', { class: 'sub', text: 'Saves capture the exact moment, anywhere in a level. ' + SAVE_KEY +
        ' quick-saves and ' + LOAD_KEY + ' quick-loads while you play. The game is paused while this is open.' }),
      el('div', { id: 'psx-slots' }),
      el('p', { class: 'psx-hint', text: 'Saves are kept in this browser. A game update can make older saves unloadable; ' +
        'the game\'s own Save Game menu (start of level) still works across updates.' }),
      el('div', { class: 'foot' }, [el('button', { class: 'ghost', text: 'Close', onclick: closeModal })])
    ]);
    openModal(savesBox, function () { savesBox = null; });
    refreshSaves();
  }
  function refreshSaves() {
    if (!savesBox) return;
    listSaves().then(function (map) {
      var list = $('psx-slots'); if (!list) return;
      list.innerHTML = '';
      SLOTS.forEach(function (slot) {
        var s = map[slot];
        var problem = s ? checkCompatibleSafe(s.meta) : null;
        list.appendChild(el('div', { class: 'psx-slot' }, [
          el('div', { class: 'th', style: s && s.thumb ? 'background-image:url(' + s.thumb + ')' : '' }),
          el('div', { class: 'info' }, [
            el('div', { class: 'name', text: slot === 'auto' ? 'Autosave (every 15 seconds and when you leave)' : slot === 'quick' ? 'Quick save (' + SAVE_KEY + ' / ' + LOAD_KEY + ')' : 'Slot ' + slot }),
            el('div', { class: 'when', text: s ? fmtWhen(s.when) + ' · ' + Math.round(s.size / 1048576) + ' MB' + (problem ? ' · can\'t load in this version' : '') : 'Empty' })
          ]),
          el('div', { class: 'act' }, [
            slot === 'quick' || slot === 'auto' ? null : el('button', { class: 'ghost', text: 'Save here', onclick: function () { saveTo(slot); } }),
            s ? el('button', { text: 'Load', onclick: function () { loadFrom(slot); } }) : null,
            s ? el('button', { class: 'ghost', text: 'Delete', onclick: function () { deleteSlot(slot); } }) : null
          ])
        ]));
      });
    }, function () {
      var list = $('psx-slots'); if (list) list.textContent = 'Browser storage is unavailable, so saves can\'t be kept.';
    });
  }
  function checkCompatibleSafe(meta) { try { return running ? checkCompatible(meta) : (meta.build !== buildId ? 'old' : null); } catch (e) { return null; } }

  // ---- Controls panel -----------------------------------------------------
  var ACTIONS = [
    ['Moving', [['Up', 'Move up'], ['Down', 'Move down'], ['MoveLeft', 'Move left'], ['MoveRight', 'Move right'], ['Run1', 'Walk (hold)'], ['Run2', 'Walk, second key']]],
    ['Shooting', [['Fire', 'Fire'], ['Fire2', 'Fire, second key'], ['FireUp', 'Shoot up'], ['FireDown', 'Shoot down'], ['FireLeft', 'Shoot left'], ['FireRight', 'Shoot right']]],
    ['Actions', [['Duck', 'Duck'], ['Rejuvenate', 'Use health'], ['Execute', 'Execute'], ['Suicide', 'Suicide'], ['NextWeapon', 'Next weapon'], ['PrevWeapon', 'Previous weapon']]],
    ['Weapons', [['NoWeapon', 'Holster'], ['MachineGun', 'Machine gun'], ['Shotgun', 'Shotgun'], ['SprayCannon', 'Spray cannon'], ['Grenades', 'Grenades'], ['Missiles', 'Missiles'], ['Heatseekers', 'Heat-seekers'], ['Molotovs', 'Molotovs'], ['Napalm', 'Napalm'], ['Flamer', 'Flamethrower'], ['Mines', 'Mines']]],
    ['Classic (tank) controls', [['Forward', 'Forward'], ['Backward', 'Backward'], ['Left', 'Turn left'], ['Right', 'Turn right'], ['Strafe1', 'Strafe (hold)'], ['StrafeLeft', 'Strafe left'], ['StrafeRight', 'Strafe right']]]
  ];
  var CODE_TO_KEY = {
    Space: 'Space', Enter: 'Enter', NumpadEnter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Insert: 'Insert', Delete: 'Delete',
    Home: 'Home', End: 'End', PageUp: 'Page Up', PageDown: 'Page Down', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up',
    ArrowDown: 'Down', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Control', ControlRight: 'Control', AltLeft: 'Alt',
    AltRight: 'Alt', MetaLeft: 'System', MetaRight: 'System', CapsLock: 'Capital', Pause: 'Pause', Comma: 'Comma', Period: 'Period',
    Slash: 'Slash', Semicolon: 'Semicolon', Quote: 'Right Quote', Backquote: 'Left Quote', BracketLeft: 'Left Bracket',
    BracketRight: 'Right Bracket', Backslash: 'Back Slash', Minus: 'Minus', Equal: 'Equals', NumpadMultiply: 'Numpad *',
    NumpadAdd: 'Numpad +', NumpadSubtract: 'Numpad -', NumpadDecimal: 'Numpad .', NumpadDivide: 'Numpad /'
  };
  function keyName(code) {
    if (CODE_TO_KEY[code]) return CODE_TO_KEY[code];
    var m;
    if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
    if ((m = /^Digit([0-9])$/.exec(code))) return m[1];
    if ((m = /^Numpad([0-9])$/.exec(code))) return 'Numpad ' + m[1];
    if ((m = /^F([0-9]{1,2})$/.exec(code)) && +m[1] <= 12) return code;
    return null;
  }
  var KEY_LABEL = { 'Left': 'Left arrow', 'Right': 'Right arrow', 'Up': 'Up arrow', 'Down': 'Down arrow',
    'Left Quote': '` (backtick)', 'Right Quote': '\' (quote)', 'Left Bracket': '[', 'Right Bracket': ']', 'Back Slash': '\\',
    'Control': 'Ctrl', 'Capital': 'Caps Lock', 'System': 'Cmd / Win', 'Comma': ',', 'Period': '.', 'Slash': '/',
    'Semicolon': ';', 'Minus': '-', 'Equals': '=' };
  var MOUSE_BUTTONS = ['Left', 'Middle', 'Right', 'Button 4', 'Button 5'];
  var MOUSE_LABEL = { Left: 'Left button', Right: 'Right button', Middle: 'Middle button', 'Wheel Up': 'Wheel up', 'Wheel Down': 'Wheel down' };
  var PAD_BUTTONS = { 0: 'A', 1: 'B', 2: 'X', 3: 'Y', 4: 'LB', 5: 'RB', 6: 'LT', 7: 'RT', 8: 'Back', 9: 'Start', 10: 'LS', 11: 'RS', 12: 'Up', 13: 'Down', 14: 'Left', 15: 'Right', 16: 'Guide' };
  var PAD_LABEL = { LS: 'Left stick click', RS: 'Right stick click', Up: 'D-pad up', Down: 'D-pad down', Left: 'D-pad left', Right: 'D-pad right' };
  var SECTION = { key: 'Keys', mouse: 'Mouse', pad: 'Joystick' };

  // Minimal INI editing that keeps the file's other lines and order.
  function readIni(path) {
    try { return FS.readFile(path, { encoding: 'utf8' }).split(/\r?\n/); } catch (e) { return null; }
  }
  function iniGet(lines, sec, key) {
    var cur = null;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim(), m = /^\[(.+)\]$/.exec(l);
      if (m) { cur = m[1]; continue; }
      if (cur && cur.toLowerCase() === sec.toLowerCase()) {
        var eq = l.indexOf('=');
        if (eq > 0 && l.slice(0, eq).trim().toLowerCase() === key.toLowerCase()) return l.slice(eq + 1).trim();
      }
    }
    return null;
  }
  function iniSet(lines, sec, key, val) {
    var cur = null, secEnd = -1;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim(), m = /^\[(.+)\]$/.exec(l);
      if (m) { if (secEnd >= 0 && cur && cur.toLowerCase() === sec.toLowerCase()) break; cur = m[1]; if (cur.toLowerCase() === sec.toLowerCase()) secEnd = i + 1; continue; }
      if (cur && cur.toLowerCase() === sec.toLowerCase()) {
        if (l) secEnd = i + 1;
        var eq = l.indexOf('=');
        if (eq > 0 && l.slice(0, eq).trim().toLowerCase() === key.toLowerCase()) { lines[i] = key + ' = ' + val; return; }
      }
    }
    if (secEnd < 0) { if (lines.length && lines[lines.length - 1].trim()) lines.push(''); lines.push('[' + sec + ']'); secEnd = lines.length; }
    lines.splice(secEnd, 0, key + ' = ' + val);
  }

  var ctl = null;   // Controls panel state while open.
  function openControls() {
    var lines = readIni(INI) || readIni(DEFAULT_INI);
    if (!lines) { toast('The game files aren\'t loaded yet.', true); return; }
    ctl = { lines: lines, listen: null, raf: 0 };
    var box = el('div', { class: 'box' }, [
      el('h2', { text: 'Controls' }),
      el('p', { class: 'sub', text: 'Click a box, then press the key or button you want. Backspace clears it, Esc cancels. ' +
        'Changes apply right away' + (running ? ' (the game is paused while this is open).' : '.') }),
      el('h3', { text: 'Mouse' }),
      el('div', { class: 'psx-opt' }, [el('span', { text: 'Mode' }), segmented('mouse', [['aim', 'Aim at cursor'], ['steer', 'Steer (classic)'], ['off', 'Off']])]),
      el('p', { class: 'psx-hint', id: 'psx-mousehint' }),
      el('h3', { text: 'Gamepad' }),
      el('div', { class: 'psx-opt' }, [el('span', { text: 'Gamepad' }), segmented('pad', [['on', 'On'], ['off', 'Off']])]),
      el('p', { class: 'psx-hint', id: 'psx-padhint' }),
      el('div', { id: 'psx-binds' }),
      el('div', { id: 'psx-status' }),
      el('div', { class: 'foot' }, [
        el('button', { class: 'ghost', text: 'Reset to defaults', onclick: resetControls }),
        el('button', { text: 'Done', onclick: closeModal })
      ])
    ]);
    openModal(box, function () { stopListening(); cancelAnimationFrame(ctl.raf); ctl = null; });
    renderControls();
    padStatusLoop();
  }
  function segmented(key, opts) {
    return el('div', { class: 'psx-seg', 'data-key': key }, opts.map(function (o) {
      return el('button', { 'data-v': o[0], text: o[1], onclick: function () { setOption(key, o[0]); } });
    }));
  }
  function currentOption(key) {
    var L = ctl.lines;
    if (key === 'mouse') {
      if (+iniGet(L, 'Input', 'UseMouse') === 0) return 'off';
      var nm = iniGet(L, 'Input', 'UseNewMouse');
      return nm === null || +nm !== 0 ? 'aim' : 'steer';
    }
    return +iniGet(L, 'Input', 'UseJoystick') === 0 ? 'off' : 'on';
  }
  function setOption(key, v) {
    if (key === 'mouse') {
      iniSet(ctl.lines, 'Input', 'UseMouse', v === 'off' ? 0 : 1);
      iniSet(ctl.lines, 'Input', 'UseNewMouse', v === 'aim' ? 1 : 0);
    } else iniSet(ctl.lines, 'Input', 'UseJoystick', v === 'on' ? 1 : 0);
    applyControls();
    renderControls();
  }
  function renderControls() {
    if (!ctl) return;
    document.querySelectorAll('#psx-modal .psx-seg').forEach(function (seg) {
      var v = currentOption(seg.dataset.key);
      Array.prototype.forEach.call(seg.children, function (b) { b.setAttribute('aria-pressed', String(b.dataset.v === v)); });
    });
    var mh = { aim: 'The player turns to face the cursor; move with the movement keys. Left click fires.',
      steer: 'Mouse left and right turns, up and down walks. Click the game to lock the mouse, Esc releases it. Left click fires.',
      off: 'Keyboard and gamepad only.' }[currentOption('mouse')];
    $('psx-mousehint').textContent = mh;
    var wrap = $('psx-binds'); wrap.innerHTML = '';
    ACTIONS.forEach(function (group) {
      wrap.appendChild(el('h3', { text: group[0] }));
      var tb = el('table', { class: 'psx-binds' }, [el('tr', null, [el('th', { text: '' }), el('th', { text: 'Keyboard' }), el('th', { text: 'Mouse' }), el('th', { text: 'Gamepad' })])]);
      group[1].forEach(function (a) {
        tb.appendChild(el('tr', null, [el('td', { class: 'lbl', text: a[1] }),
          el('td', null, [bindButton(a[0], 'key')]), el('td', null, [bindButton(a[0], 'mouse')]), el('td', null, [bindButton(a[0], 'pad')])]));
      });
      wrap.appendChild(tb);
    });
  }
  function bindValue(action, kind) { return iniGet(ctl.lines, SECTION[kind], action) || 'None'; }
  function bindLabel(v, kind) {
    if (!v || v === 'None') return '—';
    return (kind === 'key' ? KEY_LABEL : kind === 'mouse' ? MOUSE_LABEL : PAD_LABEL)[v] || v;
  }
  function bindButton(action, kind) {
    var v = bindValue(action, kind);
    var listening = ctl.listen && ctl.listen.action === action && ctl.listen.kind === kind;
    var b = el('button', { class: 'bind' + (v === 'None' ? ' none' : '') + (listening ? ' listen' : ''),
      text: listening ? { key: 'Press a key…', mouse: 'Click a button or scroll…', pad: 'Press a gamepad button…' }[kind] : bindLabel(v, kind) });
    b.addEventListener(kind === 'mouse' && listening ? 'mousedown' : 'click', function (ev) {
      if (kind === 'mouse' && listening) { ev.preventDefault(); finishBind(MOUSE_BUTTONS[ev.button] || null); return; }
      startListening(action, kind);
    });
    if (kind === 'mouse' && listening) {
      b.addEventListener('wheel', function (ev) { ev.preventDefault(); finishBind(ev.deltaY < 0 ? 'Wheel Up' : 'Wheel Down'); }, { passive: false });
      b.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    }
    return b;
  }
  function startListening(action, kind) {
    stopListening();
    ctl.listen = { action: action, kind: kind };
    status('');
    if (kind === 'pad') {
      ctl.listen.prev = padButtons();
      (function poll() {
        if (!ctl || !ctl.listen || ctl.listen.kind !== 'pad') return;
        var now = padButtons();
        for (var i in now) if (now[i] && !ctl.listen.prev[i] && PAD_BUTTONS[i]) { finishBind(PAD_BUTTONS[i]); return; }
        ctl.listen.prev = now;
        ctl.listen.raf = requestAnimationFrame(poll);
      })();
    }
    renderControls();
  }
  function stopListening() {
    if (ctl && ctl.listen) { cancelAnimationFrame(ctl.listen.raf || 0); ctl.listen = null; }
  }
  function padButtons() {
    var out = {}, pads = navigator.getGamepads ? navigator.getGamepads() : [];
    Array.prototype.forEach.call(pads || [], function (p) {
      if (p) p.buttons.forEach(function (b, i) { if (b.pressed) out[i] = true; });
    });
    return out;
  }
  function finishBind(value) {
    if (!ctl || !ctl.listen) return;
    var a = ctl.listen.action, kind = ctl.listen.kind, sec = SECTION[kind];
    stopListening();
    if (value === null) { renderControls(); return; }
    var msg = '';
    if (value !== 'None') {
      // One action per key: take the key off any other action.
      ACTIONS.forEach(function (g) { g[1].forEach(function (o) {
        if (o[0] !== a && bindValue(o[0], kind) === value) { iniSet(ctl.lines, sec, o[0], 'None'); msg = bindLabel(value, kind) + ' was on ' + o[1] + '; it now does ' + labelOf(a) + ' only.'; }
      }); });
    }
    iniSet(ctl.lines, sec, a, value);
    if (kind === 'key' && value === 'Control') msg = (msg ? msg + ' ' : '') + 'Careful: Ctrl plus W closes the browser tab, and the page can\'t stop that.';
    if (kind === 'key' && (value === SAVE_KEY || value === LOAD_KEY)) msg = (msg ? msg + ' ' : '') + value + ' is the quick ' + (value === SAVE_KEY ? 'save' : 'load') + ' key, so the game won\'t see it.';
    applyControls();
    renderControls();
    status(msg);
  }
  function labelOf(action) { var r = action; ACTIONS.forEach(function (g) { g[1].forEach(function (o) { if (o[0] === action) r = o[1]; }); }); return r; }
  function status(t) { var s = $('psx-status'); if (s) s.textContent = t; }
  function resetControls() {
    var d = readIni(DEFAULT_INI);
    if (!d || !ctl) return;
    ['Keys', 'Mouse', 'Joystick'].forEach(function (sec) {
      ACTIONS.forEach(function (g) { g[1].forEach(function (o) { iniSet(ctl.lines, sec, o[0], iniGet(d, sec, o[0]) || 'None'); }); });
    });
    iniSet(ctl.lines, 'Input', 'UseMouse', 1);
    iniSet(ctl.lines, 'Input', 'UseNewMouse', 1);
    iniSet(ctl.lines, 'Input', 'UseJoystick', 1);
    applyControls();
    renderControls();
    status('Controls reset to the defaults.');
  }
  function applyControls() {
    try { FS.writeFile(INI, ctl.lines.join('\n')); } catch (e) { status('Could not save the settings: ' + e); return; }
    if (running) { var f = wasmFn('psycho_reload_input'); if (f) f(); }
    sync();
  }
  function padStatusLoop() {
    if (!ctl) return;
    var pads = Array.prototype.filter.call(navigator.getGamepads ? navigator.getGamepads() : [], Boolean);
    var h = $('psx-padhint');
    if (h) h.textContent = pads.length
      ? 'Connected: ' + pads[0].id.replace(/\s*\(.*$/, '') + '. Left stick moves, right stick aims and fires, LB/RB switch weapons, Start opens the menu.'
      : 'No gamepad found. Connect one and press any button on it so the browser shows it to the game.';
    ctl.raf = requestAnimationFrame(function () { setTimeout(padStatusLoop, 500); });
  }

  // ---- Keyboard: hotkeys, and keeping panel keys away from the game -------
  // Registered before the game starts, so it runs ahead of SDL's own handler.
  function onKey(ev) {
    if (ctl && ctl.listen && ctl.listen.kind === 'key') {
      ev.preventDefault(); ev.stopImmediatePropagation();
      if (ev.type !== 'keydown' || ev.repeat) return;
      if (ev.code === 'Escape') { stopListening(); renderControls(); return; }
      if (ev.code === 'Backspace' || ev.code === 'Delete') { finishBind('None'); return; }
      var k = keyName(ev.code);
      if (!k) { status('That key can\'t be used by the game.'); return; }
      finishBind(k);
      return;
    }
    if ($('psx-modal')) {
      if (ev.type === 'keydown' && ev.code === 'Escape') closeModal();
      // Keep keys pressed in the panel from reaching the (paused) game. This
      // stops propagation only, so buttons still respond to Enter and Space.
      ev.stopImmediatePropagation();
      if (ev.code === 'Escape') ev.preventDefault();
      return;
    }
    // Ctrl/Cmd+R: save first, then reload, so the refresh resumes right here.
    if (running && ev.code === 'KeyR' && (ev.ctrlKey || ev.metaKey) && !ev.altKey) {
      ev.preventDefault(); ev.stopImmediatePropagation();
      if (ev.type !== 'keydown' || ev.repeat || reloading) return;
      reloading = true;
      toast('Saving your place…');
      var go = function () { location.reload(); };
      var waitIdle = function () { if (busy) setTimeout(waitIdle, 100); else { autoReady = true; saveTo(AUTO, { quiet: true }).then(go, go); } };
      waitIdle();
      return;
    }
    if (!running || (ev.code !== SAVE_KEY && ev.code !== LOAD_KEY)) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    if (ev.type !== 'keydown' || ev.repeat) return;
    if (ev.code === SAVE_KEY) saveTo('quick'); else loadFrom('quick');
  }
  ['keydown', 'keyup', 'keypress'].forEach(function (t) { window.addEventListener(t, onKey, true); });

  // ---- Buttons ------------------------------------------------------------
  function hudButton(text, fn) {
    return el('button', { class: 'ghost psx-hudbtn', text: text,
      onmousedown: function (ev) { ev.preventDefault(); }, onclick: function (ev) { ev.currentTarget.blur(); fn(); } });
  }
  function showHud() {
    if ($('psx-saves-btn')) return;
    var saves = hudButton('Saves', openSaves), controls = hudButton('Controls', openControls);
    saves.id = 'psx-saves-btn';
    var hud = $('hud');
    if (hud) { hud.insertBefore(controls, hud.firstChild); hud.insertBefore(saves, hud.firstChild); }
    else if ($('stage')) $('stage').appendChild(el('div', { id: 'psx-hud' }, [saves, controls]));
  }
  function addStartButton() {
    var play = $('play');
    if (!play || $('psx-controls-start')) return;
    var b = el('button', { id: 'psx-controls-start', class: 'ghost', text: 'Controls', onclick: openControls });
    var links = $('start-links');   // Start page's small text links, when the page has them.
    if (links) links.insertBefore(b, links.firstChild); else play.parentNode.insertBefore(b, play.nextSibling);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addStartButton); else addStartButton();
  resumeOnLoad();

  Module.psycho = { saveTo: saveTo, loadFrom: loadFrom, openSaves: openSaves, openControls: openControls, setPaused: setPaused };
})();
