// The interface: screens, cards, taps and the room connection.
// E-ink rules of thumb: no animation, no hover, big targets, and only repaint what changed.

import {
  BIG_JOKER,
  DEFAULT_RULES,
  RANKS,
  SJ,
  RULE_CHOICES,
  SUITS,
  SUIT_NAMES,
  canBeat,
  cardName,
  describe,
  handSize,
  isJoker,
  isRed,
  normalizeRules,
  other,
  plays,
  rankOf,
  noPlayReason,
  readPlay,
  readings,
  rulesSummary,
  shapeWord,
  suitOf,
} from './rules.js';
import {
  BOMB_POINTS,
  canPass,
  dealSeed,
  inProgress,
  info,
  moveProblem,
  newGame,
  oppOne,
  pass,
  play,
  tallyAfter,
  unseen,
} from './match.js';
import { Session } from './session.js';
import { Relay } from './net.js';

const params = new URLSearchParams(location.search);
// ?seat=b keeps a second copy of the game apart, so two tabs on one computer can play each other.
const KEY = 'eink-pao-de-kuai:v1' + (params.get('seat') ? ':' + params.get('seat').replace(/\W/g, '') : '');
const TEXT = '︎'; // ask for the plain glyph, not a colour emoji, after a suit symbol

const $ = (sel, root) => (root || document).querySelector(sel);

let store = load();
let session = null;
let relay = null;
let beat = null;
let view = 'home'; // outside a room: 'home' | 'join'
let helpOpen = false;
let joinCode = '';
let picked = []; // cards picked in your hand
let hintAt = -1;
let hintKey = '';
let notice = '';
let uiGid = null;
let openedAt = 0;
let wasMyTurn = false;
let wakeLock = null;
let sizes = { cw: 60, tw: 44, cols: 8, zoneH: 100, zoneW: 600 };
let autoTimer = null;

function randomId() {
  return Math.random().toString(36).slice(2, 10);
}

// ---- DOM helpers: touch the DOM only when something changed --------------------

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

function setHTML(el, html) {
  if (el.dataset.html !== html) {
    el.innerHTML = html;
    el.dataset.html = html;
  }
}

function toggle(el, cls, on) {
  if (el.classList.contains(cls) !== Boolean(on)) el.classList.toggle(cls, Boolean(on));
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
}

// ---- storage -------------------------------------------------------------------

function load() {
  let d = null;
  try {
    d = JSON.parse(localStorage.getItem(KEY));
  } catch (err) {
    d = null;
  }
  if (d && (d.v === 1 || d.v === 2)) {
    // Older versions dealt and read plays differently (no jokers, other triple rules), so their
    // games can't be replayed now: keep the settings and rule choices, drop the room. v1 also
    // hosted with must-beat on by default.
    const old = d;
    const r = old.rules || {};
    d = { v: 3, settings: old.settings, rules: { deck: r.deck, must: old.v === 2 && r.must === true } };
  }
  if (!d || d.v !== 3) d = { v: 3 };
  d.settings = Object.assign({ counter: false, autoPass: false }, d.settings);
  d.rules = normalizeRules(d.rules);
  if (!d.room || !d.game) {
    d.room = null;
    d.game = null;
    d.rev = 0;
  }
  return d;
}

function save() {
  if (session) {
    store.game = session.game;
    store.rev = session.rev;
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch (err) {
    // private mode or full storage: the game still works, it just won't survive a reload
  }
}

// ---- room ------------------------------------------------------------------------

function role() {
  return store.room ? store.room.role : 'h';
}

function game() {
  return session ? session.game : store.game;
}

function hostGame() {
  const seed = Math.floor(Math.random() * 2147483647);
  const code = String(1000 + Math.floor(Math.random() * 9000));
  store.room = { code, role: 'h', id: 'h' + randomId(), seed, peerId: null };
  store.game = newGame(1, store.rules, dealSeed(seed, 1), null);
  store.rev = 0;
  save();
  openRoom();
}

function joinGame(code) {
  store.room = { code, role: 'g', id: 'g' + randomId(), seed: 0, peerId: null };
  store.game = newGame(0, DEFAULT_RULES, 0, 'h'); // game 0: waiting to hear from the host
  store.rev = 0;
  save();
  openRoom();
}

function openRoom() {
  closeRoom();
  const room = store.room;
  picked = [];
  notice = '';
  openedAt = Date.now();
  uiGid = store.game.gid;
  session = new Session({
    role: room.role,
    seed: room.seed,
    game: store.game,
    rev: store.rev,
    send: (msg) => {
      if (relay) relay.send(msg);
    },
    onChange: onSessionChange,
  });
  relay = new Relay({
    code: room.code,
    role: room.role,
    id: room.id,
    onMessage: onNet,
    onStatus: () => render(),
    onUp: () => {
      if (!session) return;
      session.tick();
      session.push();
    },
  });
  relay.start();
  beat = setInterval(() => {
    if (!session) return;
    session.tick();
    render();
  }, 3000);
  requestWakeLock();
  render();
}

function closeRoom() {
  if (beat) clearInterval(beat);
  beat = null;
  if (relay) relay.stop();
  relay = null;
  session = null;
  releaseWakeLock();
}

function leaveRoom(sayBye) {
  const r = relay;
  if (r && sayBye !== false) r.send({ t: 'bye' });
  relay = null;
  closeRoom();
  if (r) setTimeout(() => r.stop(), 500);
  store.room = null;
  store.game = null;
  store.rev = 0;
  save();
  view = 'home';
  helpOpen = false;
  if (location.search) history.replaceState(null, '', location.pathname + (params.get('seat') ? '?seat=' + params.get('seat') : ''));
  render();
}

function onNet(msg) {
  if (!session || !store.room) return;
  const room = store.room;
  if (msg.to && msg.to !== room.id) return;
  if (msg.t === 'full') {
    if (room.role === 'g' && !room.peerId) {
      const code = room.code;
      leaveRoom(false);
      openModal({
        title: 'Room is full',
        body: '<p>Room ' + esc(code) + ' already has two players. Check the code on the host device.</p>',
        buttons: [{ label: 'OK', value: true, primary: true }],
      });
    }
    return;
  }
  if (msg.t === 'bye') {
    if (msg.from === room.peerId) {
      session.lastSeen = 0;
      render();
    }
    return;
  }
  if (room.role === 'h') {
    if (!room.peerId) {
      room.peerId = msg.from;
      save();
    } else if (room.peerId !== msg.from) {
      if (session.peerOnline()) {
        relay.send({ t: 'full', to: msg.from });
        return;
      }
      // Someone else took the empty seat: deal them a fresh game.
      room.peerId = msg.from;
      session.peerInst = null;
      session.peerRev = -1;
      const g = session.game;
      if (inProgress(g)) session.update(() => newGame(g.gid + 1, g.rules, dealSeed(room.seed, g.gid + 1), null));
      save();
    }
  } else if (room.peerId !== msg.from) {
    room.peerId = msg.from;
    save();
  }
  session.handle(msg);
}

function onSessionChange(e) {
  if (!e || !e.presence) save();
  const g = session.game;
  if (g.gid !== uiGid) {
    const fresh = uiGid !== null && uiGid !== 0 && role() === 'g';
    uiGid = g.gid;
    picked = [];
    notice = fresh ? 'New cards are dealt.' : '';
  }
  render();
}

// ---- cards -----------------------------------------------------------------------

// A joker can't rely on colour (e-ink is grey): the big joker has a solid star and says BIG, the
// small joker an outline star and says small.
const STAR =
  '<svg class="star" viewBox="0 0 24 24" aria-hidden="true">' +
  '<path d="M12 2l2.9 6.6 7.1.7-5.4 4.8 1.6 7.1L12 17.5l-6.2 3.7 1.6-7.1L2 9.3l7.1-.7z"/></svg>';

function cardHTML(c, extra) {
  if (isJoker(c)) {
    const big = c === BIG_JOKER;
    return (
      '<div class="card joker ' + (big ? 'big red' : 'small') + (extra || '') + '" data-c="' + c + '" aria-label="' +
      RANKS[rankOf(c)] + '"><span class="r">' + (big ? 'BIG' : 'small') + '</span><span class="b">' + STAR +
      '</span></div>'
    );
  }
  const red = isRed(c);
  const suit = SUITS[suitOf(c)] + TEXT;
  return (
    '<div class="card' + (red ? ' red' : '') + (extra || '') + '" data-c="' + c + '" aria-label="' +
    esc(RANKS[rankOf(c)] + ' of ' + SUIT_NAMES[suitOf(c)]) + '">' +
    '<span class="r">' + RANKS[rankOf(c)] + '</span><span class="s">' + suit + '</span><span class="b">' + suit + '</span></div>'
  );
}

// Split cards into `rows` rows as evenly as possible.
function rowsHTML(cards, rows, style, extra) {
  const per = Math.ceil(cards.length / rows);
  let html = '';
  for (let i = 0; i < cards.length; i += per) {
    html += '<div class="row"' + (style || '') + '>' + cards.slice(i, i + per).map((c) => cardHTML(c, extra)).join('') + '</div>';
  }
  return html;
}

function sizeStyle(w) {
  const h = Math.round(w * 1.4);
  return (
    ' style="--w:' + w + 'px;--h:' + h + 'px;--rf:' + Math.round(w * 0.44) + 'px;--sf:' + Math.round(w * 0.34) +
    'px;--bf:' + Math.round(w * 0.5) + 'px"'
  );
}

// ---- screens -----------------------------------------------------------------------

function screenName() {
  if (helpOpen) return 'help';
  if (!store.room) return view;
  const g = game();
  if (store.room.role === 'h' && !store.room.peerId) return 'lobby';
  if (store.room.role === 'g' && g.gid === 0) return 'lobby';
  return 'play';
}

function connText() {
  if (!relay || relay.up() === 0) return 'offline, reconnecting';
  if (!session.peerOnline()) return store.room.peerId ? 'other player away' : 'waiting';
  return 'connected';
}

function render() {
  const name = screenName();
  ['home', 'join', 'lobby', 'play', 'help'].forEach((s) => {
    const el = $('#' + s);
    if (el.hidden !== (s !== name)) el.hidden = s !== name;
  });
  const menu = $('#menu-btn');
  if (menu.hidden !== !store.room) menu.hidden = !store.room;
  const bar = $('#bar');
  if (bar.hidden !== !store.room) bar.hidden = !store.room;
  setText($('#room-line'), store.room ? 'Room ' + store.room.code + ' · ' + connText() : '');

  let status = '';
  let on = false;
  let actions = [];
  frame();
  if (name === 'join') renderJoin();
  else if (name === 'help') status = 'How to play';
  else if (name === 'lobby') status = renderLobby();
  else if (name === 'play') {
    const out = renderPlay();
    status = out.status;
    on = out.on;
    actions = out.actions;
  }
  setText($('#status'), status);
  toggle($('#bar'), 'on', on);
  renderActions(actions);
  document.title = (on ? '● ' : '') + 'Pao De Kuai';
}

function renderJoin() {
  let boxes = '';
  for (let k = 0; k < 4; k++) boxes += '<span class="digit">' + (joinCode[k] || '') + '</span>';
  setHTML($('#code-boxes'), boxes);
  const go = $('[data-key="join"]');
  if (go) go.disabled = joinCode.length !== 4;
}

function rulesPicker(rules) {
  let html = '';
  for (const key of ['deck', 'jokers', 'must']) {
    html += '<div class="seg">';
    for (const choice of RULE_CHOICES[key]) {
      const onCls = rules[key] === choice[0] ? ' class="on"' : '';
      html +=
        '<button type="button"' + onCls + ' data-rule="' + key + '" data-val="' + String(choice[0]) + '">' +
        esc(choice[1]) + '</button>';
    }
    html += '</div>';
  }
  return html;
}

function ruleFromButton(btn, rules) {
  const key = btn.dataset.rule;
  const raw = btn.dataset.val;
  const value = key === 'deck' ? raw : raw === 'true';
  const next = Object.assign({}, rules);
  next[key] = value;
  return normalizeRules(next);
}

function renderLobby() {
  const room = store.room;
  const host = room.role === 'h';
  $('#lobby-host').hidden = !host;
  $('#lobby-guest').hidden = host;
  if (host) {
    setText($('#lobby-url'), location.host + location.pathname.replace(/index\.html$/, ''));
    setText($('#lobby-code'), room.code);
    setHTML($('#lobby-rules'), rulesPicker(game().rules));
    return relay && relay.up() ? 'Waiting for the other player' : 'Opening room…';
  }
  setText($('#guest-code'), room.code);
  const slow = Date.now() - openedAt > 12000;
  setText(
    $('#guest-note'),
    !relay || relay.up() === 0
      ? 'Connecting to the relay…'
      : slow
        ? 'No host answering yet. Check that the other device shows room ' + room.code + '.'
        : 'Looking for the host…',
  );
  return 'Joining room ' + room.code;
}

function signed(n) {
  return n > 0 ? '+' + n : n < 0 ? '−' + -n : '0';
}

function renderPlay() {
  const g = game();
  const d = info(g);
  const me = role();
  const them = other(me);
  const hand = d.hands[me];
  picked = picked.filter((c) => hand.indexOf(c) >= 0);
  const myTurn = d.phase !== 'over' && d.turn === me;
  const table = d.table ? d.table.play : null;
  const one = oppOne(d, me);
  const touched = !navigator.userActivation || navigator.userActivation.hasBeenActive;
  if (myTurn && !wasMyTurn && navigator.vibrate && touched) navigator.vibrate(80);
  wasMyTurn = myTurn;

  layout(g);
  renderOpp(g, d, me, them);
  renderCounter(g, d, me);
  renderZones(g, d, me, them);
  renderHand(hand);

  // What the picked cards add up to.
  let pick = '';
  let pickOk = false;
  if (d.phase === 'tribute') {
    const paying = g.tribute === me;
    if (picked.length && myTurn) {
      const why = moveProblem(g, me, picked);
      pickOk = !why;
      pick = why ? '✗ ' + why : '✓ Give them the ' + cardWord(picked[0]) + '.';
    } else if (myTurn && paying) pick = 'You lost last game: pick a card to give them.';
    else if (myTurn) pick = 'They gave you the ' + cardWord(d.gave[them]) + '. Pick a card to give back.';
    else if (paying) pick = 'Waiting for them to give a card back.';
    else pick = 'You won last game: they are picking a card for you.';
  } else if (d.phase === 'play') {
    if (picked.length) {
      if (myTurn) {
        const why = moveProblem(g, me, picked);
        pickOk = !why;
        pick = why ? '✗ ' + why : '✓ ' + describe(readPlay(picked, g.rules, table));
      } else {
        const rs = readings(picked, g.rules);
        pick = rs.length ? describe(rs[0]) + ' (play it on your turn)' : '✗ ' + noPlayReason(picked);
      }
    } else if (notice) pick = notice;
    else if (myTurn) {
      if (!table) pick = one ? 'Lead anything. A single must be your highest card.' : 'Tap cards to lead with, or tap Hint.';
      else if (!canBeat(hand, g.rules, table, one)) pick = 'Nothing in your hand beats it. Tap Pass.';
      else pick = 'Beat it with ' + shapeWord(table) + ' (higher), or a bomb.' + (g.rules.must ? ' Must-beat rule: no passing.' : ' Or pass.');
    } else if (!session.peerOnline()) pick = 'The other player is away. The game carries on when they are back.';
    else pick = 'You can pick cards while you wait.';
  } else pick = notice;
  setText($('#pick-line'), pick);
  toggle($('#pick-line'), 'bad', pick.charAt(0) === '✗');

  let status = '';
  let on = false;
  let actions = [];
  if (d.phase === 'tribute') {
    on = myTurn;
    status = !myTurn ? 'Their turn…' : g.tribute === me ? 'Give them a card' : 'Give a card back';
    actions = [
      { act: 'hint', label: 'Hint', disabled: !myTurn },
      { act: 'clear', label: 'Clear', disabled: picked.length === 0 },
      { act: 'pass', label: 'Pass', disabled: true },
      { act: 'play', label: 'Give', disabled: !myTurn || !pickOk, primary: true },
    ];
    scheduleAutoPass(false);
  } else if (d.phase === 'play') {
    const mayPass = canPass(g, d, me);
    const stuck = myTurn && table && !canBeat(hand, g.rules, table, one);
    if (myTurn) {
      on = true;
      status = !table ? 'Your lead!' : stuck ? 'Can’t beat it: pass' : 'Your turn: beat it!';
    } else status = 'Their turn…';
    actions = [
      { act: 'hint', label: 'Hint', disabled: !myTurn || stuck },
      { act: 'clear', label: 'Clear', disabled: picked.length === 0 },
      { act: 'pass', label: 'Pass', disabled: !mayPass, primary: Boolean(stuck) },
      { act: 'play', label: 'Play', disabled: !myTurn || !pickOk, primary: !stuck },
    ];
    scheduleAutoPass(stuck && mayPass);
  } else {
    scheduleAutoPass(false);
    const r = d.result;
    on = r.winner === me;
    if (g.resign) status = g.resign === me ? 'You gave up' : 'They gave up: you win!';
    else status = r.winner === me ? 'You won! ' + signed(r.net[me]) : 'They won. ' + signed(r.net[me]);
    actions = [
      g.again
        ? { act: 'again', label: 'Waiting for them…', disabled: true }
        : { act: 'again', label: g.peer.again ? 'Deal again' : 'Play again', primary: true },
    ];
    if (me === 'h') actions.push({ act: 'rules', label: 'Change rules' });
    actions.push({ act: 'leave', label: 'Leave' });
  }
  return { status, on, actions };
}

function renderOpp(g, d, me, them) {
  const n = d.hands[them].length;
  let html = '<span class="back">' + n + '</span><span class="opp-name">Them<br>';
  if (d.phase === 'play' && n === 1) html += '<span class="warn">1 card left!</span>';
  else html += n + (n === 1 ? ' card' : ' cards');
  html += '</span>';
  setHTML($('#opp-hand'), html);
  const t = d.phase === 'over' ? tallyAfter(g) : g.tally;
  const score =
    'Score after ' + t.n + (t.n === 1 ? ' game' : ' games') + '<br><b>You ' + signed(t[me]) + '</b> · Them ' + signed(t[them]);
  setHTML($('#score'), score);
}

function renderCounter(g, d, me) {
  const el = $('#counter');
  const show = store.settings.counter && d.phase !== 'over';
  if (el.hidden !== !show) el.hidden = !show;
  if (!show) return;
  const n = unseen(g, d, me);
  const ranks = g.rules.jokers ? RANKS.length : SJ;
  const cols = 'repeat(' + ranks + ', minmax(0, 1fr))';
  if (el.style.gridTemplateColumns !== cols) el.style.gridTemplateColumns = cols;
  let html = '';
  for (let r = 0; r < ranks; r++) {
    const label = r < SJ ? RANKS[r] : '<b class="' + (r === SJ ? 'small' : 'big') + '">' + STAR + '</b>';
    html += '<span' + (n[r] ? '' : ' class="zero"') + '>' + label + '<i>' + n[r] + '</i></span>';
  }
  setHTML(el, html);
}

function zoneCards(cards, label) {
  // Shrink the table cards to fit a long play on one line.
  const avail = (sizes.zoneW || 600) - 20;
  const w = Math.max(26, Math.min(sizes.tw, Math.floor(avail / cards.length) - 6));
  return '<div class="who">' + esc(label) + '</div><div class="row"' + sizeStyle(w) + '>' + cards.map((c) => cardHTML(c)).join('') + '</div>';
}

function renderZones(g, d, me, them) {
  const theirs = $('#their-zone');
  const mine = $('#my-zone');
  let a = '';
  let b = '';
  if (d.phase === 'over') {
    const r = d.result;
    const left = d.hands[them];
    if (r.winner === me) {
      a = left.length
        ? zoneCards(left, 'They still had ' + left.length + (left.length === 1 ? ' card' : ' cards') + ':')
        : '<div class="empty">They had no cards left.</div>';
    } else if (d.last[them] && d.last[them].cards) a = zoneCards(d.last[them].cards, 'They went out with: ' + describe(d.last[them].play));
    else a = '<div class="empty">They won.</div>';
    b = '<div class="over-line">' + esc(overLine(g, d, me)) + '</div><div class="over-sub">' + esc(overSub(d, me)) + '</div>';
  } else if (g.tribute && (d.phase === 'tribute' || g.log.length === 2)) {
    // The tribute, shown until the first play.
    const payer = g.tribute;
    a = giftHTML(d.gave[them], them === payer ? 'They gave you:' : 'They gave back:',
      them === payer ? 'They lost last game, so they give you a card.' : 'They won last game: they give you a card back.');
    b = giftHTML(d.gave[me], me === payer ? 'You gave:' : 'You gave back:',
      me === payer ? 'You lost last game, so you give them a card.' : 'You won last game: you give a card back.');
  } else {
    a = zoneHTML(d.last[them], 'Them', d.turn === me ? 'Waiting for their cards.' : 'Their cards will show here.');
    b = zoneHTML(d.last[me], 'You', d.turn === me && !d.table ? 'Your lead: play any cards.' : 'Your cards will show here.');
  }
  setHTML(theirs, a);
  setHTML(mine, b);
  const toBeat = d.phase === 'play' && d.table;
  toggle(theirs, 'beat', toBeat && d.table.by === them && d.turn === me);
  toggle(theirs, 'quiet', d.phase === 'play' && !d.last[them]);
  toggle(mine, 'quiet', d.phase === 'play' && !d.last[me]);
}

function giftHTML(c, label, empty) {
  return c === null ? '<div class="empty">' + esc(empty) + '</div>' : zoneCards([c], label);
}

// 'Queen of hearts', 'big joker': for sentences.
function cardWord(c) {
  return isJoker(c) ? RANKS[rankOf(c)].toLowerCase() : RANKS[rankOf(c)] + ' of ' + SUIT_NAMES[suitOf(c)];
}

function zoneHTML(last, who, empty) {
  if (!last) return '<div class="empty">' + esc(empty) + '</div>';
  if (last.pass) return '<div class="who">' + esc(who) + '</div><div class="pass">PASS</div>';
  return zoneCards(last.cards, who + ': ' + describe(last.play));
}

function overLine(g, d, me) {
  const r = d.result;
  if (g.resign) return g.resign === me ? 'You gave up this game.' : 'They gave up: you win!';
  return r.winner === me ? 'You went out first!' : 'They went out first.';
}

function overSub(d, me) {
  const r = d.result;
  const parts = [];
  if (r.left === 1) parts.push('1 card left pays nothing');
  else if (r.points) parts.push(r.left + ' cards left' + (r.spring ? ', never played: double' : '') + ' = ' + r.points);
  if (r.bomb.h || r.bomb.g) {
    const mineB = r.bomb[me] / BOMB_POINTS;
    const theirB = r.bomb[other(me)] / BOMB_POINTS;
    if (mineB) parts.push('your ' + (mineB === 1 ? 'bomb' : mineB + ' bombs') + ' +' + r.bomb[me]);
    if (theirB) parts.push('their ' + (theirB === 1 ? 'bomb' : theirB + ' bombs') + ' +' + r.bomb[other(me)]);
  }
  return (parts.length ? parts.join(' · ') + ' → ' : '') + 'this game: you ' + signed(r.net[me]);
}

function renderHand(hand) {
  const el = $('#hand');
  const sorted = hand.slice().sort((a, b) => a - b);
  const rows = Math.ceil(sorted.length / sizes.cols) || 1;
  setHTML(el, sorted.length ? rowsHTML(sorted, rows, sizeStyle(sizes.cw)) : '');
  const cards = el.querySelectorAll('.card');
  for (let i = 0; i < cards.length; i++) {
    const on = picked.indexOf(Number(cards[i].dataset.c)) >= 0;
    toggle(cards[i], 'sel', on);
    if (cards[i].getAttribute('aria-pressed') !== String(on)) cards[i].setAttribute('aria-pressed', String(on));
  }
}

function renderActions(actions) {
  let html = '';
  for (const a of actions) {
    html +=
      '<button type="button" data-act="' + a.act + '"' + (a.primary ? ' class="primary"' : '') +
      (a.disabled ? ' disabled' : '') + '>' + esc(a.label) + '</button>';
  }
  const nav = $('#actions');
  setHTML(nav, html);
  if (nav.hidden !== (actions.length === 0)) nav.hidden = actions.length === 0;
  [1, 2, 3, 4].forEach((n) => toggle(nav, 'n' + n, n === actions.length));
}

// ---- layout ----------------------------------------------------------------------

function frame() {
  const app = $('#app');
  const W = window.innerWidth;
  const H = window.innerHeight;
  document.documentElement.style.setProperty('--app-h', H + 'px');
  const landscape = W > H * 1.15;
  toggle(app, 'landscape', landscape);
  toggle(app, 'portrait', !landscape);
}

// Size the cards from the space left once the fixed parts are placed. The hand keeps the same
// size for a whole game (sized for a full hand), so cards don't jump about as they are played.
function layout(g) {
  const play = $('#play');
  if (play.hidden) return;
  const landscape = $('#app').classList.contains('landscape');
  const W = window.innerWidth;
  const H = window.innerHeight;
  const bar = $('#bar').offsetHeight;
  const acts = 70;
  const availW = Math.min(W, 1500) - 2 * 8 - 8;
  const availH = H - bar - acts - 2 * 8 - 2 * 8;
  const counter = store.settings.counter && info(g).phase !== 'over' ? 58 : 0;
  const fixed = 58 + counter + 52 + 8 * (counter ? 5 : 4); // opponent, pick line, margins
  const zoneChrome = 6 + 12 + 24; // borders, padding, label
  const zonesN = landscape ? 1 : 2;
  const n = handSize(g.rules) + (g.tribute ? 1 : 0); // the winner holds one more during the tribute
  let best = 0;
  let bestCols = n;
  for (let rows = 1; rows <= 4; rows++) {
    const cols = Math.ceil(n / rows);
    const byW = (availW - cols * 6) / cols;
    // The table cards are 0.7 of the hand cards.
    const byH = (availH - fixed - zonesN * zoneChrome - (zonesN - 1) * 8 - (rows - 1) * 8) / (rows * 1.4 + zonesN * 1.4 * 0.7);
    const w = Math.min(byW, byH, 132);
    if (w > best + 2) {
      best = w;
      bestCols = cols;
    }
  }
  const cw = Math.max(34, Math.floor(best));
  // Give any height the hand doesn't need to the table cards, up to the size of the hand cards.
  const handRows = Math.ceil(n / bestCols);
  const handH = handRows * Math.round(cw * 1.4) + (handRows - 1) * 8;
  const spare = availH - fixed - zonesN * zoneChrome - (zonesN - 1) * 8 - handH;
  const tw = Math.max(28, Math.min(cw, Math.floor(spare / (zonesN * 1.4))));
  const zoneH = Math.round(tw * 1.4) + zoneChrome;
  sizes = { cw, tw, cols: bestCols, zoneH, zoneW: landscape ? (availW - 8) / 2 : availW };
  toggle($('#zones'), 'side', landscape);
  ['#their-zone', '#my-zone'].forEach((id) => {
    const el = $(id);
    if (el.style.height !== zoneH + 'px') el.style.height = zoneH + 'px';
  });
}

// ---- playing -------------------------------------------------------------------------

function tapCard(c) {
  if (!session) return;
  const d = info(session.game);
  if (d.phase === 'over') return;
  notice = '';
  const i = picked.indexOf(c);
  if (i >= 0) picked.splice(i, 1);
  else picked.push(c);
  render();
}

function doPlay() {
  if (!session || !picked.length) return;
  const me = role();
  const cards = picked.slice();
  const ok = session.update((g) => (play(g, me, cards) ? undefined : false));
  if (ok) {
    picked = [];
    notice = '';
  }
  render();
}

function doPass() {
  if (!session) return;
  const me = role();
  const ok = session.update((g) => (pass(g, me) ? undefined : false));
  if (ok) {
    picked = [];
    notice = '';
  } else {
    const g = session.game;
    const d = info(g);
    if (d.turn === me && !d.table) notice = 'You are leading: you can’t pass.';
    else if (d.turn === me && g.rules.must) notice = 'Must-beat rule: you can beat it, so you have to. Tap Hint.';
  }
  render();
}

function doHint() {
  if (!session) return;
  const g = session.game;
  const d = info(g);
  const me = role();
  if (d.phase === 'over' || d.turn !== me) return;
  // Tribute: suggest the lowest cards first, one at a time.
  const options =
    d.phase === 'tribute'
      ? d.hands[me].slice().sort((a, b) => a - b).map((c) => ({ cards: [c] }))
      : plays(d.hands[me], g.rules, d.table ? d.table.play : null, oppOne(d, me));
  if (!options.length) {
    notice = 'Nothing in your hand beats it. Tap Pass.';
    picked = [];
    render();
    return;
  }
  const key = g.gid + ':' + g.log.length;
  if (key !== hintKey) {
    hintKey = key;
    hintAt = -1;
  }
  hintAt = (hintAt + 1) % options.length;
  picked = options[hintAt].cards.slice();
  notice = '';
  render();
}

function scheduleAutoPass(want) {
  if (!want || !store.settings.autoPass) {
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = null;
    return;
  }
  if (autoTimer) return;
  autoTimer = setTimeout(() => {
    autoTimer = null;
    if (!session) return;
    const g = session.game;
    const d = info(g);
    const me = role();
    if (d.turn === me && d.table && canPass(g, d, me) && !canBeat(d.hands[me], g.rules, d.table.play, oppOne(d, me))) doPass();
  }, 1500);
}

function onKey(event) {
  if (!$('#modal').hidden) {
    if (event.key === 'Escape') closeModal(null);
    return;
  }
  const name = screenName();
  if (name === 'join') {
    if (/^[0-9]$/.test(event.key)) pressKey(event.key);
    else if (event.key === 'Backspace') pressKey('del');
    else if (event.key === 'Enter') pressKey('join');
    return;
  }
  if (name !== 'play' || !session || event.ctrlKey || event.metaKey || event.altKey) return;
  const k = event.key.toLowerCase();
  if (k === 'enter') {
    event.preventDefault();
    if (!actionDisabled('play')) doPlay();
  } else if (k === 'p') {
    if (!actionDisabled('pass')) doPass();
  } else if (k === 'h') doHint();
  else if (k === 'escape') {
    picked = [];
    render();
  }
}

function actionDisabled(act) {
  const b = $('#actions [data-act="' + act + '"]');
  return !b || b.disabled;
}

// ---- actions ---------------------------------------------------------------------

function onAction(act) {
  if (!session) return;
  const g = session.game;
  if (act === 'play') doPlay();
  else if (act === 'pass') doPass();
  else if (act === 'hint') doHint();
  else if (act === 'clear') {
    picked = [];
    notice = '';
    render();
  } else if (act === 'again') {
    if (g.again) return;
    session.update((gg) => {
      gg.again = true;
    });
  } else if (act === 'rules') changeRules();
  else if (act === 'leave') confirmLeave();
}

async function changeRules() {
  let rules = Object.assign({}, session.game.rules);
  const pick = await openModal({
    title: 'New game',
    body:
      '<div id="modal-rules">' + rulesPicker(rules) + '</div>' +
      (info(session.game).phase === 'over' ? '' : '<p class="small">This ends the current game for both players.</p>') +
      '<p class="small">Scores start again from zero.</p>',
    buttons: [
      { label: 'Cancel', value: null },
      { label: 'Deal new game', value: 'go', primary: true },
    ],
    onClick: (btn) => {
      if (!btn.dataset.rule) return false;
      rules = ruleFromButton(btn, rules);
      setHTML($('#modal-rules'), rulesPicker(rules));
      return true;
    },
  });
  if (pick !== 'go' || !session) return;
  store.rules = rules;
  const g = session.game;
  const seed = store.room.seed;
  session.update(() => newGame(g.gid + 1, rules, dealSeed(seed, g.gid + 1), null));
}

async function confirmLeave() {
  const g = game();
  const busy = g && inProgress(g);
  const ok = await openModal({
    title: 'Leave room ' + store.room.code + '?',
    body: busy ? '<p>The game is not finished. Leaving ends it.</p>' : '<p>You can host or join another game after.</p>',
    buttons: [
      { label: 'Stay', value: false },
      { label: 'Leave', value: true, primary: true },
    ],
  });
  if (ok) leaveRoom();
}

async function resign() {
  const ok = await openModal({
    title: 'Give up this game?',
    body: '<p>The other player wins this game. You pay for the cards in your hand.</p>',
    buttons: [
      { label: 'Keep playing', value: false },
      { label: 'Give up', value: true, primary: true },
    ],
  });
  if (ok && session) {
    const me = role();
    session.update((g) => {
      if (g.resign || info(g).phase === 'over') return false;
      g.resign = me;
      return undefined;
    });
  }
}

async function openMenu() {
  if (!session) return;
  const d = info(session.game);
  const host = role() === 'h';
  const items = [['help', 'How to play']];
  if (host && screenName() === 'play') items.push(['rules', 'New game / rules']);
  if (d.phase !== 'over' && screenName() === 'play') items.push(['resign', 'Give up this game']);
  items.push(['counter', 'Card counter: ' + (store.settings.counter ? 'on' : 'off')]);
  items.push(['auto', 'Pass for me when I can’t beat: ' + (store.settings.autoPass ? 'on' : 'off')]);
  items.push(['flash', 'Clear ghosting']);
  items.push(['leave', 'Leave room']);
  const body =
    '<div class="menu-list">' +
    items.map((it) => '<button type="button" data-value="' + it[0] + '">' + esc(it[1]) + '</button>').join('') +
    '</div>' +
    '<p class="small">' + esc(rulesSummary(session.game.rules)) + '</p>';
  const pick = await openModal({ title: 'Menu', body, buttons: [{ label: 'Close', value: null }] });
  if (pick === 'help') {
    helpOpen = true;
    render();
  } else if (pick === 'rules') changeRules();
  else if (pick === 'resign') resign();
  else if (pick === 'counter' || pick === 'auto') {
    if (pick === 'counter') store.settings.counter = !store.settings.counter;
    else store.settings.autoPass = !store.settings.autoPass;
    save();
    render();
  } else if (pick === 'flash') flashScreen();
  else if (pick === 'leave') confirmLeave();
}

// ---- join keypad -------------------------------------------------------------------

function buildKeypad() {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'join'];
  $('#keypad').innerHTML = keys
    .map((k) => {
      const label = k === 'del' ? 'Delete' : k === 'join' ? 'Join' : k;
      return '<button type="button" data-key="' + k + '"' + (k === 'join' ? ' class="primary"' : '') + '>' + label + '</button>';
    })
    .join('');
}

function pressKey(k) {
  if (k === 'del') joinCode = joinCode.slice(0, -1);
  else if (k === 'join') {
    if (joinCode.length === 4) {
      const code = joinCode;
      joinCode = '';
      joinGame(code);
      return;
    }
  } else if (joinCode.length < 4) joinCode += k;
  render();
}

// ---- modal -----------------------------------------------------------------------

let modalDone = null;
let modalClick = null;

function openModal(opts) {
  if (modalDone) closeModal(null);
  const modal = $('#modal');
  setText($('#modal-title'), opts.title);
  $('.modal-body', modal).innerHTML = opts.body || '';
  $('.modal-buttons', modal).innerHTML = (opts.buttons || [])
    .map(
      (b, k) =>
        '<button type="button" data-btn="' + k + '"' + (b.primary ? ' class="primary"' : '') + '>' + esc(b.label) + '</button>',
    )
    .join('');
  modal.hidden = false;
  modalClick = opts.onClick || null;
  return new Promise((resolve) => {
    modalDone = (value) => resolve(value);
    modal._buttons = opts.buttons || [];
  });
}

function closeModal(value) {
  const modal = $('#modal');
  modal.hidden = true;
  const done = modalDone;
  modalDone = null;
  modalClick = null;
  if (done) done(value);
}

function onModalClick(event) {
  const btn = event.target.closest('button');
  if (!btn) return;
  if (modalClick && modalClick(btn)) return;
  if (btn.dataset.btn !== undefined) {
    const b = $('#modal')._buttons[Number(btn.dataset.btn)];
    closeModal(b ? b.value : null);
  } else if (btn.dataset.value !== undefined) closeModal(btn.dataset.value);
}

// ---- e-ink helpers ---------------------------------------------------------------

// Full-screen black then white: clears ghosting on e-ink panels.
function flashScreen() {
  const flash = $('#flash');
  flash.className = '';
  flash.hidden = false;
  setTimeout(() => {
    flash.className = 'white';
    setTimeout(() => {
      flash.hidden = true;
    }, 250);
  }, 250);
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible' && store.room) {
      wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch (err) {
    wakeLock = null;
  }
}

function releaseWakeLock() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
}

// ---- start -----------------------------------------------------------------------

function onGo(go) {
  if (go === 'host') hostGame();
  else if (go === 'join') {
    view = 'join';
    joinCode = '';
    render();
  } else if (go === 'home') {
    view = 'home';
    render();
  } else if (go === 'help') {
    helpOpen = true;
    render();
  } else if (go === 'back') {
    helpOpen = false;
    render();
  } else if (go === 'leave') leaveRoom();
}

function init() {
  buildKeypad();
  document.addEventListener('click', (event) => {
    const cardEl = event.target.closest('#hand .card');
    if (cardEl) {
      tapCard(Number(cardEl.dataset.c));
      return;
    }
    const t = event.target.closest('button');
    if (!t || t.closest('#modal')) return;
    if (t.dataset.go) onGo(t.dataset.go);
    else if (t.dataset.act) onAction(t.dataset.act);
    else if (t.dataset.key) pressKey(t.dataset.key);
    else if (t.dataset.rule && session && role() === 'h' && screenName() === 'lobby') {
      const rules = normalizeRules(ruleFromButton(t, session.game.rules));
      store.rules = rules;
      session.update((g) => newGame(g.gid, rules, g.seed, null));
    } else if (t.id === 'menu-btn') openMenu();
  });
  $('#modal').addEventListener('click', onModalClick);
  document.addEventListener('keydown', onKey);

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 120);
  });
  const wake = () => {
    if (relay) relay.wake();
    if (session) {
      session.tick();
      session.push();
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      wake();
      requestWakeLock();
      render();
    }
  });
  window.addEventListener('online', wake);
  window.addEventListener('pageshow', wake);

  const join = (params.get('join') || '').replace(/\D/g, '');
  if (store.room) {
    if (join && join !== store.room.code && store.room.role === 'g') joinGame(join.slice(0, 4));
    else openRoom();
  } else if (join.length === 4) joinGame(join);
  else render();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // When a new version takes over, reload once so both players run the same rules. The game is
    // saved, so a reload mid-game is safe. No reload on the very first visit (no old version).
    if (navigator.serviceWorker.controller) {
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) return;
        reloading = true;
        location.reload();
      });
    }
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

init();

// For debugging in the console: what the cards in your hand are called.
window.paoDeKuai = { cardName };
