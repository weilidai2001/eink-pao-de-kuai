// Pao De Kuai (跑得快, "Run Fast") rules as plain functions: the deck, the deal, what a set of cards
// counts as, what beats what, and the plays a hand can make. No DOM, so it runs in Node tests too.
//
// A card is a number: rank * 4 + suit. Ranks run 3 (lowest) … K, A, 2 (highest); suits are only used
// to tell cards apart and to pick who leads the first game.

export const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
export const RANK_WORDS = ['3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King', 'Ace', '2'];
export const SUITS = ['♠', '♥', '♣', '♦'];
export const SUIT_NAMES = ['spades', 'hearts', 'clubs', 'diamonds'];
export const K = 10;
export const A = 11;
export const TWO = 12;

const S = 0; // spades
const H = 1; // hearts
const C = 2; // clubs
const D = 3; // diamonds

export function card(rank, suit) {
  return rank * 4 + suit;
}

export function rankOf(c) {
  return c >> 2;
}

export function suitOf(c) {
  return c & 3;
}

export function isRed(c) {
  const s = suitOf(c);
  return s === H || s === D;
}

export function cardName(c) {
  return RANKS[rankOf(c)] + SUITS[suitOf(c)];
}

export function other(p) {
  return p === 'h' ? 'g' : 'h';
}

// ---- rules the host can pick ------------------------------------------------------------

// deck '16': 48 cards, 16 each. deck '15': 45 cards, 15 each. See DECKS.
// must: if you can beat the cards on the table you have to (有牌必压); otherwise you may pass.
export const DEFAULT_RULES = { deck: '16', must: true };

export const RULE_CHOICES = {
  deck: [
    ['16', '16 cards each'],
    ['15', '15 cards each'],
  ],
  must: [
    [true, 'Must beat if you can'],
    [false, 'May always pass'],
  ],
};

export function normalizeRules(r) {
  const x = r && typeof r === 'object' ? r : {};
  return {
    deck: x.deck === '15' ? '15' : '16',
    must: x.must !== false,
  };
}

export function sameRules(a, b) {
  return a.deck === b.deck && a.must === b.must;
}

export function rulesSummary(r) {
  return (r.deck === '15' ? '15 cards each' : '16 cards each') + ' · ' + (r.must ? 'must beat if you can' : 'may always pass');
}

export const DECKS = {
  // No jokers; remove ♥2 ♣2 ♦2 (keep ♠2) and ♠A. Three aces together count as a bomb.
  '16': { per: 16, removed: [card(TWO, H), card(TWO, C), card(TWO, D), card(A, S)], tripleBomb: A },
  // No jokers; remove ♥2 ♣2 ♦2 and ♥A ♣A ♦A (keep ♠2, ♠A) and one king. No three-card bomb.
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
  return out;
}

export function handSize(rules) {
  return (DECKS[rules.deck] || DECKS['16']).per;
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

// Deal two hands; the rest of the deck stays face down for the whole game (a third, empty seat).
export function deal(rules, seed) {
  const deck = deckFor(rules);
  const rand = rng(seed);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = deck[i];
    deck[i] = deck[j];
    deck[j] = t;
  }
  const per = handSize(rules);
  return {
    h: deck.slice(0, per).sort(byRank),
    g: deck.slice(per, 2 * per).sort(byRank),
    rest: deck.slice(2 * per).sort(byRank),
  };
}

// The first game is led by whoever holds ♠3; if ♠3 is in the face-down pile, ♠4, and so on.
export function firstLeader(hands) {
  for (let r = 0; r <= TWO; r++) {
    const c = card(r, S);
    if (hands.h.indexOf(c) >= 0) return 'h';
    if (hands.g.indexOf(c) >= 0) return 'g';
  }
  return 'h';
}

// ---- combinations ----------------------------------------------------------------------

export function counts(cards) {
  const n = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const c of cards) n[rankOf(c)]++;
  return n;
}

function isTripleBomb(rank, rules) {
  return (DECKS[rules.deck] || DECKS['16']).tripleBomb === rank;
}

// Every way `cards` can be read as one play. `whole` means these are all of the player's cards:
// only then may a triple go out with fewer than two extra cards, or a plane with fewer wings.
// A reading is { type, rank, len, kick, n }: rank is the highest rank of the main part, len the
// number of ranks in a run, kick the number of extra cards.
export function readings(cards, rules, whole) {
  const n = cards.length;
  const out = [];
  if (!n) return out;
  const cnt = counts(cards);
  const ranks = [];
  for (let r = 0; r <= TWO; r++) if (cnt[r]) ranks.push(r);
  const top = ranks[ranks.length - 1];

  if (ranks.length === 1) {
    const k = cnt[top];
    if (k === 1) out.push({ type: 'single', rank: top, len: 1, kick: 0, n });
    else if (k === 2) out.push({ type: 'pair', rank: top, len: 1, kick: 0, n });
    else if (k === 4) out.push({ type: 'bomb', rank: top, len: 1, kick: 0, n });
    else if (k === 3) {
      if (isTripleBomb(top, rules)) out.push({ type: 'bomb', rank: top, len: 1, kick: 0, n });
      else if (whole) out.push({ type: 'trio', rank: top, len: 1, kick: 0, n });
    }
    return out;
  }

  let run = true;
  for (let i = 1; i < ranks.length; i++) if (ranks[i] !== ranks[i - 1] + 1) run = false;
  if (run && top <= A) {
    if (n >= 5 && ranks.every((r) => cnt[r] === 1)) out.push({ type: 'straight', rank: top, len: n, kick: 0, n });
    if (ranks.every((r) => cnt[r] === 2)) out.push({ type: 'pairs', rank: top, len: ranks.length, kick: 0, n });
  }

  // A triple with two extra cards, or a plane: two or more triples in a row with two extras each.
  for (let lo = 0; lo <= A; lo++) {
    if (cnt[lo] < 3 || isTripleBomb(lo, rules)) continue;
    for (let hi = lo; hi <= A && cnt[hi] >= 3 && !isTripleBomb(hi, rules); hi++) {
      const len = hi - lo + 1;
      const kick = n - 3 * len;
      if (kick < 0) break;
      if (kick === 2 * len || (whole && kick < 2 * len)) {
        out.push({ type: len === 1 ? 'trio' : 'plane', rank: hi, len, kick, n });
      }
    }
  }
  return out;
}

// Does play `p` beat `table` (null when leading)?
export function beats(p, table) {
  if (!table) return true;
  if (p.type === 'bomb') return table.type !== 'bomb' || p.rank > table.rank;
  if (table.type === 'bomb') return false;
  return p.type === table.type && p.len === table.len && p.rank > table.rank && p.kick <= table.kick;
}

// The reading used for these cards: the first that beats the table. Deterministic, so both
// devices read a play the same way.
export function readPlay(cards, rules, whole, table) {
  const rs = readings(cards, rules, whole);
  for (const r of rs) if (beats(r, table)) return r;
  return null;
}

export function describe(p) {
  if (!p) return '';
  const w = RANK_WORDS[p.rank];
  const plural = w + 's';
  if (p.type === 'single') return 'Single ' + w;
  if (p.type === 'pair') return 'Pair of ' + plural;
  if (p.type === 'pairs') return p.len + ' pairs in a row';
  if (p.type === 'straight') return 'Straight of ' + p.len;
  if (p.type === 'bomb') return 'BOMB! ' + p.n + ' ' + plural;
  if (p.type === 'trio') return 'Three ' + plural + (p.kick ? ' + ' + p.kick : '');
  if (p.type === 'plane') return 'Plane: ' + p.len + ' triples' + (p.kick ? ' + ' + p.kick : '');
  return '';
}

export function highest(hand) {
  let best = -1;
  for (const c of hand) if (rankOf(c) > best) best = rankOf(c);
  return best;
}

// Why these cards can't be played now, or '' if they can.
// oppOne: the other player has one card left, so a single must be your highest card.
export function playProblem(hand, cards, rules, table, oppOne) {
  if (!cards.length) return 'Pick some cards first.';
  const left = hand.slice();
  for (const c of cards) {
    const i = left.indexOf(c);
    if (i < 0) return 'That card is not in your hand.';
    left.splice(i, 1);
  }
  const whole = left.length === 0;
  const rs = readings(cards, rules, whole);
  if (!rs.length) return 'Those cards don’t make a play.';
  const p = readPlay(cards, rules, whole, table);
  if (!p) {
    const t = rs[0];
    if (table && t.type !== 'bomb' && table.type !== 'bomb' && (t.type !== table.type || t.len !== table.len)) {
      return 'You need ' + shapeWord(table) + ' (or a bomb).';
    }
    return 'Not high enough to beat ' + describe(table) + '.';
  }
  if (oppOne && p.type === 'single' && p.rank < highest(hand)) {
    return 'They have 1 card left: a single must be your highest card (' + RANKS[highest(hand)] + ').';
  }
  return '';
}

export function shapeWord(p) {
  if (p.type === 'single') return 'one card';
  if (p.type === 'pair') return 'a pair';
  if (p.type === 'pairs') return p.len + ' pairs in a row';
  if (p.type === 'straight') return 'a straight of ' + p.len;
  if (p.type === 'trio') return 'three of a kind + 2';
  if (p.type === 'plane') return p.len + ' triples in a row + ' + 2 * p.len;
  return 'a bigger bomb';
}

// ---- finding plays (hints, and "can you beat it?") --------------------------------------------

function byRankGroups(hand) {
  const g = [[], [], [], [], [], [], [], [], [], [], [], [], []];
  for (const c of hand.slice().sort(byRank)) g[rankOf(c)].push(c);
  return g;
}

// Pick k extra cards from outside `skip` ranks: lone cards first, then pairs, then triples,
// lowest first, and break a bomb only as a last resort.
function extras(groups, skip, k) {
  const pool = [];
  for (let r = 0; r <= TWO; r++) {
    if (skip.indexOf(r) >= 0) continue;
    const n = groups[r].length;
    const cost = n >= 4 ? 3 : n - 1;
    groups[r].forEach((c) => pool.push({ c, key: cost * 100 + r }));
  }
  pool.sort((a, b) => a.key - b.key);
  return pool.length >= k ? pool.slice(0, k).map((x) => x.c) : null;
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
    const whole = cards.length === hand.length;
    const p = readPlay(cards, rules, whole, table);
    if (!p) return;
    if (oppOne && p.type === 'single' && p.rank < highest(hand)) return;
    seen[key] = true;
    out.push({ cards: cards.slice().sort(byRank), play: p });
  };
  const want = (type) => !table || table.type === type;

  add(hand.slice()); // everything at once, if that is a play

  for (let r = 0; r <= TWO; r++) {
    const g = groups[r];
    if (want('single') && g.length >= 1) add([g[0]]);
    if (want('pair') && g.length >= 2) add(g.slice(0, 2));
    if (want('trio') && g.length >= 3) {
      const ex = extras(groups, [r], 2);
      if (ex) add(g.slice(0, 3).concat(ex));
    }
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
      if (len >= 5 && want('straight') && (!table || table.len === len)) add(span.map((r) => groups[r][0]));
      if (ok2 && len >= 2 && want('pairs') && (!table || table.len === len)) {
        add([].concat.apply([], span.map((r) => groups[r].slice(0, 2))));
      }
      if (ok3 && len >= 2 && want('plane') && (!table || table.len === len)) {
        const body = [].concat.apply([], span.map((r) => groups[r].slice(0, 3)));
        const ex = extras(groups, span, 2 * len);
        if (ex) add(body.concat(ex)); // with fewer wings it must be the whole hand, added above
      }
    }
  }
  // Bombs last: four of a kind, and the three-card bomb of this deck.
  const tb = (DECKS[rules.deck] || DECKS['16']).tripleBomb;
  for (let r = 0; r <= TWO; r++) {
    if (cnt[r] === 4 || (r === tb && cnt[r] === 3)) add(groups[r].slice());
  }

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
