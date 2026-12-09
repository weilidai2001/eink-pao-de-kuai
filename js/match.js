// One game between host ('h') and guest ('g'), as plain data that can be saved and sent.
//
// The host picks the rules and a deal seed; both devices deal the same two hands from it. The
// game itself is a log of turns, each { by, cards } (no cards means a pass). Turns strictly
// alternate, so only one player can ever add the next entry: both sides send their whole log and
// keep the longest one that is legal, and a lost or repeated message never breaks the game.
//
// Tribute (进贡): from the second game on, the loser of the last game (g.tribute) gives the winner a
// card of their choice, the winner gives any card back, and then the loser leads. Those two gifts
// are the first two log entries, one card each. No tribute if the loser was dealt both jokers
// (抗贡); then the winner leads.

import {
  BIG_JOKER,
  SMALL_JOKER,
  canBeat,
  deal,
  firstLeader,
  normalizeRules,
  other,
  playProblem,
  rankOf,
  readPlay,
  sameRules,
} from './rules.js';

export function dealSeed(roomSeed, gid) {
  let x = (roomSeed ^ Math.imul(gid + 1, 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

export function newTally() {
  return { h: 0, g: 0, n: 0 };
}

// payer: who pays tribute this game (the loser of the last one), or null.
export function newGame(gid, rules, seed, first, tally, payer) {
  const r = normalizeRules(rules);
  const dealt = deal(r, seed >>> 0);
  let lead = first === 'h' || first === 'g' ? first : firstLeader(dealt);
  let tribute = payer === 'h' || payer === 'g' ? payer : null;
  if (tribute && dealt[tribute].indexOf(SMALL_JOKER) >= 0 && dealt[tribute].indexOf(BIG_JOKER) >= 0) tribute = null;
  if (tribute) lead = tribute;
  return {
    gid,
    rules: r,
    seed: seed >>> 0,
    first: lead,
    tribute,
    tally: tally ? { h: tally.h, g: tally.g, n: tally.n } : newTally(),
    log: [],
    resign: null,
    again: false,
    peer: { again: false },
  };
}

// Replay the log. Stops at the first entry that isn't legal (it should never happen: entries
// are checked before they are added).
function replay(g) {
  const dealt = deal(g.rules, g.seed);
  const hands = { h: dealt.h.slice(), g: dealt.g.slice() };
  const played = { h: 0, g: 0 };
  const bombs = { h: 0, g: 0 };
  let turn = g.first;
  let table = null; // { by, cards, play } the cards to beat, or null when leading
  let winner = null;
  let last = { h: null, g: null }; // what each player did most recently in this trick
  const gave = { h: null, g: null }; // the tribute card each player gave
  let gifts = g.tribute ? 0 : 2; // tribute gifts made so far; play starts after two
  let ok = 0;
  for (const e of g.log) {
    if (winner || !e || e.by !== turn || !Array.isArray(e.cards)) break;
    const them = other(turn);
    if (gifts < 2) {
      const c = e.cards[0];
      if (e.cards.length !== 1 || hands[turn].indexOf(c) < 0) break;
      hands[turn] = hands[turn].filter((x) => x !== c);
      hands[them] = hands[them].concat([c]).sort((a, b) => a - b);
      gave[turn] = c;
      gifts++;
      turn = them;
    } else if (e.cards.length === 0) {
      if (!table) break;
      if (g.rules.must && canBeat(hands[turn], g.rules, table.play, hands[them].length === 1)) break;
      last[turn] = { pass: true };
      table = null;
      turn = them;
    } else {
      if (playProblem(hands[turn], e.cards, g.rules, table ? table.play : null, hands[them].length === 1)) break;
      const play = readPlay(e.cards, g.rules, table ? table.play : null);
      if (!table) last = { h: null, g: null }; // a new trick
      hands[turn] = hands[turn].filter((c) => e.cards.indexOf(c) < 0);
      played[turn] += e.cards.length;
      // A bomb scores unless the other player answers it with a bigger one.
      if (table && table.play.type === 'bomb' && play.type === 'bomb') bombs[table.by]--;
      if (play.type === 'bomb') bombs[turn]++;
      table = { by: turn, cards: e.cards.slice().sort((a, b) => a - b), play };
      last[turn] = { cards: table.cards, play };
      if (hands[turn].length === 0) winner = turn;
      turn = them;
    }
    ok++;
  }
  return { hands, played, bombs, turn, table, winner, last, gave, tribute: gifts < 2, ok, rest: dealt.rest };
}

const cache = typeof WeakMap === 'function' ? new WeakMap() : null;

// Everything the screen needs about a game, derived from the log.
export function info(g) {
  const key =
    g.seed + ':' + g.first + ':' + g.tribute + ':' + g.rules.deck + g.rules.jokers + g.rules.must + ':' + g.log.length + ':' + g.resign;
  if (cache) {
    const hit = cache.get(g);
    if (hit && hit.key === key) return hit.d;
  }
  const d = replay(g);
  if (!d.winner && g.resign) d.winner = other(g.resign);
  d.phase = d.winner ? 'over' : d.tribute ? 'tribute' : 'play';
  d.result = d.winner ? scoreOf(d, g) : null;
  if (cache) cache.set(g, { key, d });
  return d;
}

export const BOMB_POINTS = 10;

// The loser pays one point per card still in hand, double if they never played a card, and
// nothing if they were down to one card. Each bomb that wasn't beaten by a bigger one is worth
// BOMB_POINTS from the other player. `net` is what the game adds to each player's score.
export function scoreOf(d, g) {
  const loser = other(d.winner);
  const left = d.hands[loser].length;
  const spring = d.played[loser] === 0 && !g.resign;
  const points = left === 1 ? 0 : left * (spring ? 2 : 1);
  const bomb = { h: d.bombs.h * BOMB_POINTS, g: d.bombs.g * BOMB_POINTS };
  const net = { h: bomb.h - bomb.g, g: bomb.g - bomb.h };
  net[d.winner] += points;
  net[loser] -= points;
  return { winner: d.winner, loser, left, spring, points, bomb, net };
}

export function tallyAfter(g) {
  const d = info(g);
  const t = { h: g.tally.h, g: g.tally.g, n: g.tally.n };
  if (d.result) {
    t.h += d.result.net.h;
    t.g += d.result.net.g;
    t.n++;
  }
  return t;
}

export function oppOne(d, me) {
  return d.hands[other(me)].length === 1;
}

export function canPass(g, d, me) {
  if (d.phase !== 'play' || d.turn !== me || !d.table) return false;
  return !g.rules.must || !canBeat(d.hands[me], g.rules, d.table.play, oppOne(d, me));
}

// Why `me` can't play these cards now, or ''. During the tribute, "playing" a card gives it.
export function moveProblem(g, me, cards) {
  const d = info(g);
  if (d.phase === 'over') return 'The game is over.';
  if (d.turn !== me) return 'Wait for your turn.';
  if (d.phase === 'tribute') {
    if (cards.length !== 1) return 'Pick one card to give.';
    return d.hands[me].indexOf(cards[0]) >= 0 ? '' : 'That card is not in your hand.';
  }
  return playProblem(d.hands[me], cards, g.rules, d.table ? d.table.play : null, oppOne(d, me));
}

export function play(g, me, cards) {
  if (moveProblem(g, me, cards)) return false;
  g.log.push({ by: me, cards: cards.slice().sort((a, b) => a - b) });
  return true;
}

export function pass(g, me) {
  if (!canPass(g, info(g), me)) return false;
  g.log.push({ by: me, cards: [] });
  return true;
}

// What this player tells the other. There are no secrets to keep: both devices deal from the seed.
export function publicState(g, me) {
  const out = {
    gid: g.gid,
    log: g.log,
    resign: g.resign === me ? me : null,
    again: g.again,
  };
  if (me === 'h') {
    out.rules = g.rules;
    out.seed = g.seed;
    out.first = g.first;
    out.tribute = g.tribute;
    out.tally = g.tally;
  }
  return out;
}

function cleanTally(t) {
  if (!t || typeof t !== 'object') return newTally();
  const num = (x) => (typeof x === 'number' && isFinite(x) ? Math.round(x) : 0);
  return { h: num(t.h), g: num(t.g), n: num(t.n) };
}

function cleanCards(cards) {
  if (!Array.isArray(cards) || cards.length > 20) return null;
  for (const c of cards) if (!Number.isInteger(c) || c < 0 || c > BIG_JOKER) return null;
  return cards.slice().sort((a, b) => a - b);
}

// Merge the other player's state into ours. Returns { game, changed, reset }.
export function applyPeer(game, me, msg) {
  let g = game;
  let changed = false;
  let reset = false;

  if (me === 'g') {
    const rules = normalizeRules(msg.rules);
    const first = msg.first === 'h' || msg.first === 'g' ? msg.first : null;
    const tribute = msg.tribute === 'h' || msg.tribute === 'g' ? msg.tribute : null;
    if (!Number.isInteger(msg.gid) || !Number.isInteger(msg.seed) || !first) return { game: g, changed, reset };
    if (
      msg.gid !== g.gid || msg.seed !== g.seed || !sameRules(rules, g.rules) || first !== g.first || tribute !== g.tribute
    ) {
      g = newGame(msg.gid, rules, msg.seed, first, cleanTally(msg.tally), tribute);
      changed = true;
      reset = true;
    }
  }
  if (msg.gid !== g.gid) return { game: g, changed, reset };

  if (g.peer.again !== Boolean(msg.again)) {
    g.peer.again = Boolean(msg.again);
    changed = true;
  }
  if (msg.resign === other(me) && !g.resign && info(g).phase !== 'over') {
    g.resign = msg.resign;
    changed = true;
  }

  const theirs = Array.isArray(msg.log) ? msg.log : [];
  for (let i = 0; i < theirs.length; i++) {
    const b = theirs[i];
    const cards = b ? cleanCards(b.cards) : null;
    if (!b || (b.by !== 'h' && b.by !== 'g') || !cards) break;
    const a = g.log[i];
    if (a) {
      if (a.by !== b.by || a.cards.join() !== cards.join()) break;
      continue;
    }
    if (b.by === me) break; // a turn of ours we no longer have: ignore the rest
    const ok = cards.length ? play(g, b.by, cards) : pass(g, b.by);
    if (!ok) break;
    changed = true;
  }
  return { game: g, changed, reset };
}

// Host only: start the next game once both players asked for one. The winner leads it.
export function hostAdvance(g, roomSeed) {
  const d = info(g);
  if (d.phase === 'over' && g.again && g.peer.again) {
    return newGame(g.gid + 1, g.rules, dealSeed(roomSeed, g.gid + 1), d.winner, tallyAfter(g), other(d.winner));
  }
  return g;
}

// Has anything happened that would be lost by starting over?
export function inProgress(g) {
  return g.log.length > 0 && info(g).phase !== 'over';
}

// Cards nobody can see: the face-down rest of the deck plus the other player's hand, except the
// tribute card you gave them. Used by the card counter, which shows how many of each rank are
// still out of sight.
export function unseen(g, d, me) {
  const n = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  d.hands[other(me)].forEach((c) => {
    if (c !== d.gave[me]) n[rankOf(c)]++;
  });
  d.rest.forEach((c) => n[rankOf(c)]++);
  return n;
}
