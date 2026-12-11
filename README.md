# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/nugrozzz/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/nugrozzz/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Launch Radar — walk-forward miss x1.61 on 76 ratio-trimmed clean comps (LOO x2.77; untrimmed 92-comp WF x2.08 and full 128-peer WF x2.86 printed too), odds CV AUC 0.852 / Brier 0.153 on 525 peers, terms kept 3/8 + 4/8 by two held-out tests, 758/758 accounted on the cover.**

A token launch radar with the proof attached. It reads a sealed DefiLlama snapshot of 758 protocols and ranks 198 pre-token protocols (watchlist 40/40) by implied launch value: value-if-it-launches from a ridge size curve fitted on 76 ratio-trimmed clean comps — traded protocols of the same kind the board ranks, derivative/exchange/versioned peers excluded by the board's own mechanical rule, mcap/TVL trimmed to [0.02, 5] so dead tokens and speculative premiums do not set the curve, every exclusion counted on the cover — times launch odds from a logistic model on 525 non-derivative peers. Both models earn their terms through a forward-selection gauntlet with one revisit pass: a candidate term stays only if it improves the combined score of two held-out tests by a stated margin (leave-one-out + listed-date walk-forward for value; 10-fold CV + walk-forward Brier for odds), and a slug-length placebo is rejected by both. Untrimmed, full-peer and trim-tradeoff numbers print beside the headline so the curation is auditable; odds calibration bins print in the proof tab. Every protocol sits in one named accounting lane; excluded giants and never-farm rows are named on the cover; value bands are measured leave-one-out residual quantiles with stated vs measured coverage; rank ranges come from 200 bootstrap refits. Farm verdicts are pro-rata economics at a $7,500 position against a $50/h wage bar, re-priceable in the dashboard at any position size, pool share and hurdle, with CSV/JSON export, a compare-3 dossier view, and a browser refit that checks the printed coefficients on the page.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

Node 22 or newer, standard library only, no network. Deterministic: two runs on the same snapshot write the same bytes (seeded RNG for placebo, CV folds and bootstrap). Runtime is about 12 seconds, most of it the ablation gauntlet and held-out refits.

---
