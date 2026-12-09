# Pao De Kuai (跑得快, Run Fast) for e-ink

Two-player Pao De Kuai over the internet, one player per device, made for a black-and-white e-ink
tablet (Boox Note Air 2) facing a laptop, and playable in any browser. Static files, no build step,
no dependencies, no server of its own.

**Play:** https://weilidai2001.github.io/eink-pao-de-kuai/

## How it works

1. On one device tap **Host a game**, pick the rules, and read out the four-digit room code.
2. On the other device tap **Join a game** and type the code on the big keypad.
3. Tap cards to pick them, then **Play**. Beat the other player's cards or **Pass**. First to
   play all their cards wins.

Both devices need the internet: they meet through public MQTT relays over secure WebSockets, the
same approach as [eink-battleship](https://github.com/weilidai2001/eink-battleship) and the
[tank-wars](https://github.com/weilidai2001/tank-wars-game) LAN mode.

## The rules in short

- 50 cards (only ♠2, no ♠A, two jokers), 16 each; the other 18 stay face down all game. The host
  can switch to the 15-card version, or take the jokers out.
- 3 is lowest, then up to A, 2, the small joker and the big joker. The holder of ♠3 (or ♠4 if ♠3
  wasn't dealt) leads the first game.
- Plays: single, pair, 3+ pairs in a row, straight of 4+, three of a kind (alone, with 1 card,
  or with a pair), plane (triples in a row, alone or with 1 card or a pair each), bomb (four of a
  kind, three aces in the 16-card game, or both jokers, the biggest). An answer has the same shape
  and the same extras.
- You may always pass; the host can turn on "must beat if you can". When the other player has
  one card left, a single must be your highest card.
- Loser pays a point per card left, double if they never played, nothing for one card. A bomb that
  isn't beaten by a bigger one wins 10.
- Tribute: before the next game the loser gives the winner a card of their choice, gets any card
  back, and leads. No tribute if the loser was dealt both jokers; then the winner leads.

[docs/research.md](docs/research.md) has the sources and where they disagree.

## Features

- Built for e-ink: pure black and white, no animation, big cards sized to the screen, and picked
  cards turn black. Only what changed is redrawn. **Menu → Clear ghosting** flashes the panel.
- **Hint** picks a legal play for you (tap again for the next one), and the line above your hand
  says what your picked cards make or why they can't be played. Good for younger players.
- Optional card counter (how many of each rank you can't see) and auto-pass.
- Survives the real world: lost or repeated messages, the tablet sleeping, or a page reload. The
  game is saved on every move and picks up where it left off. Scores carry across games.
- Laptop keys: Enter plays, P passes, H hints, Esc clears.

## On a Boox

Open the link in the browser, then use the browser menu's **Add to Home screen** for a full-screen
app. The **Normal** or **HD** refresh mode in the E-Ink Center shows the cards best.

## Development

```bash
npm test     # rules, scoring and full simulated games over a lossy relay (Node 18+)
npm start    # serves on http://localhost:8675
```

To play both sides on one computer, open the second tab with `?seat=b` so the two keep separate
saved games, e.g. `http://localhost:8675/?seat=b&join=1234`.

| File | What it does |
|---|---|
| `js/rules.js` | Deck, deal, what cards make a play, what beats what, hints |
| `js/match.js` | One game as plain data: a deal seed and a log of turns; scoring |
| `js/session.js` | Keeps both devices in step over an unreliable relay |
| `js/net.js`, `js/mqtt.js` | Room topics on public MQTT brokers; a tiny MQTT client |
| `js/app.js` | Screens, cards, taps, layout |

Both devices deal the same hands from a seed the host picks, so a player with developer tools could
peek at the other hand. That is fine for family games; it keeps the game simple and robust.

When you change a file the app caches, bump `CACHE` in `sw.js` so installed copies update.

## License

MIT
