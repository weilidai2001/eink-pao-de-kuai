# Research: Pao De Kuai rules and existing games (December 2026)

Goal: two people play Pao De Kuai (跑得快, "Run Fast") against each other, one on a Boox Note Air 2
(10.3" black-and-white e-ink) and one on a laptop. The game must be a static page (GitHub Pages,
no server of our own).

Pao De Kuai is a regional climbing game with many house rules, so sources disagree. Below is what
we chose and why. The Chinese Baidu Baike page returned 403, pagat.com has no page for the game,
and zh.wikipedia's 跑得快 article describes a different 54-card game, so the sources are the
[Baidu Baike English page](https://baike.baidu.com/en/item/Run%20Fast/22746), rule pages from game
sites, and open-source implementations.

## The deck

| Version | Cards | Removed | Sources |
|---|---|---|---|
| 16 each (default) | 48 (+2 jokers) | jokers, ♥2 ♦2 ♣2, ♠A | [jingyan](https://jingyan.baidu.com/article/1876c852869798c80a137674.html), [gameabc](https://wap.gameabc.com/project/201912/664.html), [91sui](https://www.91sui.com/Home/GameDetail?id=2), [80166](https://www.80166.com/guide/rule/pdk.html), [joypip](https://joypip.com/zh-cn/game/paodekuai/), [hi8](https://hi8.com/g/paodekuai) |
| 15 each | 45 (+2 jokers) | jokers, ♥2 ♦2 ♣2, ♥A ♦A ♣A, one K | [jipaiqi](https://www.jipaiqi.com/blog/20250212-pao-de-kuai-ji-pai.html) |

Sources disagree on which king leaves the 15-card deck (♦K or ♠K); we remove ♠K, following
gameabc's two-player page.

**Jokers (house rule).** Every Run Fast source removes the jokers. We put them back by default, as
in Dou Dizhu: the small joker ranks above the 2, the big joker above that, and the two together are
the biggest bomb (王炸). They can't be in a straight and aren't a pair, but either may go with a
triple as its one extra card. On a black-and-white screen the jokers can't rely on colour (real
cards print the big joker in colour), so the big joker has a solid star and the word BIG, the small
joker an outline star and the word small. The host can take them out.

## Two, three or four players

The game is usually played by three, 16 cards each from the 48-card deck. We deal 16 each for three
too, and 12 each for four (11 from the 15-card deck), a house choice so four hands still fit one
deck; the cards left over stay face down.

For two, the 48 cards are dealt 16 each and the other 16 are
set aside unseen for the whole game ([gameabc 关牌](https://www.gameabc.com/news/201906/5445.html),
[tcy365](https://m.tcy365.com/news/d22884.html)). That keeps the game uncertain: you never know
which cards the other player holds. 多乐跑得快 offers a two-player "单挑" room
([App Store](https://apps.apple.com/app/id1076227166)).

The holder of ♠3 leads the first game; if ♠3 is in the unused pile, the ♠4 holder, and so on
([gameabc 关牌](https://www.gameabc.com/news/201906/5445.html)). Some rules make the first play
include ♠3; [sdcb/pao-de-kuai](https://github.com/sdcb/pao-de-kuai) does not, and neither do we.
The winner leads the next game ([joypip](https://joypip.com/zh-cn/game/paodekuai/)).

## Plays

3 is lowest, then up to K, A, and 2 highest; suits never decide anything else.

| Play | Rule here | Notes |
|---|---|---|
| Single, pair | | |
| Pairs in a row (连对) | 3+ pairs, up to A | some regions allow 2; we play 3+ (house rule) |
| Straight (顺子) | 4+ cards, 3 to A, no 2 or joker, no wrap | sources say 5+; we play 4+ (house rule). Baidu Baike EN alone allows A2345 |
| Three of a kind (三张, 三带一, 三带对) | alone, with one card, or with a pair; never two different cards | house rule, as gameabc's two-player rules (a pair); many apps want exactly two extras |
| Plane (飞机) | 2+ triples in a row, alone, or with one card or one pair per triple | 80166 also allows bare triples in a row |
| Bomb (炸弹) | four of a kind; AAA in the 16-card game; both jokers (biggest) | AAA is the biggest bomb per sohu; no source has KKK as a bomb |
| Four with extras | not allowed | 91sui and hi8 forbid it; some apps make it a setting |

A play must be the same kind, the same number of cards and higher; triples and planes compare the
triples only. A bomb beats anything but a bigger bomb.

## Special rules

- **Must beat (有牌必压).** If you can beat the cards, bombs included, you must
  ([80166](https://www.80166.com/guide/rule/pdk.html), [hi8](https://hi8.com/g/paodekuai)). Many
  rooms play without it. It started on by default, but in play it felt like a broken Pass button,
  so it is now off by default and the host can switch it on.
- **One card left (报单).** When the other player is down to one card, a single you play must be
  your highest card ([80166](https://www.80166.com/guide/rule/pdk.html),
  [hi8](https://hi8.com/g/paodekuai)). With three players, breaking this makes you pay for everyone
  (包赔); with two there is only one loser, so the app simply enforces it.
- **Last cards.** Rules that make a triple carry two extras let your last cards go with fewer
  ([joypip](https://joypip.com/zh-cn/game/paodekuai/), [sohu](https://www.sohu.com/a/393374165_120099902)).
  Here a triple may always go alone or with one card, so there is no special last-cards rule: an
  answer always has the same extras as the play it beats.
- **After a pass** the turn moves on. When everyone else has passed, the player who played last
  leads anything. With two players, one pass ends the round.
- **One card left.** The rule looks at the next player: when they hold one card, a single you play
  must be your highest.

## Scoring

- The loser pays one point per card left ([91sui](https://www.91sui.com/Home/GameDetail?id=2)).
  With three or four players every loser pays the winner for their own cards.
- Double if they never played a card (被关, [hi8](https://hi8.com/g/paodekuai)).
- Nothing if they were down to one card
  ([80166](https://www.80166.com/guide/rule/pdk.html), [sdcb](https://github.com/sdcb/pao-de-kuai)).
- Bombs: sources range from no score (most apps) to 10 each, sometimes only if not beaten. We give
  10 for a bomb that isn't answered by a bigger one ([91sui](https://www.91sui.com/Home/GameDetail?id=2)),
  from every other player.
- Giving up (house rule): the player with the fewest cards wins, and only the one who gave up pays.


## Tribute (进贡, house rule)

Not part of Run Fast; borrowed from Guandan (掼蛋) at the players' request. Before every game after
the first, the biggest loser of the last game (most cards left; on a tie, the first after the
winner; whoever gave up, if anyone did) picks any card to give the winner, the winner gives any card
back (还贡), and the loser leads. If the loser was dealt both jokers there is no tribute (抗贡) and
the winner leads. The other players sit it out. In the app the two gifts are the first two entries
of the game log, one card each, so they replay and sync like any other turn. A game started from the
lobby has none.
## What existing games do, and what we copied

| Pattern | Where | Here |
|---|---|---|
| Hint button (提示), one legal play per press | hi8, 多乐 | **Hint**, cycles through plays, cheapest first |
| Pass only when nothing beats, automatic pass | hi8 | Off by default: you may always pass. With must-beat on, Pass is disabled while you can beat; auto-pass is a menu option |
| Card counter (记牌器), unseen count per rank | hi8, jipaiqi | Menu option; counts the face-down pile as unseen |
| Raise picked cards | most apps | Picked cards turn black: a raise is a small shift on e-ink, inversion is unmistakable |
| Drag across cards to pick a run | hi8 | Not copied: dragging is laggy on e-ink |
| 20-second turn timer, auto-play | joypip | Not copied: this is for relaxed family games |

Open-source engines ([sdcb/pao-de-kuai](https://github.com/sdcb/pao-de-kuai),
[esrrhs/paodekuai_ai](https://github.com/esrrhs/paodekuai_ai),
[tianhe1986/PaoDeKuaiServer](https://github.com/tianhe1986/PaoDeKuaiServer)) all classify a play
from a 13-slot count of ranks into a type with a key rank and length, and allow a pass only when the
set of beating plays is empty. `js/rules.js` works the same way.

## The e-ink browser and networking

Same constraints and design as [eink-battleship](https://github.com/weilidai2001/eink-battleship):
JavaScript written to ES2018 (checked with acorn) for the Boox's old WebView; no CSS `inset`,
`aspect-ratio`, `min()/max()/clamp()` or flex `gap`; a small MQTT client; every public broker at
once, including one on port 443 for networks that block 8084/8884; full-state sync with revision
numbers so lost or repeated messages and reloads recover.

The game is a log of turns ({ by, cards }, no cards for a pass) plus a deal seed. Turns strictly
alternate, so only one device can ever add the next entry, and each device checks the other's
turns against the same rules before accepting them. The tests play full games over a simulated
relay that drops 25% and duplicates 20% of messages.
