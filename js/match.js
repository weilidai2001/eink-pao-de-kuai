// One game for 2 to 4 players, each on their own device, as plain data that can be saved and sent.
//
// Seats are numbered 0..n-1 in turn order; seat 0 is the host. The host picks the rules and a deal
// seed; every device deals the same hands from it. A game is a log of turns, each { by, cards }
// (no cards means a pass). Turns go round the table, so only one player can ever add the next
// entry. The host is the hub: each guest sends it their own turns, the host checks them and sends
// the whole game to everyone, so a lost or repeated message never breaks the game.
//
// Before the deal (`started` false) the game is the lobby: players take seats and the host picks
// the rules.
//
// Tribute (进贡): from the second game on, the biggest loser of the last game (tribute.from) gives
// its winner (tribute.to) a card of their choice, the winner gives any card back, and then the
// loser leads. Those two gifts are the first two log entries, one card each. No tribute if the
// loser was dealt both jokers (抗贡); then the winner leads.

import { BIG_JOKER, SMALL_JOKER, canBeat, deal, firstLeader, normalizeRules, playProblem, readPlay, rankOf } from './rules.js';

export const MAX_SEATS = 4;
export const BOMB_POINTS = 10;

function fill(n, v) {
  const a = [];
  for (let i = 0; i < n; i++) a.push(v);
  return a;
}

function byNum(a, b) {
  return a - b;
}

export function dealSeed(roomSeed, gid) {
  let x = (roomSeed ^ Math.imul(gid + 1, 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

export function cleanName(s) {
  return String(s || '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12);
}

// How a seat is shown: its name, or "Player 2".
export function seatName(g, s) {
  const seat = g.seats[s];
  return (seat && seat.name) || 'Player ' + (s + 1);
}

export function seatOf(g, id) {
  for (let s = 0; s < g.seats.length; s++) if (g.seats[s].id === id) return s;
  return -1;
}

function copySeats(seats) {
  return seats.map((p) => ({ id: String(p.id), name: cleanName(p.name) }));
}

export function newTally(n) {
  return { pts: fill(n, 0), n: 0 };
}

// The lobby: seats fill up and the host picks the rules. Nothing is dealt yet.
export function lobbyGame(gid, rules, seats) {
  const n = seats.length;
  return {
    gid,
    rules: normalizeRules(rules),
    seed: 0,
    seats: copySeats(seats),
    started: false,
    first: 0,
    tribute: null,
    tally: newTally(n),
    log: [],
    resign: null,
    again: fill(n, false),
  };
}

// A dealt game. first: who leads (null: the ♠3 holder). tribute: { from, to } or null.
export function newGame(gid, rules, seed, seats, first, tally, tribute) {
  const r = normalizeRules(rules);
  const n = seats.length;
  const dealt = deal(r, seed >>> 0, n);
  let lead = Number.isInteger(first) && first >= 0 && first < n ? first : firstLeader(dealt);
  let t = null;
  if (tribute && tribute.from !== tribute.to && tribute.from >= 0 && tribute.from < n && tribute.to >= 0 && tribute.to < n) {
    t = { from: tribute.from, to: tribute.to };
  }
  const payer = t ? dealt.hands[t.from] : null;
  if (payer && payer.indexOf(SMALL_JOKER) >= 0 && payer.indexOf(BIG_JOKER) >= 0) t = null;
  if (t) lead = t.from;
  return {
    gid,
    rules: r,
    seed: seed >>> 0,
    seats: copySeats(seats),
    started: true,
    first: lead,
    tribute: t,
    tally: tally && tally.pts && tally.pts.length === n ? { pts: tally.pts.slice(), n: tally.n } : newTally(n),
    log: [],
    resign: null,
    again: fill(n, false),
  };
}

// Replay the log. Stops at the first entry that isn't legal (it should never happen: entries
// are checked before they are added).
function replay(g) {
  const n = g.seats.length;
  const dealt = deal(g.rules, g.seed, n);
  const hands = dealt.hands.map((h) => h.slice());
  const played = fill(n, 0);
  const bombs = fill(n, 0);
  const gave = fill(n, null); // the tribute card each player gave
  let last = fill(n, null); // what each player did most recently in this round
  let round = []; // the plays of this round, in order: { by, cards, play }
  let turn = g.first;
  let table = null; // { by, cards, play } the cards to beat, or null when leading
  let passes = 0; // passes in a row since the table's play
  let winner = null;
  let gifts = g.tribute ? 0 : 2; // tribute gifts made so far; play starts after two
  let ok = 0;
  for (const e of g.log) {
    if (winner !== null || !e || e.by !== turn || !Array.isArray(e.cards)) break;
    const next = (turn + 1) % n;
    if (gifts < 2) {
      const to = gifts === 0 ? g.tribute.to : g.tribute.from;
      const c = e.cards[0];
      if (e.cards.length !== 1 || hands[turn].indexOf(c) < 0) break;
      hands[turn] = hands[turn].filter((x) => x !== c);
      hands[to] = hands[to].concat([c]).sort(byNum);
      gave[turn] = c;
      gifts++;
      turn = to;
    } else if (e.cards.length === 0) {
      if (!table) break;
      if (g.rules.must && canBeat(hands[turn], g.rules, table.play, hands[next].length === 1)) break;
      last[turn] = { pass: true };
      passes++;
      turn = next;
      // Everyone else passed: the round is over and whoever played last leads (it is their turn).
      if (passes >= n - 1) {
        table = null;
        passes = 0;
      }
    } else {
      if (playProblem(hands[turn], e.cards, g.rules, table ? table.play : null, hands[next].length === 1)) break;
      const play = readPlay(e.cards, g.rules, table ? table.play : null);
      if (!table) {
        last = fill(n, null); // a new round
        round = [];
      }
      hands[turn] = hands[turn].filter((c) => e.cards.indexOf(c) < 0);
      played[turn] += e.cards.length;
      // A bomb scores unless someone answers it with a bigger one.
      if (table && table.play.type === 'bomb' && play.type === 'bomb') bombs[table.by]--;
      if (play.type === 'bomb') bombs[turn]++;
      table = { by: turn, cards: e.cards.slice().sort(byNum), play };
      last[turn] = { cards: table.cards, play };
      round.push(table);
      passes = 0;
      if (hands[turn].length === 0) winner = turn;
      turn = next;
    }
    ok++;
  }
  return { n, hands, played, bombs, turn, table, winner, last, round, gave, tribute: gifts < 2, ok, rest: dealt.rest };
}

// Giving up ends the game: the player with the fewest cards wins (on a tie, the first after the
// one who gave up).
function resignWinner(d, quitter) {
  let best = null;
  for (let k = 1; k < d.n; k++) {
    const s = (quitter + k) % d.n;
    if (best === null || d.hands[s].length < d.hands[best].length) best = s;
  }
  return best;
}

function logKey(log) {
  let k = '';
  for (const e of log) k += (e && e.by) + ':' + (e && Array.isArray(e.cards) ? e.cards.join('.') : '') + '|';
  return k;
}

const cache = typeof WeakMap === 'function' ? new WeakMap() : null;

// Everything the screen needs about a game, derived from the log.
export function info(g) {
  const t = g.tribute ? g.tribute.from + '>' + g.tribute.to : '-';
  const r = g.rules;
  const key = [g.started, g.seed, g.seats.length, g.first, t, r.deck, r.jokers, r.must, g.resign, logKey(g.log)].join(';');
  if (cache) {
    const hit = cache.get(g);
    if (hit && hit.key === key) return hit.d;
  }
  let d;
  if (!g.started) {
    const n = g.seats.length;
    d = { n, hands: fill(n, []), played: fill(n, 0), bombs: fill(n, 0), turn: 0, table: null, winner: null };
    d.last = fill(n, null);
    d.round = [];
    d.gave = fill(n, null);
    d.rest = [];
    d.phase = 'lobby';
    d.result = null;
  } else {
    d = replay(g);
    if (d.winner === null && g.resign !== null && g.resign !== undefined) d.winner = resignWinner(d, g.resign);
    d.phase = d.winner !== null ? 'over' : d.tribute ? 'tribute' : 'play';
    d.result = d.winner !== null ? scoreOf(d, g) : null;
  }
  if (cache) cache.set(g, { key, d });
  return d;
}

// Every loser pays the winner one point per card still in hand, double if they never played a
// card, and nothing if they were down to one card. After giving up, only the one who gave up pays.
// Each bomb that nobody beat with a bigger one wins BOMB_POINTS from every other player. `net` is
// what the game adds to each player's score.
export function scoreOf(d, g) {
  const n = d.n;
  const w = d.winner;
  const quit = g.resign !== null && g.resign !== undefined;
  const left = d.hands.map((h) => h.length);
  const spring = fill(n, false);
  const pay = fill(n, 0);
  const bomb = fill(n, 0);
  const net = fill(n, 0);
  for (let s = 0; s < n; s++) {
    if (s === w || (quit && s !== g.resign)) continue;
    spring[s] = !quit && d.played[s] === 0;
    pay[s] = left[s] === 1 ? 0 : left[s] * (spring[s] ? 2 : 1);
    net[s] -= pay[s];
    net[w] += pay[s];
  }
  for (let b = 0; b < n; b++) {
    if (!d.bombs[b]) continue;
    const each = d.bombs[b] * BOMB_POINTS;
    bomb[b] = each * (n - 1);
    for (let s = 0; s < n; s++) {
      if (s === b) continue;
      net[s] -= each;
      net[b] += each;
    }
  }
  return { winner: w, quit, left, spring, pay, bomb, net };
}

// Who pays the tribute next game: whoever gave up, or the loser with the most cards left (on a
// tie, the first after the winner).
export function biggestLoser(d, g) {
  if (g.resign !== null && g.resign !== undefined) return g.resign;
  let best = null;
  for (let k = 1; k < d.n; k++) {
    const s = (d.winner + k) % d.n;
    if (best === null || d.hands[s].length > d.hands[best].length) best = s;
  }
  return best;
}

export function tallyAfter(g) {
  const d = info(g);
  const t = { pts: g.tally.pts.slice(), n: g.tally.n };
  if (d.result) {
    for (let s = 0; s < t.pts.length; s++) t.pts[s] += d.result.net[s];
    t.n++;
  }
  return t;
}

export function nextSeat(d, s) {
  return (s + 1) % d.n;
}

// The next player has one card left (so a single must be your highest).
export function nextOne(d, me) {
  return d.hands[nextSeat(d, me)].length === 1;
}

export function canPass(g, d, me) {
  if (d.phase !== 'play' || d.turn !== me || !d.table) return false;
  return !g.rules.must || !canBeat(d.hands[me], g.rules, d.table.play, nextOne(d, me));
}

// Why `me` can't play these cards now, or ''. During the tribute, "playing" a card gives it.
export function moveProblem(g, me, cards) {
  const d = info(g);
  if (d.phase === 'over' || d.phase === 'lobby') return 'The game is over.';
  if (d.turn !== me) return 'Wait for your turn.';
  if (d.phase === 'tribute') {
    if (cards.length !== 1) return 'Pick one card to give.';
    return d.hands[me].indexOf(cards[0]) >= 0 ? '' : 'That card is not in your hand.';
  }
  return playProblem(d.hands[me], cards, g.rules, d.table ? d.table.play : null, nextOne(d, me));
}

export function play(g, me, cards) {
  if (moveProblem(g, me, cards)) return false;
  g.log.push({ by: me, cards: cards.slice().sort(byNum) });
  return true;
}

export function pass(g, me) {
  if (!canPass(g, info(g), me)) return false;
  g.log.push({ by: me, cards: [] });
  return true;
}

// Has anything happened that would be lost by starting over?
export function inProgress(g) {
  return g.started && g.log.length > 0 && info(g).phase !== 'over';
}

// Host only: start the next game once everyone asked for one. The winner leads, unless the
// biggest loser pays the tribute.
export function hostAdvance(g, roomSeed) {
  if (!g.started) return g;
  const d = info(g);
  if (d.phase === 'over' && g.again.every(Boolean)) {
    const from = biggestLoser(d, g);
    return newGame(g.gid + 1, g.rules, dealSeed(roomSeed, g.gid + 1), g.seats, d.winner, tallyAfter(g), {
      from,
      to: d.winner,
    });
  }
  return g;
}

// Cards nobody can see: the face-down rest of the deck plus the other players' hands, except the
// tribute card you gave. Used by the card counter, which shows how many of each rank are still
// out of sight.
export function unseen(g, d, me) {
  const n = fill(15, 0);
  for (let s = 0; s < d.n; s++) {
    if (s === me) continue;
    d.hands[s].forEach((c) => {
      if (c !== d.gave[me]) n[rankOf(c)]++;
    });
  }
  d.rest.forEach((c) => n[rankOf(c)]++);
  return n;
}

// ---- seats (host) ------------------------------------------------------------------------

// A device the host hasn't seated asks to play. Before the deal it takes a free seat; after it,
// only a seat whose player has gone (a new device for the same person). Returns the seat or -1.
export function admit(g, id, name, online) {
  if (!g.started) {
    if (g.seats.length >= MAX_SEATS) return -1;
    g.seats.push({ id, name: cleanName(name) });
    g.again.push(false);
    g.tally.pts.push(0);
    return g.seats.length - 1;
  }
  for (let s = 1; s < g.seats.length; s++) {
    if (!online(g.seats[s].id)) {
      g.seats[s] = { id, name: cleanName(name) };
      return s;
    }
  }
  return -1;
}

// Before the deal, drop seats whose players left. Returns true if any went.
export function dropSeats(g, gone) {
  if (g.started) return false;
  const keep = [];
  for (let s = 0; s < g.seats.length; s++) if (s === 0 || !gone(g.seats[s].id)) keep.push(g.seats[s]);
  if (keep.length === g.seats.length) return false;
  g.seats = keep;
  g.again = fill(keep.length, false);
  g.tally = newTally(keep.length);
  return true;
}

// ---- sync ----------------------------------------------------------------------------------

function cleanCards(cards) {
  if (!Array.isArray(cards) || cards.length > 20) return null;
  for (const c of cards) if (!Number.isInteger(c) || c < 0 || c > BIG_JOKER) return null;
  return cards.slice().sort(byNum);
}

// What a guest tells the host: its name, and its own turns and choices in this game.
export function guestState(g, me, name) {
  return {
    name,
    gid: g.gid,
    log: g.log,
    again: me >= 0 && Boolean(g.again[me]),
    resign: me >= 0 && g.resign === me ? me : null,
  };
}

// Host: take what the guest in `seat` sent. Only that seat's own turns and choices count.
// Returns true if the game changed.
export function hostMerge(g, seat, msg) {
  let changed = false;
  if (typeof msg.name === 'string') {
    const name = cleanName(msg.name);
    if (g.seats[seat].name !== name) {
      g.seats[seat].name = name;
      changed = true;
    }
  }
  if (!g.started || msg.gid !== g.gid) return changed;
  const phase = info(g).phase;
  if (msg.again === true && !g.again[seat] && phase === 'over') {
    g.again[seat] = true;
    changed = true;
  }
  if (msg.resign === seat && (g.resign === null || g.resign === undefined) && phase !== 'over') {
    g.resign = seat;
    changed = true;
  }
  const theirs = Array.isArray(msg.log) ? msg.log : [];
  for (let i = 0; i < theirs.length; i++) {
    const b = theirs[i];
    const cards = b ? cleanCards(b.cards) : null;
    if (!b || !cards) break;
    const a = g.log[i];
    if (a) {
      if (a.by !== b.by || a.cards.join() !== cards.join()) break;
      continue;
    }
    if (b.by !== seat) break; // a guest only adds its own turns
    const ok = cards.length ? play(g, seat, cards) : pass(g, seat);
    if (!ok) break;
    changed = true;
  }
  return changed;
}

function validGame(h) {
  if (!h || typeof h !== 'object' || !Number.isInteger(h.gid) || !Array.isArray(h.seats)) return false;
  if (h.seats.length < 1 || h.seats.length > MAX_SEATS || !Array.isArray(h.log) || !Array.isArray(h.again)) return false;
  if (!h.tally || !Array.isArray(h.tally.pts)) return false;
  return h.seats.every((p) => p && typeof p.id === 'string');
}

function cleanGame(h) {
  const n = h.seats.length;
  const t = h.tribute;
  const tribute = t && Number.isInteger(t.from) && Number.isInteger(t.to) ? { from: t.from, to: t.to } : null;
  const log = [];
  for (const e of h.log) {
    const cards = e ? cleanCards(e.cards) : null;
    if (!cards || !Number.isInteger(e.by) || e.by < 0 || e.by >= n) break;
    log.push({ by: e.by, cards });
  }
  const num = (x) => (typeof x === 'number' && isFinite(x) ? Math.round(x) : 0);
  const pts = [];
  for (let s = 0; s < n; s++) pts.push(num(h.tally.pts[s]));
  const again = [];
  for (let s = 0; s < n; s++) again.push(h.again[s] === true);
  return {
    gid: h.gid,
    rules: normalizeRules(h.rules),
    seed: h.seed >>> 0,
    seats: copySeats(h.seats),
    started: h.started === true,
    first: Number.isInteger(h.first) && h.first >= 0 && h.first < n ? h.first : 0,
    tribute,
    tally: { pts, n: num(h.tally.n) },
    log,
    resign: Number.isInteger(h.resign) && h.resign >= 0 && h.resign < n ? h.resign : null,
    again,
  };
}

function sameDeal(a, b) {
  if (a.gid !== b.gid || a.seed !== b.seed || a.started !== b.started || a.first !== b.first) return false;
  if (a.seats.length !== b.seats.length || a.seats.some((p, s) => p.id !== b.seats[s].id)) return false;
  const r = a.rules;
  const q = b.rules;
  if (r.deck !== q.deck || r.jokers !== q.jokers || r.must !== q.must) return false;
  const ta = a.tribute ? a.tribute.from + '>' + a.tribute.to : '';
  const tb = b.tribute ? b.tribute.from + '>' + b.tribute.to : '';
  return ta === tb;
}

// Guest: take the host's game, keeping a turn or choice of our own that the host hasn't got yet.
// `acked`: the host had already read our latest state, so anything it doesn't have, it refused.
// Returns { game, changed, reset }.
export function guestAdopt(mine, myId, hostGame, acked) {
  if (!validGame(hostGame)) return { game: mine, changed: false, reset: false };
  const h = cleanGame(hostGame);
  if (!mine || !sameDeal(mine, h)) return { game: h, changed: true, reset: !mine || mine.gid !== h.gid };
  let changed = false;
  const me = seatOf(h, myId);
  h.seats.forEach((p, s) => {
    if (mine.seats[s].name !== p.name) {
      mine.seats[s].name = p.name;
      changed = true;
    }
  });
  if (mine.tally.n !== h.tally.n || mine.tally.pts.join() !== h.tally.pts.join()) {
    mine.tally = h.tally;
    changed = true;
  }
  let common = 0;
  const same = (a, b) => a.by === b.by && a.cards.join() === b.cards.join();
  while (common < mine.log.length && common < h.log.length && same(mine.log[common], h.log[common])) common++;
  if (common < mine.log.length && (common < h.log.length || acked)) {
    mine.log = h.log; // we disagree: the host decides
    changed = true;
  } else if (h.log.length > mine.log.length) {
    mine.log = mine.log.concat(h.log.slice(common));
    changed = true;
  }
  for (let s = 0; s < h.again.length; s++) {
    const v = s === me && !acked ? mine.again[s] || h.again[s] : h.again[s];
    if (mine.again[s] !== v) {
      mine.again[s] = v;
      changed = true;
    }
  }
  if ((h.resign !== null || acked) && mine.resign !== h.resign) {
    mine.resign = h.resign;
    changed = true;
  }
  return { game: mine, changed, reset: false };
}
