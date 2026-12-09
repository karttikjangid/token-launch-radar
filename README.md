# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/karttikjangid/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/karttikjangid/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar reads a sealed DefiLlama snapshot, accounts for all 758 protocols, and ranks the 198 that record no token (and are not a wrapped, staked, bridged or exchange product) by implied value: what a token would be worth if it launched, from a size curve fitted on the protocols whose token trades, times token odds fitted on how often peers with the same no-token age, TVL, 7-day growth and category already carry one. Every term is tested held-out, every row carries a range, and every protocol gets a costed, timed farm plan and a FARM / MARGINAL / SKIP verdict.

The static dashboard (no network) recomputes the whole board in the browser from the raw snapshot with the same engine `main.ts` runs (`dashboard/radar.js`) and checks it against `board.json`'s digest.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json   # Node 22.18+
open out/dashboard/index.html                                                       # board, detail, model, ledger
sh tools/shoot.sh path/to/input-dir                                                  # rebuild the three screenshots
```

## Files

- `main.ts`: reads the snapshot, runs the engine, checks the gate's rules, writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json`.
- `dashboard/radar.js`: the engine (classification, value model, odds model, held-out tests, bootstrap ranks, farm economics and steps), shared by Node and the page.
- `dashboard/app.js`, `app.css`, `index.html`: the page (board, detail view, model and tests, ledger of all protocols).
- `vendor/makefun-board.ts`: make.fun's dossier library, vendored unchanged.

Implied values are model estimates from the snapshot's own figures, not prices and not advice; DefiLlama recording no token for a protocol is not proof it has none.

---

<sub>Entered on [make.fun](https://make.fun/?ref=9rnddz2h&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
