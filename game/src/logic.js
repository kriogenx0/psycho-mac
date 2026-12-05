// The classic enemy "brain": logic tables (logtab.h, aivars.cpp) and the
// bouy navigation network (navnet.cpp, bouy.cpp).

// --- Logic tables ------------------------------------------------------------
// A table is a header "IN1 IN2 ... -> OUT" and rows of values; '*' matches
// anything, '!x' matches anything but x. The first row whose inputs all match
// sets the outputs (CLogTab::Evaluate).

const VARS = {
  // name: [value strings, getter]
  DUDE_HEALTH: [['dead', 'low', 'med', 'high'], (p) => {
    const d = p.game.nearestDude(p);
    if (!d) return 0;
    const h = d.hp;
    return h > 80 ? 3 : h > 40 ? 2 : 1;
  }],
  TARGET_DIST: [['VeryClose', 'Close', 'Medium', 'Far', 'OffScreen'], (p) => {
    const d2 = p.sqDistanceToDude();
    if (d2 > 800 * 800) return 4;
    if (d2 > 400 * 400) return 3;
    if (d2 > 180 * 180) return 2;
    if (d2 > 80 * 80) return 1;
    return 0;
  }],
  RECENTLY_SHOT: [['false', 'true'], (p) => (p.game.time < p.shotTimeout ? 1 : 0)],
  RECENTLY_STUCK: [['false', 'true'], (p) => (p.game.time < p.stuckTimeout ? 1 : 0)],
  IS_PANIC: [['false', 'true'], (p) => (p.panic ? 1 : 0)],
  HELPCALL: [['false', 'true'], (p) => (p.lastHelpCall > 0 && p.game.time < p.lastHelpCall + 3000 ? 1 : 0)],
  MY_HEALTH: [['low', 'med', 'high'], (p) => Math.min(2, Math.floor(p.hp / 34))],
  GET_ACTION: [null, (p) => p.action],
  // Pylons nearby (CDoofus::Logic_PylonDetect) and whether the dude has
  // stepped into the trigger area of the one he's using.
  POPOUT_AVAIL: [['false', 'true'], (p) => (p.pylonDetect() === 'popout' ? 1 : 0)],
  RUNSHOOT_AVAIL: [['false', 'true'], (p) => (p.pylonDetect() === 'runshoot' ? 1 : 0)],
  SAFETY_AVAIL: [['false', 'true'], (p) => (p.pylonDetect() === 'safety' ? 1 : 0)],
  PYLON_AVAIL: [['none', 'popout', 'runshoot', 'safety'], (p) => ({ popout: 1, runshoot: 2, safety: 3 })[p.pylonDetect()] || 0],
  IS_TRIGGERED: [['false', 'true'], (p) => (p.pylonStart && p.pylonStart.triggered() ? 1 : 0)],
  USER1: [['default', 'active'], (p) => p.user1 || 0],
};

export const ACTIONS = ['Guard', 'Advance', 'Retreat', 'Engage', 'Popout', 'Run&Shoot', 'Hide',
  'Advance-Hold', 'Walk', 'Panic', 'March', 'Madness', 'Help'];
export const A = Object.fromEntries(ACTIONS.map((n, i) => [n.replace(/[^A-Za-z]/g, ''), i]));

const SETTERS = {
  SET_ACTION: (p, v) => { p.suggested = v; },
  USER1: (p, v) => { p.user1 = v; },
  RECENTLY_STUCK: (p, v) => { p.stuckTimeout = v ? p.game.time + 5000 : p.game.time; },
};

function valueIndex(name, s) {
  if (name === 'SET_ACTION' || name === 'GET_ACTION') {
    const i = ACTIONS.findIndex(a => a.toLowerCase() === s.toLowerCase());
    return i >= 0 ? i : parseInt(s, 10) || 0;
  }
  const strs = VARS[name] && VARS[name][0];
  if (strs) {
    const i = strs.findIndex(a => a.toLowerCase() === s.toLowerCase());
    if (i >= 0) return i;
  }
  return parseInt(s, 10) || 0;
}

export class LogicTable {
  constructor(rows) {
    const head = rows[0].split(/\s+/);
    const arrow = head.indexOf('->');
    this.ins = head.slice(0, arrow);
    this.outs = head.slice(arrow + 1);
    this.rows = rows.slice(1).map((r) => {
      const cells = r.trim().split(/\s+/);
      return {
        ins: this.ins.map((name, k) => {
          const c = cells[k];
          if (c === '*' || c === undefined) return null;
          if (c[0] === '!') return { not: true, v: valueIndex(name, c.slice(1)) };
          return { not: false, v: valueIndex(name, c) };
        }),
        outs: this.outs.map((name, k) => {
          const c = cells[this.ins.length + k];
          return c === undefined || c === '*' ? null : valueIndex(name, c);
        }),
      };
    });
  }

  evaluate(p) {
    const vals = new Array(this.ins.length).fill(null);
    const get = (k) => {
      if (vals[k] === null) { const v = VARS[this.ins[k]]; vals[k] = v ? v[1](p) : 0; }
      return vals[k];
    };
    for (const row of this.rows) {
      let ok = true;
      for (let k = 0; ok && k < row.ins.length; k++) {
        const c = row.ins[k];
        if (!c) continue;
        const v = get(k);
        ok = c.not ? v !== c.v : v === c.v;
      }
      if (ok) {
        row.outs.forEach((v, k) => { if (v !== null && SETTERS[this.outs[k]]) SETTERS[this.outs[k]](p, v); });
        return;
      }
    }
  }
}

// --- Bouy network ------------------------------------------------------------

export class NavNet {
  constructor(realm, world) {
    this.world = world;
    this.bouys = new Map();   // id -> {id, x, z, links:[]}
    for (const [id, [x, z]] of Object.entries(realm.bouys)) this.bouys.set(+id, { id: +id, x, z, links: [] });
    for (const [a, b] of realm.links) {
      const A_ = this.bouys.get(a), B_ = this.bouys.get(b);
      if (A_ && B_) { A_.links.push(B_); B_.links.push(A_); }
    }
    this.ids = [...this.bouys.keys()];
    this.routes = new Map();   // dest id -> Map(node id -> next id)
  }

  get size() { return this.ids.length; }
  get(id) { return this.bouys.get(id) || null; }

  randomBouy() { return this.size ? this.ids[Math.floor(Math.random() * this.size)] : 0; }

  // CNavigationNet::FindNearestBouy: the closest bouy with a clear path.
  nearest(x, z) {
    const list = [...this.bouys.values()].map(b => [(b.x - x) ** 2 + (b.z - z) ** 2, b]).sort((a, b) => a[0] - b[0]);
    const y = this.world.heightAt(x, z);
    for (const [, b] of list) {
      if (this.world.pathClear(x, y, z, b.x, b.z, 4)) return b.id;
    }
    return list.length ? list[0][1].id : 0;
  }

  // CBouy::NextRouteNode: next bouy on the shortest route from `from` to
  // `dst`; 0 when already there, 255 when there's no route.
  next(from, dst) {
    if (from === dst) return 0;
    let r = this.routes.get(dst);
    if (!r) {
      // Dijkstra from the destination: next hop from any node towards it.
      r = new Map();
      const dist = new Map([[dst, 0]]);
      const open = [[0, dst]];
      while (open.length) {
        open.sort((a, b) => a[0] - b[0]);
        const [d, id] = open.shift();
        if (d > dist.get(id)) continue;
        const n = this.bouys.get(id);
        for (const m of n.links) {
          const nd = d + Math.hypot(m.x - n.x, m.z - n.z);
          if (nd < (dist.get(m.id) ?? Infinity)) { dist.set(m.id, nd); r.set(m.id, id); open.push([nd, m.id]); }
        }
      }
      this.routes.set(dst, r);
    }
    return r.get(from) ?? 255;
  }
}
