// Pao De Kuai (跑得快, "Run Fast") rules as plain functions: the deck, the deal, what a set of cards
// counts as, what beats what, and the plays a hand can make. No DOM, so it runs in Node tests too.
//
// A card is a number: rank * 4 + suit for 3 … K, A, 2, then 52 for the small joker and 53 for the
// big joker. Ranks run 3 (lowest) … K, A, 2, small joker, big joker (highest); suits are only used
// to tell cards apart and to pick who leads the first game.

export const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2', 'Small joker', 'Big joker'];
export const RANK_WORDS = ['3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King', 'Ace', '2', 'small joker', 'big joker'];
export const SUITS = ['♠', '♥', '♣', '♦'];
export const SUIT_NAMES = ['spades', 'hearts', 'clubs', 'diamonds'];
export const K = 10;
export const A = 11;
export const TWO = 12;
export const SJ = 13; // small joker
export const BJ = 14; // big joker
export const SMALL_JOKER = 52;
export const BIG_JOKER = 53;

const S = 0; // spades
const H = 1; // hearts
const C = 2; // clubs
const D = 3; // diamonds

export function card(rank, suit) {
  return rank * 4 + suit;
}

export function rankOf(c) {
  return c >= SMALL_JOKER ? c - SMALL_JOKER + SJ : c >> 2;
}

// -1 for a joker.
export function suitOf(c) {
  return c >= SMALL_JOKER ? -1 : c & 3;
}

export function isJoker(c) {
  return c >= SMALL_JOKER;
}

// The big joker is the coloured one, as on real cards.
export function isRed(c) {
  const s = suitOf(c);
  return s === H || s === D || c === BIG_JOKER;
}

export function cardName(c) {
  return isJoker(c) ? RANKS[rankOf(c)] : RANKS[rankOf(c)] + SUITS[suitOf(c)];
}

// ---- rules the host can pick ------------------------------------------------------------

// deck '16': 48 cards, 16 each. deck '15': 45 cards, 15 each. See DECKS.
// jokers: add the small and big joker to the deck (a house rule; traditional Run Fast has none).
// must: if you can beat the cards on the table you have to (有牌必压). Off by default: players
// expect to be able to hold cards back, so the host has to switch it on.
export const DEFAULT_RULES = { deck: '16', jokers: true, must: false };

export const RULE_CHOICES = {
  deck: [
    ['16', '16 cards each'],
    ['15', '15 cards each'],
  ],
  jokers: [
    [true, 'With jokers'],
    [false, 'No jokers'],
  ],
  must: [
    [false, 'May always pass'],
    [true, 'Must beat if you can'],
  ],
};

export function normalizeRules(r) {
  const x = r && typeof r === 'object' ? r : {};
  return {
    deck: x.deck === '15' ? '15' : '16',
    jokers: x.jokers !== false,
    must: x.must === true,
  };
}

export function sameRules(a, b) {
  return a.deck === b.deck && a.jokers === b.jokers && a.must === b.must;
}

// n: how many players (the hands are smaller with four).
export function rulesSummary(r, n) {
  return (
    handSize(r, n) + ' cards each' + ' · ' + (r.jokers ? 'with jokers' : 'no jokers') + ' · ' +
    (r.must ? 'must beat if you can' : 'may always pass')
  );
}

export const DECKS = {
  // Remove ♥2 ♣2 ♦2 (keep ♠2) and ♠A. Three aces together count as a bomb.
  '16': { per: 16, removed: [card(TWO, H), card(TWO, C), card(TWO, D), card(A, S)], tripleBomb: A },
  // Remove ♥2 ♣2 ♦2 and ♥A ♣A ♦A (keep ♠2, ♠A) and one king. No three-card bomb.
  '15': {
    per: 15,
    removed: [card(TWO, H), card(TWO, C), card(TWO, D), card(A, H), card(A, C), card(A, D), card(K, S)],
    tripleBomb: null,
  },
};

export function deckFor(rules) {
  const spec = DECKS[rules.deck] || DECKS['16'];
  const out = [];
  for (let c = 0; c < 52; c++) if (spec.removed.indexOf(c) < 0) out.push(c);
  if (rules.jokers) out.push(SMALL_JOKER, BIG_JOKER);
  return out;
}

// Cards each for n players (2 to 4): the deck's full hand for 2 or 3, four fewer for 4.
export function handSize(rules, n) {
  const per = (DECKS[rules.deck] || DECKS['16']).per;
  return n >= 4 ? per - 4 : per;
}

// ---- dealing ---------------------------------------------------------------------------

// Small, fast, seedable PRNG (mulberry32): both devices deal the same hands from the same seed.
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function byRank(a, b) {
  return a - b;
}

// Deal n hands (2 by default); the rest of the deck stays face down for the whole game.
export function deal(rules, seed, n) {
  const players = n || 2;
  const deck = deckFor(rules);
  const rand = rng(seed);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = deck[i];
    deck[i] = deck[j];
    deck[j] = t;
  }
  const per = handSize(rules, players);
  const hands = [];
  for (let i = 0; i < players; i++) hands.push(deck.slice(i * per, (i + 1) * per).sort(byRank));
  return { hands, rest: deck.slice(players * per).sort(byRank) };
}

// The first game is led by whoever holds ♠3; if ♠3 is in the face-down pile, ♠4, and so on.
// Returns a seat number.
export function firstLeader(dealt) {
  for (let r = 0; r <= TWO; r++) {
    const c = card(r, S);
    for (let s = 0; s < dealt.hands.length; s++) if (dealt.hands[s].indexOf(c) >= 0) return s;
  }
  return 0;
}

// ---- combinations ----------------------------------------------------------------------

export function counts(cards) {
  const n = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const c of cards) n[rankOf(c)]++;
  return n;
}

function isTripleBomb(rank, rules) {
  return (DECKS[rules.deck] || DECKS['16']).tripleBomb === rank;
}

// Every way `cards` can be read as one play.
// A reading is { type, rank, len, kick, n }: rank is the highest rank of the main part, len the
// number of ranks in a run, kick the number of extra cards (for a triple: 0, 1, or 2 as a pair).
export function readings(cards, rules) {
  const n = cards.length;
  const out = [];
  if (!n) return out;
  const cnt = counts(cards);
  const ranks = [];
  for (let r = 0; r <= BJ; r++) if (cnt[r]) ranks.push(r);
  const top = ranks[ranks.length - 1];

  // Both jokers together: the biggest bomb of all.
  if (n === 2 && cnt[SJ] && cnt[BJ]) return [{ type: 'bomb', rank: BJ, len: 1, kick: 0, n }];

  if (ranks.length === 1) {
    const k = cnt[top];
    if (k === 1) out.push({ type: 'single', rank: top, len: 1, kick: 0, n });
    else if (k === 2) out.push({ type: 'pair', rank: top, len: 1, kick: 0, n });
    else if (k === 4) out.push({ type: 'bomb', rank: top, len: 1, kick: 0, n });
    else if (k === 3) {
      if (isTripleBomb(top, rules)) out.push({ type: 'bomb', rank: top, len: 1, kick: 0, n });
      else out.push({ type: 'trio', rank: top, len: 1, kick: 0, n });
    }
    return out;
  }

  let run = true;
  for (let i = 1; i < ranks.length; i++) if (ranks[i] !== ranks[i - 1] + 1) run = false;
  if (run && top <= A) {
    if (n >= 4 && ranks.every((r) => cnt[r] === 1)) out.push({ type: 'straight', rank: top, len: n, kick: 0, n });
    if (ranks.length >= 3 && ranks.every((r) => cnt[r] === 2)) {
      out.push({ type: 'pairs', rank: top, len: ranks.length, kick: 0, n });
    }
  }

  // A triple alone, with one card, or with a pair. A plane is two or more triples in a row: alone,
  // with one card per triple, or with one pair per triple.
  for (let lo = 0; lo <= A; lo++) {
    if (cnt[lo] < 3 || isTripleBomb(lo, rules)) continue;
    for (let hi = lo; hi <= A && cnt[hi] >= 3 && !isTripleBomb(hi, rules); hi++) {
      const len = hi - lo + 1;
      const kick = n - 3 * len;
      if (kick < 0) break;
      if (kick === 0 || kick === len || (kick === 2 * len && restIsPairs(cnt, lo, hi))) {
        out.push({ type: len === 1 ? 'trio' : 'plane', rank: hi, len, kick, n });
      }
    }
  }
  return out;
}

// After taking three of each rank lo..hi, is what's left made only of pairs?
function restIsPairs(cnt, lo, hi) {
  for (let r = 0; r <= BJ; r++) {
    const left = cnt[r] - (r >= lo && r <= hi ? 3 : 0);
    if (left % 2) return false;
  }
  return true;
}

// Why these cards make no play at all, in words a child can follow.
export function noPlayReason(cards) {
  const cnt = counts(cards);
  const ranks = [];
  for (let r = 0; r <= BJ; r++) if (cnt[r]) ranks.push(r);
  const top = ranks[ranks.length - 1];
  let run = true;
  for (let i = 1; i < ranks.length; i++) if (ranks[i] !== ranks[i - 1] + 1) run = false;
  if (run && top <= A && ranks.length === 2 && ranks.every((r) => cnt[r] === 2)) return 'Pairs in a row need at least 3 pairs.';
  if (run && ranks.length >= 2 && ranks.every((r) => cnt[r] === 1)) {
    return top <= A ? 'A straight needs at least 4 cards.' : 'A straight can’t have a 2 or a joker.';
  }
  if (ranks.some((r) => cnt[r] >= 3)) return 'A triple goes alone, with 1 card, or with a pair.';
  return 'Those cards don’t make a play.';
}

// Does play `p` beat `table` (null when leading)?
export function beats(p, table) {
  if (!table) return true;
  if (p.type === 'bomb') return table.type !== 'bomb' || p.rank > table.rank;
  if (table.type === 'bomb') return false;
  return p.type === table.type && p.len === table.len && p.kick === table.kick && p.rank > table.rank;
}

// The reading used for these cards: the first that beats the table. Deterministic, so both
// devices read a play the same way.
export function readPlay(cards, rules, table) {
  const rs = readings(cards, rules);
  for (const r of rs) if (beats(r, table)) return r;
  return null;
}

export function describe(p) {
  if (!p) return '';
  const w = RANK_WORDS[p.rank];
  const plural = w + 's';
  if (p.type === 'single') return p.rank >= SJ ? 'The ' + w : 'Single ' + w;
  if (p.type === 'pair') return 'Pair of ' + plural;
  if (p.type === 'pairs') return p.len + ' pairs in a row';
  if (p.type === 'straight') return 'Straight of ' + p.len;
  if (p.type === 'bomb') return p.rank === BJ ? 'BOMB! Both jokers' : 'BOMB! ' + p.n + ' ' + plural;
  if (p.type === 'trio') return 'Three ' + plural + extraWords(p);
  if (p.type === 'plane') return 'Plane: ' + p.len + ' triples' + extraWords(p);
  return '';
}

// What goes with a triple or plane: ' + 1', ' + a pair', ' + 2 cards', ' + 2 pairs', or nothing.
function extraWords(p) {
  if (!p.kick) return '';
  if (p.kick === p.len) return p.len === 1 ? ' + 1' : ' + ' + p.len + ' cards';
  return p.len === 1 ? ' + a pair' : ' + ' + p.len + ' pairs';
}

export function highest(hand) {
  let best = -1;
  for (const c of hand) if (rankOf(c) > best) best = rankOf(c);
  return best;
}

// Why these cards can't be played now, or '' if they can.
// oppOne: the next player has one card left, so a single must be your highest card.
export function playProblem(hand, cards, rules, table, oppOne) {
  if (!cards.length) return 'Pick some cards first.';
  const left = hand.slice();
  for (const c of cards) {
    const i = left.indexOf(c);
    if (i < 0) return 'That card is not in your hand.';
    left.splice(i, 1);
  }
  const rs = readings(cards, rules);
  if (!rs.length) return noPlayReason(cards);
  const p = readPlay(cards, rules, table);
  if (!p) {
    const t = rs[0];
    const sameShape = t.type === table.type && t.len === table.len && t.kick === table.kick;
    if (t.type !== 'bomb' && table.type !== 'bomb' && !sameShape) {
      return 'You need ' + shapeWord(table) + ' (or a bomb).';
    }
    return 'Not high enough to beat ' + describe(table) + '.';
  }
  if (oppOne && p.type === 'single' && p.rank < highest(hand)) {
    return 'The next player has 1 card left: a single must be your highest (' + RANKS[highest(hand)] + ').';
  }
  return '';
}

export function shapeWord(p) {
  if (p.type === 'single') return 'one card';
  if (p.type === 'pair') return 'a pair';
  if (p.type === 'pairs') return p.len + ' pairs in a row';
  if (p.type === 'straight') return 'a straight of ' + p.len;
  if (p.type === 'trio') return 'three of a kind' + extraWords(p);
  if (p.type === 'plane') return p.len + ' triples in a row' + extraWords(p);
  return 'a bigger bomb';
}

// ---- finding plays (hints, and "can you beat it?") --------------------------------------------

function byRankGroups(hand) {
  const g = [[], [], [], [], [], [], [], [], [], [], [], [], [], [], []];
  for (const c of hand.slice().sort(byRank)) g[rankOf(c)].push(c);
  return g;
}

// Pick k extra cards from outside `skip` ranks: lone cards first, then pairs, then triples,
// lowest first, and break a bomb (or split the two jokers) only as a last resort.
function extras(groups, skip, k) {
  const pool = [];
  const rocket = groups[SJ].length && groups[BJ].length;
  for (let r = 0; r <= BJ; r++) {
    if (skip.indexOf(r) >= 0) continue;
    const n = groups[r].length;
    const cost = n >= 4 || (rocket && r >= SJ) ? 3 : n - 1;
    groups[r].forEach((c) => pool.push({ c, key: cost * 100 + r }));
  }
  pool.sort((a, b) => a.key - b.key);
  return pool.length >= k ? pool.slice(0, k).map((x) => x.c) : null;
}

// Pick k pairs from outside `skip` ranks: real pairs first, then from triples, lowest first, and
// break a bomb only as a last resort.
function extraPairs(groups, skip, k) {
  const pool = [];
  for (let r = 0; r <= TWO; r++) {
    const n = groups[r].length;
    if (skip.indexOf(r) >= 0 || n < 2) continue;
    pool.push({ r, key: (n >= 4 ? 3 : n - 2) * 100 + r });
  }
  pool.sort((a, b) => a.key - b.key);
  if (pool.length < k) return null;
  return [].concat.apply([], pool.slice(0, k).map((x) => groups[x.r].slice(0, 2)));
}

// A triple or plane body alone, with one card per triple, and with one pair per triple.
function withExtras(add, groups, body, span) {
  add(body);
  const ones = extras(groups, span, span.length);
  if (ones) add(body.concat(ones));
  const pairs = extraPairs(groups, span, span.length);
  if (pairs) add(body.concat(pairs));
}

// Candidate plays for `hand`, as arrays of cards. With a table, only plays that beat it.
// Ordered from the cheapest; a play that empties the hand comes first.
export function plays(hand, rules, table, oppOne) {
  const groups = byRankGroups(hand);
  const cnt = groups.map((g) => g.length);
  const out = [];
  const seen = {};
  const add = (cards) => {
    if (!cards || !cards.length) return;
    const key = cards.slice().sort(byRank).join(',');
    if (seen[key]) return;
    const p = readPlay(cards, rules, table);
    if (!p) return;
    if (oppOne && p.type === 'single' && p.rank < highest(hand)) return;
    seen[key] = true;
    out.push({ cards: cards.slice().sort(byRank), play: p });
  };
  const want = (type) => !table || table.type === type;

  add(hand.slice()); // everything at once, if that is a play

  for (let r = 0; r <= BJ; r++) {
    const g = groups[r];
    if (want('single') && g.length >= 1) add([g[0]]);
    if (want('pair') && g.length >= 2) add(g.slice(0, 2));
    if (want('trio') && g.length >= 3 && !isTripleBomb(r, rules)) withExtras(add, groups, g.slice(0, 3), [r]);
  }
  // Runs: straights, pairs in a row, planes.
  for (let lo = 0; lo <= A; lo++) {
    for (let hi = lo; hi <= A; hi++) {
      const len = hi - lo + 1;
      let ok1 = true;
      let ok2 = true;
      let ok3 = true;
      for (let r = lo; r <= hi; r++) {
        if (cnt[r] < 1) ok1 = false;
        if (cnt[r] < 2) ok2 = false;
        if (cnt[r] < 3) ok3 = false;
      }
      if (!ok1) break;
      const span = [];
      for (let r = lo; r <= hi; r++) span.push(r);
      if (len >= 4 && want('straight') && (!table || table.len === len)) add(span.map((r) => groups[r][0]));
      if (ok2 && len >= 3 && want('pairs') && (!table || table.len === len)) {
        add([].concat.apply([], span.map((r) => groups[r].slice(0, 2))));
      }
      if (ok3 && len >= 2 && want('plane') && (!table || table.len === len)) {
        withExtras(add, groups, [].concat.apply([], span.map((r) => groups[r].slice(0, 3))), span);
      }
    }
  }
  // Bombs last: four of a kind, the three-card bomb of this deck, and both jokers.
  const tb = (DECKS[rules.deck] || DECKS['16']).tripleBomb;
  for (let r = 0; r <= TWO; r++) {
    if (cnt[r] === 4 || (r === tb && cnt[r] === 3)) add(groups[r].slice());
  }
  if (cnt[SJ] && cnt[BJ]) add([SMALL_JOKER, BIG_JOKER]);

  const typeOrder = { single: 0, pair: 1, trio: 2, pairs: 3, straight: 4, plane: 5, bomb: 9 };
  out.forEach((x, i) => {
    x.i = i;
  });
  out.sort((a, b) => {
    const wa = a.cards.length === hand.length ? 0 : 1;
    const wb = b.cards.length === hand.length ? 0 : 1;
    if (wa !== wb) return wa - wb;
    const ba = a.play.type === 'bomb' ? 1 : 0;
    const bb = b.play.type === 'bomb' ? 1 : 0;
    if (ba !== bb) return ba - bb;
    if (table) return a.play.rank - b.play.rank || a.i - b.i;
    // Leading: get rid of the lowest cards, in the biggest group that holds them.
    const la = rankOf(a.cards[0]);
    const lb = rankOf(b.cards[0]);
    if (la !== lb) return la - lb;
    if (a.cards.length !== b.cards.length) return b.cards.length - a.cards.length;
    return typeOrder[a.play.type] - typeOrder[b.play.type];
  });
  return out;
}

export function canBeat(hand, rules, table, oppOne) {
  return plays(hand, rules, table, oppOne).length > 0;
}
