// Two sessions playing whole games over a simulated relay that drops, repeats and reorders
// messages. Both sides must end with the same log, the same winner and the same score.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules, other, plays } from '../js/rules.js';
import { canPass, dealSeed, info, newGame, pass, play } from '../js/match.js';
import { Session } from '../js/session.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function world(seed, rules, opts) {
  const o = Object.assign({ drop: 0.25, dup: 0.2, delay: 400 }, opts);
  const rand = rng(seed);
  let now = 0;
  const queue = [];
  const players = {};
  const clock = () => now;
  const sendFrom = (from) => (msg) => {
    const to = from === 'h' ? 'g' : 'h';
    const copies = rand() < o.dup ? 2 : 1;
    for (let k = 0; k < copies; k++) {
      if (rand() < o.drop) continue;
      queue.push({ at: now + Math.floor(rand() * o.delay), to, msg: JSON.parse(JSON.stringify(msg)) });
    }
  };
  const roomSeed = seed * 7919;
  players.h = new Session({
    role: 'h',
    seed: roomSeed,
    game: newGame(1, rules, dealSeed(roomSeed, 1), null),
    send: sendFrom('h'),
    now: clock,
  });
  players.g = new Session({ role: 'g', game: newGame(0, normalizeRules({}), 0, 'h'), send: sendFrom('g'), now: clock });

  function step(ms) {
    now += ms;
    queue.sort((a, b) => a.at - b.at);
    while (queue.length && queue[0].at <= now) {
      const m = queue.shift();
      if (players[m.to]) players[m.to].handle(m.msg);
    }
    if (now % 3000 < ms) {
      players.h.tick();
      players.g.tick();
    }
  }

  return { players, step, rand, set: (role, s) => { players[role] = s; }, sendFrom, clock };
}

// On your turn: pick one of the first few hinted plays at random, or pass when allowed.
function act(w, role) {
  const s = w.players[role];
  const g = s.game;
  if (!g.gid) return;
  const d = info(g);
  if (d.phase === 'tribute' && d.turn === role) {
    const hand = d.hands[role];
    const c = hand[Math.floor(w.rand() * hand.length)];
    assert.ok(s.update((gg) => (play(gg, role, [c]) ? undefined : false)));
    return;
  }
  if (d.phase !== 'play' || d.turn !== role) return;
  const opts = plays(d.hands[role], g.rules, d.table ? d.table.play : null, d.hands[other(role)].length === 1);
  if (canPass(g, d, role) && (!opts.length || w.rand() < 0.3)) {
    assert.ok(s.update((gg) => (pass(gg, role) ? undefined : false)));
    return;
  }
  assert.ok(opts.length, 'a player who may not pass has a play');
  const pick = opts[Math.floor(w.rand() * Math.min(3, opts.length))];
  assert.ok(s.update((gg) => (play(gg, role, pick.cards) ? undefined : false)));
}

function strip(log) {
  return JSON.stringify(log.map((e) => [e.by, e.cards]));
}

function runGame(w, maxMs) {
  for (let t = 0; t < maxMs; t += 50) {
    w.step(50);
    act(w, 'h');
    act(w, 'g');
    const a = info(w.players.h.game);
    const b = info(w.players.g.game);
    if (a.phase === 'over' && b.phase === 'over' && strip(w.players.h.game.log) === strip(w.players.g.game.log)) return true;
  }
  return false;
}

function checkOutcome(w) {
  const h = w.players.h.game;
  const g = w.players.g.game;
  assert.equal(h.gid, g.gid);
  assert.equal(h.seed, g.seed);
  assert.equal(strip(h.log), strip(g.log));
  const a = info(h);
  const b = info(g);
  assert.equal(a.winner, b.winner);
  assert.deepEqual(a.result, b.result);
  assert.equal(a.hands[a.winner].length, 0);
}

for (const deck of ['16', '15']) {
  for (const must of [true, false]) {
    test(`a full game converges over a lossy relay: ${deck} cards, ${must ? 'must beat' : 'may pass'}`, () => {
      for (let seed = 1; seed <= 8; seed++) {
        const rules = normalizeRules({ deck, must });
        const w = world(seed * 13 + Number(deck), rules);
        assert.ok(runGame(w, 30 * 60 * 1000), 'game finished, seed ' + seed);
        checkOutcome(w);
        assert.deepEqual(w.players.g.game.rules, rules);
      }
    });
  }
}

test('next game: both ask, the host deals game 2 with a tribute, the loser leads, scores carry over', () => {
  const w = world(42, normalizeRules({}));
  assert.ok(runGame(w, 30 * 60 * 1000));
  const d1 = info(w.players.h.game);
  const seed1 = w.players.h.game.seed;
  w.players.h.update((g) => {
    g.again = true;
  });
  w.players.g.update((g) => {
    g.again = true;
  });
  for (let k = 0; k < 400 && w.players.g.game.gid !== 2; k++) w.step(50);
  const h2 = w.players.h.game;
  const g2 = w.players.g.game;
  assert.equal(h2.gid, 2);
  assert.equal(g2.gid, 2);
  assert.notEqual(h2.seed, seed1);
  const loser = other(d1.winner);
  assert.ok(h2.tribute === loser || h2.tribute === null, 'the loser pays, unless they hold both jokers');
  assert.equal(g2.tribute, h2.tribute);
  assert.equal(h2.first, h2.tribute ? loser : d1.winner);
  assert.equal(g2.first, h2.first);
  assert.deepEqual(g2.tally, h2.tally);
  assert.equal(h2.tally[d1.winner], d1.result.net[d1.winner]);
  assert.equal(h2.tally.n, 1);
  assert.ok(runGame(w, 30 * 60 * 1000));
  checkOutcome(w);
});

test('a page reload mid-game resumes from saved state', () => {
  const w = world(7, normalizeRules({}));
  for (let t = 0; t < 10 * 60 * 1000 && w.players.h.game.log.length < 6; t += 50) {
    w.step(50);
    act(w, 'h');
    act(w, 'g');
  }
  assert.ok(w.players.h.game.log.length >= 6);
  assert.equal(info(w.players.g.game).phase, 'play', 'still playing when the page reloads');
  const saved = JSON.parse(JSON.stringify({ game: w.players.g.game, rev: w.players.g.rev }));
  w.set('g', new Session({ role: 'g', game: saved.game, rev: saved.rev, send: w.sendFrom('g'), now: w.clock }));
  assert.ok(runGame(w, 30 * 60 * 1000));
  checkOutcome(w);
});

test('resigning ends the game for both', () => {
  const w = world(9, normalizeRules({}));
  for (let t = 0; t < 60000 && w.players.h.game.log.length < 3; t += 50) {
    w.step(50);
    act(w, 'h');
    act(w, 'g');
  }
  w.players.g.update((g) => {
    g.resign = 'g';
  });
  for (let k = 0; k < 400 && info(w.players.h.game).phase !== 'over'; k++) w.step(50);
  assert.equal(info(w.players.h.game).winner, 'h');
  assert.equal(info(w.players.g.game).winner, 'h');
  assert.deepEqual(info(w.players.h.game).result, info(w.players.g.game).result);
});

test('the guest follows when the host changes the rules', () => {
  const w = world(11, normalizeRules({}));
  for (let k = 0; k < 200; k++) w.step(50);
  assert.equal(w.players.g.game.gid, 1);
  const r15 = normalizeRules({ deck: '15', must: false });
  w.players.h.update((g) => newGame(g.gid + 1, r15, dealSeed(1, g.gid + 1), null));
  for (let k = 0; k < 400 && w.players.g.game.gid !== 2; k++) w.step(50);
  assert.equal(w.players.g.game.gid, 2);
  assert.deepEqual(w.players.g.game.rules, r15);
  assert.equal(info(w.players.g.game).hands.g.length, 15);
});

test('a forged play out of turn, or an illegal one, is ignored', () => {
  const w = world(13, normalizeRules({}), { drop: 0, dup: 0 });
  for (let k = 0; k < 100; k++) w.step(50);
  const g = w.players.h.game;
  const d = info(g);
  assert.equal(g.log.length, 0);
  const cheater = other(d.turn);
  const victim = w.players[d.turn];
  const base = { t: 'st', inst: 'evil', rev: 999, seen: 0, gid: g.gid, rules: g.rules, seed: g.seed, first: g.first };
  victim.handle(Object.assign({}, base, { log: [{ by: cheater, cards: [d.hands[cheater][0]] }] }));
  assert.equal(victim.game.log.length, 0);
  // A card the player doesn't hold, played in turn by the other side:
  const w2 = world(14, normalizeRules({}), { drop: 0, dup: 0 });
  for (let k = 0; k < 100; k++) w2.step(50);
  const g2 = w2.players.h.game;
  const d2 = info(g2);
  const mover = d2.turn;
  const target = w2.players[other(mover)];
  const notTheirs = d2.hands[other(mover)][0];
  target.handle(Object.assign({}, base, { inst: 'evil2', gid: g2.gid, seed: g2.seed, first: g2.first, log: [{ by: mover, cards: [notTheirs] }] }));
  assert.equal(target.game.log.length, 0);
});
