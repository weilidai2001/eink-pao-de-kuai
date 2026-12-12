// A host and up to three guests playing whole games over a simulated relay that drops, repeats
// and reorders messages. Guests only hear the host and the host hears every guest, as on the real
// relay. Everyone must end with the same log, the same winner and the same scores.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules, plays } from '../js/rules.js';
import { canPass, dealSeed, info, lobbyGame, newGame, nextOne, pass, play, seatOf } from '../js/match.js';
import { Session } from '../js/session.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const IDS = ['h0', 'g1', 'g2', 'g3'];

function world(seed, rules, n, opts) {
  const o = Object.assign({ drop: 0.25, dup: 0.2, delay: 400 }, opts);
  const rand = rng(seed);
  let now = 0;
  const queue = [];
  const players = {};
  const clock = () => now;
  // The host publishes to every guest; a guest publishes to the host only.
  const sendFrom = (from) => (msg) => {
    const to = from === 'h0' ? IDS.slice(1) : ['h0'];
    for (const id of to) {
      const copies = rand() < o.dup ? 2 : 1;
      for (let k = 0; k < copies; k++) {
        if (rand() < o.drop) continue;
        const m = JSON.parse(JSON.stringify(Object.assign({}, msg, { from })));
        queue.push({ at: now + Math.floor(rand() * o.delay), to: id, msg: m });
      }
    }
  };
  const roomSeed = seed * 7919;
  const guest = (id, game, rev) =>
    new Session({ role: 'g', id, name: 'P' + id, game: game || lobbyGame(0, normalizeRules({}), []), rev, send: sendFrom(id), now: clock });
  players.h0 = new Session({
    role: 'h',
    id: 'h0',
    name: 'Host',
    seed: roomSeed,
    game: lobbyGame(1, rules, [{ id: 'h0', name: 'Host' }]),
    send: sendFrom('h0'),
    now: clock,
  });
  for (let i = 1; i < n; i++) players[IDS[i]] = guest(IDS[i]);

  function step(ms) {
    now += ms;
    queue.sort((a, b) => a.at - b.at);
    while (queue.length && queue[0].at <= now) {
      const m = queue.shift();
      const p = players[m.to];
      if (!p) continue;
      if (m.msg.to && m.msg.to !== m.to) continue;
      if (m.msg.t === 'full') p.full = true;
      else p.handle(m.msg);
    }
    if (now % 3000 < ms) Object.keys(players).forEach((id) => players[id].tick());
  }

  const ids = () => Object.keys(players);
  return { players, step, rand, ids, guest, clock, roomSeed };
}

// Wait until every guest is seated, then the host deals.
function start(w) {
  const want = w.ids().length;
  for (let k = 0; k < 2000 && w.players.h0.game.seats.length < want; k++) w.step(50);
  assert.equal(w.players.h0.game.seats.length, want, 'everyone took a seat');
  const h = w.players.h0;
  h.update((g) => newGame(g.gid + 1, g.rules, dealSeed(w.roomSeed, g.gid + 1), g.seats, null));
}

// On your turn: give a random card in the tribute; else one of the first few hints, or pass.
function act(w, id) {
  const s = w.players[id];
  const g = s.game;
  if (!g.started) return;
  const me = seatOf(g, id);
  const d = info(g);
  if (me < 0 || d.turn !== me) return;
  if (d.phase === 'tribute') {
    const hand = d.hands[me];
    const c = hand[Math.floor(w.rand() * hand.length)];
    assert.ok(s.update((gg) => (play(gg, me, [c]) ? undefined : false)));
    return;
  }
  if (d.phase !== 'play') return;
  const opts = plays(d.hands[me], g.rules, d.table ? d.table.play : null, nextOne(d, me));
  if (canPass(g, d, me) && (!opts.length || w.rand() < 0.3)) {
    assert.ok(s.update((gg) => (pass(gg, me) ? undefined : false)));
    return;
  }
  assert.ok(opts.length, 'a player who may not pass has a play');
  const pick = opts[Math.floor(w.rand() * Math.min(3, opts.length))];
  assert.ok(s.update((gg) => (play(gg, me, pick.cards) ? undefined : false)));
}

function strip(log) {
  return JSON.stringify(log.map((e) => [e.by, e.cards]));
}

function allSame(w) {
  const h = w.players.h0.game;
  return w.ids().every((id) => {
    const g = w.players[id].game;
    return g.gid === h.gid && info(g).phase === 'over' && strip(g.log) === strip(h.log);
  });
}

function runGame(w, maxMs) {
  for (let t = 0; t < maxMs; t += 50) {
    w.step(50);
    w.ids().forEach((id) => act(w, id));
    if (info(w.players.h0.game).phase === 'over' && allSame(w)) return true;
  }
  return false;
}

function checkOutcome(w) {
  const h = w.players.h0.game;
  const a = info(h);
  for (const id of w.ids()) {
    const g = w.players[id].game;
    assert.equal(g.gid, h.gid);
    assert.equal(g.seed, h.seed);
    assert.deepEqual(g.seats, h.seats);
    assert.equal(strip(g.log), strip(h.log));
    const b = info(g);
    assert.equal(b.winner, a.winner);
    assert.deepEqual(b.result, a.result);
  }
  assert.equal(a.hands[a.winner].length, 0);
}

for (const n of [2, 3, 4]) {
  for (const deck of ['16', '15']) {
    test(`${n} players, ${deck} cards: a full game converges over a lossy relay`, () => {
      for (let seed = 1; seed <= 5; seed++) {
        const rules = normalizeRules({ deck, must: seed % 2 === 0 });
        const w = world(seed * 13 + Number(deck) + n, rules, n);
        start(w);
        assert.ok(runGame(w, 40 * 60 * 1000), 'game finished, seed ' + seed);
        checkOutcome(w);
        w.ids().forEach((id) => assert.deepEqual(w.players[id].game.rules, rules));
        const names = w.players.g1.game.seats.map((p) => p.name);
        assert.equal(names[0], 'Host', 'the host has the first seat; guests sit in the order they arrived');
        assert.deepEqual(names.slice().sort(), ['Host', 'Pg1', 'Pg2', 'Pg3'].slice(0, n));
      }
    });
  }
}

test('next game: everyone asks, the host deals with a tribute from the biggest loser, scores carry over', () => {
  for (const n of [2, 3, 4]) {
    const w = world(42 + n, normalizeRules({}), n);
    start(w);
    assert.ok(runGame(w, 40 * 60 * 1000));
    const g1 = w.players.h0.game;
    const d1 = info(g1);
    const gid = g1.gid;
    w.ids().forEach((id) => {
      const s = w.players[id];
      const me = seatOf(s.game, id);
      s.update((g) => {
        g.again[me] = true;
      });
    });
    for (let k = 0; k < 600 && !w.ids().every((id) => w.players[id].game.gid === gid + 1); k++) w.step(50);
    const h2 = w.players.h0.game;
    assert.equal(h2.gid, gid + 1);
    let loser = null;
    for (let k = 1; k < n; k++) {
      const s = (d1.winner + k) % n;
      if (loser === null || d1.hands[s].length > d1.hands[loser].length) loser = s;
    }
    if (h2.tribute) {
      assert.deepEqual(h2.tribute, { from: loser, to: d1.winner });
      assert.equal(h2.first, loser);
    } else assert.equal(h2.first, d1.winner, 'no tribute (both jokers): the winner leads');
    w.ids().forEach((id) => {
      const g = w.players[id].game;
      assert.equal(g.gid, gid + 1);
      assert.deepEqual(g.tribute, h2.tribute);
      assert.deepEqual(g.tally, h2.tally);
    });
    assert.deepEqual(h2.tally.pts, d1.result.net);
    assert.equal(h2.tally.n, 1);
    assert.ok(runGame(w, 40 * 60 * 1000));
    checkOutcome(w);
  }
});

test('a page reload mid-game resumes from saved state', () => {
  const w = world(7, normalizeRules({}), 3);
  start(w);
  for (let t = 0; t < 10 * 60 * 1000 && w.players.h0.game.log.length < 8; t += 50) {
    w.step(50);
    w.ids().forEach((id) => act(w, id));
  }
  assert.ok(w.players.h0.game.log.length >= 8);
  assert.notEqual(info(w.players.g2.game).phase, 'over', 'still playing when the pages reload');
  for (const id of ['g2', 'h0']) {
    const old = w.players[id];
    const saved = JSON.parse(JSON.stringify({ game: old.game, rev: old.rev }));
    w.players[id] =
      id === 'h0'
        ? new Session({ role: 'h', id, name: 'Host', seed: w.roomSeed, game: saved.game, rev: saved.rev, send: (m) => old.send(m), now: w.clock })
        : w.guest(id, saved.game, saved.rev);
  }
  assert.ok(runGame(w, 40 * 60 * 1000));
  checkOutcome(w);
});

test('giving up ends the game for everyone', () => {
  const w = world(9, normalizeRules({}), 4);
  start(w);
  for (let t = 0; t < 60000 && w.players.h0.game.log.length < 5; t += 50) {
    w.step(50);
    w.ids().forEach((id) => act(w, id));
  }
  const quitter = seatOf(w.players.g3.game, 'g3');
  w.players.g3.update((g) => {
    g.resign = quitter;
  });
  for (let k = 0; k < 600 && !allSame(w); k++) w.step(50);
  const a = info(w.players.h0.game);
  assert.equal(a.phase, 'over');
  w.ids().forEach((id) => assert.deepEqual(info(w.players[id].game).result, a.result));
  assert.ok(a.result.net[quitter] < 0);
});

test('the guests follow when the host goes back to the lobby and changes the rules', () => {
  const w = world(11, normalizeRules({}), 3);
  start(w);
  for (let k = 0; k < 200; k++) w.step(50);
  assert.ok(w.players.g2.game.started);
  const r15 = normalizeRules({ deck: '15', must: true });
  w.players.h0.update((g) => lobbyGame(g.gid + 1, r15, g.seats));
  for (let k = 0; k < 400 && w.players.g2.game.started; k++) w.step(50);
  assert.equal(w.players.g2.game.started, false);
  start(w);
  for (let k = 0; k < 400 && !w.players.g2.game.started; k++) w.step(50);
  assert.deepEqual(w.players.g2.game.rules, r15);
  assert.equal(info(w.players.g2.game).hands[2].length, 15);
});

test('a fifth device is told the room is full; a player who leaves the lobby loses the seat', () => {
  const w = world(15, normalizeRules({}), 4, { drop: 0, dup: 0 });
  for (let k = 0; k < 400 && w.players.h0.game.seats.length < 4; k++) w.step(50);
  assert.equal(w.players.h0.game.seats.length, 4);
  w.players.g4 = w.guest('g4');
  IDS.push('g4');
  try {
    for (let k = 0; k < 200 && !w.players.g4.full; k++) w.step(50);
    assert.ok(w.players.g4.full);
    assert.equal(w.players.h0.game.seats.length, 4);
    // g2 leaves; g4 gets in.
    delete w.players.g2;
    w.players.h0.left('g2');
    for (let k = 0; k < 400 && seatOf(w.players.h0.game, 'g4') < 0; k++) w.step(50);
    assert.deepEqual(w.players.h0.game.seats.map((p) => p.id), ['h0', 'g1', 'g3', 'g4']);
    for (let k = 0; k < 200 && seatOf(w.players.g4.game, 'g4') !== 3; k++) w.step(50);
    assert.equal(seatOf(w.players.g4.game, 'g4'), 3);
  } finally {
    IDS.pop();
  }
});

test('a forged turn for another seat, or an illegal one, is ignored', () => {
  const w = world(13, normalizeRules({}), 3, { drop: 0, dup: 0 });
  start(w);
  for (let k = 0; k < 100; k++) w.step(50);
  const host = w.players.h0;
  const g = host.game;
  const d = info(g);
  assert.equal(g.log.length, 0);
  const turn = d.turn;
  const other = turn === 1 ? 'g2' : 'g1';
  // Another guest claims the turn of the player whose turn it is.
  host.handle({ t: 'st', from: other, inst: 'evil', rev: 999, seen: 0, gid: g.gid, log: [{ by: turn, cards: [d.hands[turn][0]] }] });
  assert.equal(host.game.log.length, 0);
  // A guest whose turn it is plays a card it doesn't hold.
  if (turn > 0) {
    const notTheirs = d.hands[(turn + 1) % 3][0];
    host.handle({ t: 'st', from: IDS[turn], inst: 'evil2', rev: 999, seen: 0, gid: g.gid, log: [{ by: turn, cards: [notTheirs] }] });
    assert.equal(host.game.log.length, 0);
  }
});

test('a move the host refused is dropped by the guest', () => {
  const w = world(17, normalizeRules({}), 2, { drop: 0, dup: 0 });
  start(w);
  for (let k = 0; k < 100; k++) w.step(50);
  const guest = w.players.g1;
  const host = w.players.h0;
  // The host resigns while the guest's move is on its way: the move arrives too late.
  host.update((g) => {
    g.resign = 0;
  });
  guest.game.log.push({ by: 1, cards: [info(guest.game).hands[1][0]] });
  guest.rev++;
  guest.push();
  for (let k = 0; k < 200; k++) w.step(50);
  assert.equal(strip(guest.game.log), strip(host.game.log));
  assert.deepEqual(info(guest.game).result, info(host.game).result);
});
