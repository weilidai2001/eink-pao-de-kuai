// Keeps up to four players' games in step over an unreliable relay, with the host as the hub.
//
// Guests send to the host only; the host sends to everyone. Every local change bumps `rev` and
// sends the full state: a guest sends its own turns and choices, the host the whole game. A
// heartbeat every few seconds carries `rev` and `seen` (the last rev applied from the other side;
// the host keeps one per guest). Whoever sees that the other side is behind sends its state again.
// Messages may be lost, repeated or arrive twice (we publish through several brokers) and the
// game still converges. No DOM and no timers here: the app calls tick() on an interval, which
// keeps this testable in Node.

import { admit, dropSeats, guestAdopt, guestState, hostAdvance, hostMerge, seatOf } from './match.js';

export const PEER_TIMEOUT = 10000;

function randomId() {
  return Math.random().toString(36).slice(2, 10);
}

export class Session {
  // opts: { role: 'h' | 'g', id, name, seed (host), game, rev, send(msg), onChange(e), onFull(), now() }
  constructor(opts) {
    this.role = opts.role;
    this.id = opts.id;
    this.name = opts.name || '';
    this.seed = opts.seed || 0;
    this.game = opts.game;
    this.rev = opts.rev || 0;
    this.send = opts.send;
    this.onChange = opts.onChange || function () {};
    this.onFull = opts.onFull || function () {};
    this.now = opts.now || Date.now;
    this.inst = randomId(); // changes on every page load
    this.openedAt = this.now();
    this.lastPush = -Infinity;
    // Host: one entry per guest id. Guest: the host's.
    this.peers = {};
    this.host = { inst: null, rev: -1, lastSeen: 0 };
    this.presence = []; // guest: who the host says is online, by seat
    this.hostGame = null; // guest: the host's game as last received
  }

  // ---- who is here ----

  online(id) {
    if (id === this.id) return true;
    if (this.role === 'g') {
      if (!this.hostOnline()) return false;
      const s = seatOf(this.game, id);
      return s === 0 || Boolean(this.presence[s]);
    }
    const p = this.peers[id];
    return Boolean(p && !p.gone && this.now() - p.lastSeen < PEER_TIMEOUT);
  }

  hostOnline() {
    return this.host.lastSeen > 0 && this.now() - this.host.lastSeen < PEER_TIMEOUT;
  }

  // Host: a seated player has been away long enough to give up their seat in the lobby.
  gone(id) {
    const p = this.peers[id];
    if (p && p.gone) return true;
    const seen = p ? p.lastSeen : 0;
    return this.now() - Math.max(seen, this.openedAt) > PEER_TIMEOUT;
  }

  onlineFlags() {
    return this.game.seats.map((p) => this.online(p.id));
  }

  // A guest said goodbye.
  left(id) {
    if (this.role !== 'h' || !this.peers[id]) return;
    this.peers[id].gone = true;
    if (dropSeats(this.game, (x) => this.gone(x))) this.commit();
    else this.onChange({ public: false, presence: true });
  }

  // ---- sending ----

  stateMessage() {
    if (this.role === 'h') {
      const seen = {};
      Object.keys(this.peers).forEach((id) => {
        seen[id] = this.peers[id].rev;
      });
      return { t: 'st', inst: this.inst, rev: this.rev, seen, on: this.onlineFlags(), game: this.game };
    }
    const me = seatOf(this.game, this.id);
    return Object.assign({ t: 'st', inst: this.inst, rev: this.rev, seen: this.host.rev }, guestState(this.game, me, this.name));
  }

  push() {
    this.lastPush = this.now();
    this.send(this.stateMessage());
  }

  tick() {
    if (this.role === 'h') {
      if (dropSeats(this.game, (x) => this.gone(x))) {
        this.commit();
        return;
      }
      const seen = {};
      Object.keys(this.peers).forEach((id) => {
        seen[id] = this.peers[id].rev;
      });
      this.send({ t: 'hb', inst: this.inst, rev: this.rev, seen, on: this.onlineFlags() });
    } else {
      this.send({ t: 'hb', inst: this.inst, rev: this.rev, seen: this.host.rev, name: this.name });
    }
  }

  commit() {
    if (this.role === 'h') this.game = hostAdvance(this.game, this.seed);
    this.rev++;
    this.push();
    this.onChange({ public: true });
  }

  // A local change. `fn` mutates the game (or returns a new one) and returns false if nothing changed.
  update(fn) {
    const result = fn(this.game);
    if (result === false) return false;
    if (result && typeof result === 'object' && Number.isInteger(result.gid)) this.game = result;
    this.commit();
    return true;
  }

  // This device's player name changed.
  setName(name) {
    this.name = name;
    if (this.role === 'h') {
      if (this.game.seats[0] && this.game.seats[0].name !== name) {
        this.game.seats[0].name = name;
        this.commit();
      }
    } else {
      this.rev++;
      this.push();
    }
  }

  // ---- receiving ----

  handle(msg) {
    if (!msg || (msg.t !== 'st' && msg.t !== 'hb')) return;
    if (this.role === 'h') this.fromGuest(msg);
    else this.fromHost(msg);
  }

  fromGuest(msg) {
    const id = msg.from;
    if (typeof id !== 'string' || id === this.id) return;
    let p = this.peers[id];
    if (!p) p = this.peers[id] = { inst: null, rev: -1, lastSeen: 0, gone: false };
    let seat = seatOf(this.game, id);
    let changed = false;
    if (seat < 0) {
      seat = admit(this.game, id, msg.name, (x) => !this.gone(x));
      if (seat < 0) {
        delete this.peers[id];
        this.send({ t: 'full', to: id });
        return;
      }
      changed = true;
    }
    p.lastSeen = this.now();
    p.gone = false;
    if (msg.inst !== p.inst) {
      p.inst = msg.inst;
      p.rev = -1;
    }
    if (msg.t === 'st' && typeof msg.rev === 'number' && msg.rev > p.rev) {
      p.rev = msg.rev;
      if (hostMerge(this.game, seat, msg)) changed = true;
    } else if (msg.t === 'hb' && typeof msg.name === 'string' && !this.game.started) {
      if (hostMerge(this.game, seat, { name: msg.name })) changed = true;
    }
    if (changed) this.commit();
    else if (msg.seen !== this.rev && this.now() - this.lastPush > 400) this.push();
    else this.onChange({ public: false, presence: true });
  }

  fromHost(msg) {
    const h = this.host;
    h.lastSeen = this.now();
    if (msg.inst !== h.inst) {
      h.inst = msg.inst;
      h.rev = -1;
      this.hostGame = null;
    }
    if (Array.isArray(msg.on)) this.presence = msg.on.map(Boolean);
    // The host has read our latest state: whatever of ours its game lacks, it refused.
    const seen = msg.seen && typeof msg.seen === 'object' ? msg.seen[this.id] : undefined;
    const acked = seen === this.rev;
    let r = null;
    if (msg.t === 'st' && typeof msg.rev === 'number' && msg.rev > h.rev) {
      h.rev = msg.rev;
      this.hostGame = msg.game;
      r = guestAdopt(this.game, this.id, msg.game, acked);
    } else if (acked && msg.rev === h.rev && this.hostGame) {
      // Same game as last time, so the host turned down a move of ours (it came too late).
      r = guestAdopt(this.game, this.id, this.hostGame, true);
    }
    if (r) this.game = r.game;
    const changed = Boolean(r && r.changed);
    if (seen !== this.rev && this.now() - this.lastPush > 400) this.push();
    this.onChange(changed ? { public: true, fromHost: true } : { public: false, presence: true });
  }
}
