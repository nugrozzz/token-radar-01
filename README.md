# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/nugrozzz/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/nugrozzz/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Launch Radar v8 — WF median x1.61, odds Brier 0.148 / AUC 0.862, 758 accounting + ranked board on the cover.**

A token launch radar with the proof attached. It reads a sealed DefiLlama snapshot of 758 protocols and ranks 198 pre-token protocols (watchlist 40/40) by implied launch value: value-if-it-launches from a ridge size curve fitted on 76 ratio-trimmed clean comps — traded protocols of the same kind the board ranks, derivative/exchange/versioned peers excluded by the board's own mechanical rule, mcap/TVL trimmed to [0.02, 5] so dead tokens and speculative premiums do not set the curve, every exclusion counted on the cover — times launch odds from a logistic model on 525 non-derivative peers. Both models earn their terms through a forward-selection gauntlet with one revisit pass: a candidate term stays only if it improves the combined score of two held-out tests by a stated margin (leave-one-out + listed-date walk-forward for value; 10-fold CV + walk-forward Brier for odds), and a slug-length placebo is rejected by both. Untrimmed, full-peer and trim-tradeoff numbers print beside the headline so the curation is auditable; odds calibration bins print in the proof tab. The v8 odds gauntlet also tries log-age curvature, size curvature and a shrunken chain token rate; selection keeps the age curvature only (odds peak, then fade), lifting 10-fold CV to AUC 0.862 / Brier 0.148 and walk-forward Brier to 0.212, placebo still rejected. Every protocol sits in one named accounting lane; excluded giants and never-farm rows are named on the cover; value bands are measured leave-one-out residual quantiles with stated vs measured coverage; rank ranges come from 200 bootstrap refits.

## What's on the board

- **Farm verdicts on every row** — 12 FARM · 65 MARGINAL · 121 WAIT at a $7,500 position against a $50/h wage bar, pro-rata economics after gas and capital carry, net $/h printed beside each verdict.
- **Costed farm plan per protocol** — dated steps, gas and time per step, break-even pool share / odds, and an exit rule; the detail drawer shows the net waterfall and the bootstrap rank range next to the plan.
- **What-if sliders** — position size, pool % and wage $/h re-price every verdict live in the browser.
- **Compare-3** — tick any three rows and read their dossiers side by side (implied range, rank range, verdict, TVL/age).
- **CSV / JSON export** — the filtered board in one click, ranges and verdicts included.
- **Search · filter · sort** — tier chips, category filter, sort by implied value, launch odds, value-if-launches, net $/h or TVL.
- **Browser refit + self-check strip** — the page re-fits the value curve from the embedded clean comps and compares coefficients, checks rank order, watchlist coverage, the 758/758 ledger and placebo rejection, on the cover.
- **Proof tab** — ablation tables for both models (every term, kept or out), odds calibration bins, the miss-vs-trim tradeoff table, and the clean comps plotted log-log against the fitted curve.
- **Accounting tab** — all 758 protocols in named lanes, set-aside rows listed largest-first with their reason; nothing silently dropped.
- **NEVER RANKED / NEVER FARM panels** — the excluded giants and the worst rows per hour worked, named on the cover.

## Screenshots

![Cover — ranked board with farm verdicts, held-out proof, feature strip](screenshots/1-cover.png)

![Detail — rank range, net waterfall, costed farm plan](screenshots/2-detail.png)

![Proof — scatter, calibration, trim tradeoff](screenshots/3-proof.png)

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

Node 22 or newer, standard library only, no network. Deterministic: two runs on the same snapshot write the same bytes (seeded RNG for placebo, CV folds and bootstrap). Runtime is about 16 seconds, most of it the ablation gauntlet and held-out refits.

---
