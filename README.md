# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/nugrozzz/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/nugrozzz/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Launch Radar v2 — LOO miss x3.61 (v1 x4.52, flat x4.91), walk-forward x3.06 vs v1 x6.24, odds CV AUC 0.762 / Brier 0.166, 758/758 accounted on the cover.**

A token launch radar with the proof attached. It reads a sealed DefiLlama snapshot of 758 protocols and ranks 198 pre-token protocols (watchlist 40/40) by expected launch value: value-if-it-launches from a Huber-robust log-log size curve fitted on the 128 protocols with a positive recorded market cap, times launch odds from a logistic model. Both models are proven held-out in the same run that writes the board — leave-one-out and listed-date walk-forward for the value curve (against the v1 model, a flat 0.25xTVL, and a shuffled-TVL placebo), stratified 5-fold CV for the odds (AUC and Brier, with in-sample figures labelled as in-sample). Every protocol sits in a named accounting lane (ranked / already trading / token recorded without a positive mcap / set aside with a reason), every row carries a bootstrap rank range from 160 refits of both models, and every farm plan carries an economic verdict (FARM / MARGINAL / WAIT, net per hour, break-even pool share and odds) under one stated scenario. The dashboard shows the evidence cover, the board with search/filters/sorts, a detail drawer that recomputes each row on the page, a proof tab, the accounting lanes, and the already-trading peers with fitted-vs-actual misses.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

Node 22 or newer, standard library only, no network. Deterministic: two runs on the same snapshot write the same bytes (seeded RNG for the placebo, CV folds and bootstrap). Runtime is about 5 seconds, most of it the held-out refits.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
