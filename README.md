# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/nugrozzz/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/nugrozzz/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot of 758 protocols and ranks 198 pre-token protocols by the value a launch could plausibly carry. Instead of a flat TVL multiple, the model calibrates the market's own price for a dollar of TVL from the 144 already-traded protocols in the same snapshot — a per-category median market-cap/TVL multiple (winsorized, with a global-median fallback), adjusted by a 7-day TVL growth factor and a protocol maturity factor. Every ranked row carries its own risk flags (micro TVL, contracting or spiking TVL, young or unknown age, single-chain, uncategorized) and a concrete 7-step farm plan generated from its category, chain, TVL and age, with capital, gas and time estimates. The dashboard shows the board with search and filters, a per-protocol detail view that recomputes the implied value in the page and shows the full arithmetic, and a Live view of the traded peers whose ratios price the board.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

Node 22 or newer, standard library only. The program reads the snapshot, writes `board.json`, `data.js`, the dashboard, the screenshots and `dossier.json` to the output directory, and is deterministic: two runs on the same snapshot write the same bytes.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
