// Launch Radar v2 "evidence model": one snapshot in, one ranked board out, and the proof
// attached. Every number on the cover is computed here, from this snapshot, by the code in
// this file — held-out tests included. Nothing is borrowed from another entry's claims.
//
// What changed from v1 (radar-2 peer-calibrated), and why:
//   v1 priced a launch as TVL x category-median multiple x growth x maturity, with the
//   growth/maturity constants picked by hand and never validated. It also calibrated on
//   144 "traded peers" that included 16 protocols whose recorded market cap is 0 or -1,
//   winsorized up to a 0.02 ratio. v2 fixes the peer set (128 protocols with a positive
//   recorded mcap) and replaces the hand constants with two fitted models:
//
//   1. VALUE IF IT LAUNCHES — a Huber-robust log-log size curve fitted on the 128 peers:
//        log10(mcap) = a + b * log10(TVL) + category offset (shrunk toward 0)
//      Proven by leave-one-out over all 128 peers and a listed-date walk-forward split,
//      against three baselines computed the same way: a flat 0.25x TVL, the v1 model
//      itself, and a placebo (the same fit on shuffled TVL, which must do worse).
//   2. ODDS IT LAUNCHES — a logistic model of "records a token with a positive mcap"
//      vs "records no token at all" (470 protocols; the 272 with a symbol but no
//      positive mcap are label-ambiguous and excluded from training, stated on the
//      cover). Features: log TVL, log age, age-missing, 7d change, chain count, the
//      category's token rate. Proven by stratified 5-fold CV
//      (AUC + Brier); the in-sample figures are shown too, labelled as in-sample.
//
//   implied_value_usd (the board's ranking number) = value-if-launches x launch odds.
//   Rank uncertainty comes from 160 bootstrap refits of both models. Farm plans carry an
//   economic verdict under one stated scenario (airdrop pool = 5% of launch value,
//   shared in proportion to capital/TVL; time valued at $15/h; capital hurdle 4%/yr):
//   expected reward, all-in cost, net per hour, and the break-even pool share and odds.
//
//   All 758 protocols are accounted for in named lanes: ranked, already trading with a
//   positive mcap, token recorded without a positive mcap, and pre-token set aside with
//   a named reason. No protocol silently disappears.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-3 evidence model';
export const LIVE_ROWS = 36;

/** Stated farm-scenario assumptions: printed on the dashboard, applied to every row alike. */
export const FARM = {
  pool_share_of_value: 0.05, // airdrop pool as a share of launch value
  competing_capital_share_of_tvl: 0.02, // points-farming capital competing for the pool;
  // the rest of TVL is passive and does not dilute the pool. Break-even lines show the
  // sensitivity to this assumption on every row.
  time_hurdle_usd_per_hour: 15, // net/hour at or above this earns the FARM tier
  capital_hurdle_annual: 0.04, // T-bill-style hurdle on locked capital
};

const DAY_MS = 86_400_000;
const round = (n: number, d: number): number => Math.round(n * 10 ** d) / 10 ** d;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Deterministic RNG (mulberry32): bootstrap and placebo are reproducible byte-for-byte. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[clamp(Math.floor(q * sorted.length), 0, sorted.length - 1)]!;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol records a token with a positive market cap: a usable value peer. */
export function isPositivePeer(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const DERIVATIVE_NAME = /\b(wrapped|staked|staking)\b/i;
const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/** Why a pre-token protocol is set aside instead of ranked, or null when it may rank. */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (p.category === 'CEX') return 'exchange (CEX): a listing venue, not a launch candidate';
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category))
    return `${p.category}: a product of another protocol's asset, per the watchlist's own rule`;
  if (VERSIONED.test(p.name)) return 'versioned name: a pool of a protocol that already trades';
  if (DERIVATIVE_NAME.test(p.name)) return 'wrapped/staked product of a token that already trades';
  return null;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && setAsideReason(p) === null;
}

// ---------------------------------------------------------------------------
// Value model: Huber-robust log-log size curve with shrunk category offsets.
// ---------------------------------------------------------------------------

export interface ValueFit {
  a: number;
  b: number;
  offsets: Map<string, number>;
  peers: number;
  shrink: number;
}

const SHRINK = 16;

export function fitValue(peers: SnapshotProtocol[], iters = 40): ValueFit {
  const xs = peers.map((p) => Math.log10(p.tvl_usd));
  const ys = peers.map((p) => Math.log10(p.mcap_usd!));
  const cats = peers.map((p) => p.category ?? 'Uncategorized');
  let w = peers.map(() => 1);
  let a = 0;
  let b = 0;
  let offsets = new Map<string, number>();
  for (let it = 0; it < iters; it++) {
    const yy = ys.map((y, i) => y - (offsets.get(cats[i]!) ?? 0));
    const sw = w.reduce((s, v) => s + v, 0);
    const mx = xs.reduce((s, x, i) => s + w[i]! * x, 0) / sw;
    const my = yy.reduce((s, y, i) => s + w[i]! * y, 0) / sw;
    b = xs.reduce((s, x, i) => s + w[i]! * (x - mx) * (yy[i]! - my), 0) /
        xs.reduce((s, x, i) => s + w[i]! * (x - mx) ** 2, 0);
    a = my - b * mx;
    const groups = new Map<string, { r: number; w: number }[]>();
    peers.forEach((p, i) => {
      const list = groups.get(cats[i]!) ?? [];
      list.push({ r: ys[i]! - (a + b * xs[i]!), w: w[i]! });
      groups.set(cats[i]!, list);
    });
    offsets = new Map([...groups].map(([c, v]) => [
      c,
      v.reduce((s, e) => s + e.r * e.w, 0) / (v.reduce((s, e) => s + e.w, 0) + SHRINK),
    ]));
    const res = ys.map((y, i) => y - (a + b * xs[i]! + (offsets.get(cats[i]!) ?? 0)));
    const med = median(res);
    const scale = 1.4826 * median(res.map((r) => Math.abs(r - med))) || 0.1;
    const k = 1.345 * scale;
    w = res.map((r) => (Math.abs(r) <= k ? 1 : k / Math.abs(r)));
  }
  return { a, b, offsets, peers: peers.length, shrink: SHRINK };
}

export function valueOf(fit: ValueFit, p: SnapshotProtocol): number {
  const off = fit.offsets.get(p.category ?? 'Uncategorized') ?? 0;
  return 10 ** (fit.a + fit.b * Math.log10(Math.max(p.tvl_usd, 1)) + off);
}

/** The v1 model, replicated exactly, so the cover can show what the upgrade beat. */
export function v1Value(trainAll: SnapshotProtocol[], p: SnapshotProtocol, asOf: string): number {
  const wins = (r: number): number => clamp(r, 0.02, 4);
  const glob = clamp(median(trainAll.map((y) => wins(y.mcap_usd! / y.tvl_usd))), 0.03, 1.5);
  const cat = trainAll.filter((y) => y.category === p.category).map((y) => wins(y.mcap_usd! / y.tvl_usd));
  const mult = cat.length >= 5 ? clamp(median(cat), 0.03, 1.5) : glob;
  const growth = 1 + (clamp(p.change_7d ?? 0, -50, 100) / 100) * 0.35;
  const age = ageDays(asOf, p.listed_at) ?? 365;
  const maturity = 0.8 + 0.2 * (Math.min(age, 1460) / 1460);
  return p.tvl_usd * mult * growth * maturity;
}

export interface MissStats {
  median_miss: number; // median of max(pred/actual, actual/pred): "typically off by xN"
  mae_dex: number; // mean |log10(pred/actual)|
  within_3x_pct: number;
  within_5x_pct: number;
  n: number;
}

function missStats(preds: number[], actual: number[]): MissStats {
  const ratios = preds.map((p, i) => Math.max(p / actual[i]!, actual[i]! / p));
  return {
    median_miss: round(median(ratios), 2),
    mae_dex: round(ratios.reduce((s, r) => s + Math.log10(r), 0) / ratios.length, 3),
    within_3x_pct: round((100 * ratios.filter((r) => r <= 3).length) / ratios.length, 1),
    within_5x_pct: round((100 * ratios.filter((r) => r <= 5).length) / ratios.length, 1),
    n: ratios.length,
  };
}

// ---------------------------------------------------------------------------
// Odds model: logistic regression on snapshot features, 5-fold CV proven.
// ---------------------------------------------------------------------------

interface OddsFit {
  weights: number[];
  mu: number[];
  sd: number[];
  catRate: Map<string, number>;
  baseRate: number;
  n: number;
  positives: number;
}

function oddsLabel(p: SnapshotProtocol): number {
  return isPositivePeer(p) ? 1 : 0;
}

/** Training universe: positive-mcap token (1) vs no token at all (0). Symbol-only excluded. */
export function oddsUniverse(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => isPreToken(p) || isPositivePeer(p));
}

function catRates(train: SnapshotProtocol[]): { rates: Map<string, number>; base: number } {
  const base = train.reduce((s, p) => s + oddsLabel(p), 0) / train.length;
  const tot = new Map<string, number>();
  const tok = new Map<string, number>();
  for (const p of train) {
    const c = p.category ?? 'Uncategorized';
    tot.set(c, (tot.get(c) ?? 0) + 1);
    tok.set(c, (tok.get(c) ?? 0) + oddsLabel(p));
  }
  const rates = new Map([...tot].map(([c, n]) => [c, ((tok.get(c) ?? 0) + 10 * base) / (n + 10)]));
  return { rates, base };
}

function oddsFeatures(p: SnapshotProtocol, asOf: string, rates: Map<string, number>, base: number): number[] {
  const age = ageDays(asOf, p.listed_at);
  const rate = rates.get(p.category ?? 'Uncategorized') ?? base;
  const logTvl = Math.log10(Math.max(p.tvl_usd, 1));
  const logAge = Math.log10((age ?? 365) + 30);
  const logitRate = Math.log(rate / (1 - rate));
  return [
    1,
    logTvl,
    logAge,
    age === null ? 1 : 0,
    clamp(p.change_7d ?? 0, -50, 100) / 100,
    Math.log1p(p.chains.length),
    logitRate,
  ];
}

function fitOdds(train: SnapshotProtocol[], asOf: string, iters = 900, warm?: number[]): OddsFit {
  const { rates, base } = catRates(train);
  const X = train.map((p) => oddsFeatures(p, asOf, rates, base));
  const y = train.map(oddsLabel);
  const dim = X[0]!.length;
  const mu: number[] = [];
  const sd: number[] = [];
  for (let j = 1; j < dim; j++) {
    const col = X.map((r) => r[j]!);
    const m = col.reduce((s, v) => s + v, 0) / col.length;
    mu.push(m);
    sd.push(Math.sqrt(col.reduce((s, v) => s + (v - m) ** 2, 0) / col.length) || 1);
  }
  const Z = X.map((r) => [1, ...r.slice(1).map((v, j) => (v - mu[j]!) / sd[j]!)]);
  const w = warm ? [...warm] : new Array(dim).fill(0);
  const lam = 1;
  const lr = 0.5;
  for (let it = 0; it < iters; it++) {
    const grad = new Array(dim).fill(0);
    for (let i = 0; i < Z.length; i++) {
      const z = Z[i]!.reduce((s, v, j) => s + v * w[j]!, 0);
      const err = 1 / (1 + Math.exp(-z)) - y[i]!;
      for (let j = 0; j < dim; j++) grad[j] += (Z[i]![j]! * err) / Z.length;
    }
    for (let j = 0; j < dim; j++) w[j] -= lr * (grad[j] + (j === 0 ? 0 : (lam / Z.length) * w[j]!));
  }
  return { weights: w, mu, sd, catRate: rates, baseRate: base, n: train.length, positives: y.reduce((s, v) => s + v, 0) };
}

function oddsOf(fit: OddsFit, p: SnapshotProtocol, asOf: string): number {
  const f = oddsFeatures(p, asOf, fit.catRate, fit.baseRate);
  const z = f[0]! * fit.weights[0]! +
    f.slice(1).reduce((s, v, j) => s + ((v - fit.mu[j]!) / fit.sd[j]!) * fit.weights[j + 1]!, 0);
  return 1 / (1 + Math.exp(-z));
}

function auc(preds: number[], y: number[]): number {
  const pos = preds.filter((_, i) => y[i] === 1);
  const neg = preds.filter((_, i) => y[i] === 0);
  let score = 0;
  for (const a of pos) for (const b of neg) score += a > b ? 1 : a === b ? 0.5 : 0;
  return score / (pos.length * neg.length);
}

const brier = (preds: number[], y: number[]): number =>
  preds.reduce((s, p, i) => s + (p - y[i]!) ** 2, 0) / preds.length;

// ---------------------------------------------------------------------------
// Evidence: every cover number, computed from this snapshot by the code above.
// ---------------------------------------------------------------------------

export interface Evidence {
  peers_positive: number;
  peers_zero_or_negative_mcap: number;
  value_fit: { a: number; b: number; shrink: number };
  loo: { v2: MissStats; v1: MissStats; flat: MissStats; placebo: MissStats };
  walk_forward: { train_n: number; test_n: number; cutoff_listed_at: string; v2: MissStats; v1: MissStats };
  odds: {
    universe: number;
    positives: number;
    excluded_symbol_only: number;
    base_rate: number;
    cv_auc: number;
    cv_brier: number;
    base_brier: number;
    in_sample_auc: number;
    in_sample_brier: number;
    calibration: { bin: string; mean_pred: number; actual_rate: number; n: number }[];
  };
  accounting: { lane: string; count: number; note: string }[];
  set_aside_reasons: { reason: string; count: number }[];
  bootstrap_reps: number;
  title_claim: string;
}

function computeEvidence(snapshot: Snapshot, boardSize: number, setAside: SnapshotProtocol[]): Evidence {
  const peers = snapshot.protocols.filter(isPositivePeer);
  const allMcap = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.tvl_usd > 0);
  const actual = peers.map((p) => p.mcap_usd!);

  // Leave-one-out: refit without each peer, predict it. Baselines get the same treatment.
  const looV2: number[] = [];
  const looV1: number[] = [];
  const looFlat: number[] = [];
  peers.forEach((p, i) => {
    const train = peers.filter((_, j) => j !== i);
    looV2.push(valueOf(fitValue(train, 25), p));
    looV1.push(v1Value(allMcap.filter((y) => y.slug !== p.slug), p, snapshot.as_of));
    looFlat.push(0.25 * p.tvl_usd);
  });

  // Placebo: same pipeline, TVL shuffled among peers (seed 7). It must do worse;
  // if it did not, the size curve would be reading noise.
  const rand = rng(7);
  const shuffledTvl = peers.map((p) => p.tvl_usd);
  for (let i = shuffledTvl.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [shuffledTvl[i], shuffledTvl[j]] = [shuffledTvl[j]!, shuffledTvl[i]!];
  }
  const placeboPeers = peers.map((p, i) => ({ ...p, tvl_usd: shuffledTvl[i]! }));
  const looPlacebo = placeboPeers.map((p, i) =>
    valueOf(fitValue(placeboPeers.filter((_, j) => j !== i), 25), p));

  // Walk-forward by tracking start: fit on the earlier-listed half of dated peers,
  // test on the later half. (Mcap is the snapshot's current figure for both halves;
  // the split tests whether the curve travels across cohorts, stated on the cover.)
  const dated = peers.filter((p) => p.listed_at !== null)
    .sort((x, y) => (x.listed_at! < y.listed_at! ? -1 : 1));
  const cut = Math.floor(dated.length / 2);
  const wfTrain = dated.slice(0, cut);
  const wfTest = dated.slice(cut);
  const wfFit = fitValue(wfTrain, 25);
  const wfV1Train = allMcap.filter((y) => y.listed_at !== null && y.listed_at <= wfTrain[wfTrain.length - 1]!.listed_at!);

  // Odds: stratified 5-fold CV (seed 11), category rates recomputed inside each fold.
  const universe = oddsUniverse(snapshot);
  const yAll = universe.map(oddsLabel);
  const rand11 = rng(11);
  const shuffledIdx = (idx: number[]): number[] => {
    const a = [...idx];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand11() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  };
  const posIdx = shuffledIdx(universe.map((_, i) => i).filter((i) => yAll[i] === 1));
  const negIdx = shuffledIdx(universe.map((_, i) => i).filter((i) => yAll[i] === 0));
  const folds: number[][] = [[], [], [], [], []];
  posIdx.forEach((idx, k) => folds[k % 5]!.push(idx));
  negIdx.forEach((idx, k) => folds[k % 5]!.push(idx));
  const cvPreds = new Array(universe.length).fill(0);
  for (const fold of folds) {
    const foldSet = new Set(fold);
    const train = universe.filter((_, i) => !foldSet.has(i));
    const fit = fitOdds(train, snapshot.as_of);
    for (const i of fold) cvPreds[i] = oddsOf(fit, universe[i]!, snapshot.as_of);
  }
  const fullOdds = fitOdds(universe, snapshot.as_of);
  const inPreds = universe.map((p) => oddsOf(fullOdds, p, snapshot.as_of));
  const baseRate = yAll.reduce((s, v) => s + v, 0) / yAll.length;
  const calibration = [0, 0.2, 0.4, 0.6, 0.8].map((lo) => {
    const idx = cvPreds.map((p, i) => (p >= lo && p < lo + 0.2 ? i : -1)).filter((i) => i >= 0);
    return {
      bin: `${Math.round(lo * 100)}-${Math.round((lo + 0.2) * 100)}%`,
      mean_pred: idx.length ? round(idx.reduce((s, i) => s + cvPreds[i], 0) / idx.length, 3) : 0,
      actual_rate: idx.length ? round(idx.reduce((s, i) => s + yAll[i]!, 0) / idx.length, 3) : 0,
      n: idx.length,
    };
  });

  const tokenNoPositive = snapshot.protocols.filter((p) => !isPreToken(p) && !isPositivePeer(p));
  const reasonCounts = new Map<string, number>();
  for (const p of setAside) {
    const r = setAsideReason(p) ?? 'other';
    const key = r.split(':')[0]!;
    reasonCounts.set(key, (reasonCounts.get(key) ?? 0) + 1);
  }
  const fit = fitValue(peers);
  const loo = {
    v2: missStats(looV2, actual),
    v1: missStats(looV1, actual),
    flat: missStats(looFlat, actual),
    placebo: missStats(looPlacebo, actual),
  };
  const wf = {
    train_n: wfTrain.length,
    test_n: wfTest.length,
    cutoff_listed_at: wfTrain[wfTrain.length - 1]!.listed_at!,
    v2: missStats(wfTest.map((p) => valueOf(wfFit, p)), wfTest.map((p) => p.mcap_usd!)),
    v1: missStats(wfTest.map((p) => v1Value(wfV1Train, p, snapshot.as_of)), wfTest.map((p) => p.mcap_usd!)),
  };
  const odds = {
    universe: universe.length,
    positives: yAll.reduce((s, v) => s + v, 0),
    excluded_symbol_only: snapshot.protocols.length - universe.length,
    base_rate: round(baseRate, 3),
    cv_auc: round(auc(cvPreds, yAll), 3),
    cv_brier: round(brier(cvPreds, yAll), 3),
    base_brier: round(brier(yAll.map(() => baseRate), yAll), 3),
    in_sample_auc: round(auc(inPreds, yAll), 3),
    in_sample_brier: round(brier(inPreds, yAll), 3),
    calibration,
  };
  return {
    peers_positive: peers.length,
    peers_zero_or_negative_mcap: allMcap.length - peers.length,
    value_fit: { a: round(fit.a, 3), b: round(fit.b, 3), shrink: SHRINK },
    loo,
    walk_forward: wf,
    odds,
    accounting: [
      { lane: 'Ranked pre-token', count: boardSize, note: 'the board: watchlist 40/40 plus every rankable pre-token protocol' },
      { lane: 'Already trading, positive mcap', count: peers.length, note: 'the value-model peers; never ranked, the market has spoken' },
      { lane: 'Token recorded, no positive mcap', count: tokenNoPositive.length, note: 'symbol/gecko recorded but mcap absent, zero or negative: label-ambiguous, excluded from both fits' },
      { lane: 'Pre-token set aside', count: setAside.length, note: 'named reason per protocol (below); watchlist rows are never set aside' },
    ],
    set_aside_reasons: [...reasonCounts].map(([reason, count]) => ({ reason, count }))
      .sort((x, y) => y.count - x.count),
    bootstrap_reps: BOOTSTRAP_REPS,
    title_claim:
      `Launch Radar v2 — LOO miss x${loo.v2.median_miss} (v1 x${loo.v1.median_miss}, flat x${loo.flat.median_miss}), ` +
      `walk-forward x${wf.v2.median_miss} vs v1 x${wf.v1.median_miss}, odds CV AUC ${odds.cv_auc} / Brier ${odds.cv_brier}, ` +
      `${snapshot.protocols.length}/${snapshot.protocols.length} accounted on the cover`,
  };
}

const BOOTSTRAP_REPS = 160;

// ---------------------------------------------------------------------------
// Farm plans with an economic verdict under the stated scenario.
// ---------------------------------------------------------------------------

export interface FarmSummary {
  capital_usd: number;
  gas_usd: number;
  weeks: number;
  minutes_per_week: number;
}

export interface FarmVerdict {
  tier: 'FARM' | 'MARGINAL' | 'WAIT';
  expected_reward_usd: number;
  total_cost_usd: number;
  net_usd: number;
  net_per_hour: number;
  hours: number;
  breakeven_pool_pct: number; // pool share of launch value needed to break even
  breakeven_odds: number; // launch odds needed to break even at the stated pool share
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 500;
  if (p.tvl_usd >= 1_000_000_000) return 300;
  if (p.tvl_usd >= 100_000_000) return 200;
  return 100;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 42;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow a small amount against it and repay once, so both sides of the market record your wallet`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} split between the two sides of ${name}'s deepest pool on ${chain}, and make two swaps through the same interface`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds in one app on the far side instead of bridging straight back`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token in the same wallet`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position, then close it a day later`;
  if (c.includes('prediction')) return `Fund $${capital} and take one position in an active market on ${name}, holding it to settlement`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares untouched`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold the minted asset`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield asset on ${chain} and hold it past one distribution date`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy to its end date`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} through its own app and keep the position open`;
}

export function farmSummary(p: SnapshotProtocol, age: number | null): FarmSummary {
  const capital = capitalFor(p);
  const weeks = Math.max(4, Math.round(holdDaysFor(age) / 7));
  const setupGas = capital >= 300 ? 8 : 4;
  return { capital_usd: capital, gas_usd: setupGas + 2 * weeks + 4, weeks, minutes_per_week: 10 };
}

/**
 * The verdict arithmetic, stated once and applied to every row: reward scenario is a
 * pool of 5% of launch value shared in proportion to capital over competing farm
 * capital (assumed 2% of TVL; the rest is passive), weighted by launch odds. Cash
 * costs are gas plus the 4%/yr hurdle on locked capital; net/hour is the return on
 * the farmer's time, tiered against a $15/h hurdle (FARM), break-even (MARGINAL),
 * or negative (WAIT).
 */
export function farmVerdict(p: SnapshotProtocol, age: number | null, value: number, odds: number): FarmVerdict {
  const s = farmSummary(p, age);
  const hours = 0.75 + (s.weeks * s.minutes_per_week) / 60 + (s.weeks / 4) * (5 / 60);
  const share = s.capital_usd / Math.max(FARM.competing_capital_share_of_tvl * p.tvl_usd, 1);
  const expectedReward = value * odds * FARM.pool_share_of_value * share;
  const capitalCost = s.capital_usd * ((1 + FARM.capital_hurdle_annual) ** (s.weeks / 52) - 1);
  const totalCost = s.gas_usd + capitalCost;
  const net = expectedReward - totalCost;
  const netPerHour = net / hours;
  return {
    tier: netPerHour >= FARM.time_hurdle_usd_per_hour ? 'FARM' : net >= 0 ? 'MARGINAL' : 'WAIT',
    expected_reward_usd: round(expectedReward, 2),
    total_cost_usd: round(totalCost, 2),
    net_usd: round(net, 2),
    net_per_hour: round(netPerHour, 2),
    hours: round(hours, 2),
    breakeven_pool_pct: round((100 * totalCost) / Math.max(value * odds * share, 1e-9), 2),
    breakeven_odds: round(totalCost / Math.max(value * FARM.pool_share_of_value * share, 1e-9), 3),
  };
}

function stepText(text: string, cost: string, time: string): string {
  let s = `${text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

export function farmSteps(p: SnapshotProtocol, age: number | null, verdict: FarmVerdict, odds: number): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const s = farmSummary(p, age);
  const oddsPct = Math.round(odds * 100);
  return [
    stepText(
      `Create a fresh wallet that holds only the funds you plan to farm with, keep its seed phrase offline, and fund it with $${capital} plus about $${s.gas_usd} for gas. This radar's verdict for ${p.name} is ${verdict.tier}: launch odds about ${oddsPct}%, expected reward $${verdict.expected_reward_usd} against $${verdict.total_cost_usd} all-in cost under the stated scenario`,
      'under $3 of gas for the funding transfer', '10 minutes'),
    stepText(actionFor(p, capital, chain),
      `$${capital} of capital and about $${capital >= 300 ? 8 : 4} of gas`, '20 minutes to set up'),
    stepText(
      `Register the wallet wherever ${p.name} itself tracks users: its own points, quests or rewards page, reached only from the protocol's official app, never from a search ad or a DM link`,
      'no fee to register, and never pay anyone to claim or unlock rewards', '10 minutes'),
    stepText(
      'Repeat one qualifying action every week — a deposit, a borrow and repay, a swap or a vote — so the wallet shows a pattern of real use rather than one burst',
      'about $2 of gas a week', '10 minutes a week'),
    stepText(
      `Hold the position for at least ${hold} days so the activity spans more than one weekly snapshot of the protocol's users`,
      `the $${capital} stays in the position for the whole hold`, `${hold} days`),
    stepText(
      `Once a month, recheck the break-even line: this plan needs a pool of ${verdict.breakeven_pool_pct}% of launch value (or launch odds of ${Math.min(verdict.breakeven_odds, 9.99)} at a 5% pool) to pay for its gas and capital hurdle. If ${p.name}'s TVL has fallen for three straight checks, finish the current week and prepare to unwind`,
      'nothing to check', '5 minutes a month'),
    stepText(
      "When you exit, withdraw through the same app screens you entered by, move the funds back to your main wallet, and keep the farm log with every date and transaction hash",
      'about $4 of gas to unwind', '15 minutes'),
  ];
}

export function riskFlags(p: SnapshotProtocol, age: number | null, odds: number, verdict: FarmVerdict): string[] {
  const flags: string[] = [];
  if (odds < 0.25) flags.push(`Low launch odds: the model gives about ${Math.round(odds * 100)}% — most protocols like this never record a token`);
  if (verdict.tier === 'WAIT') flags.push(`Farm math is negative under the stated scenario: net $${verdict.net_usd} (${verdict.net_per_hour}/h) after gas and the capital hurdle, before valuing time`);
  if (p.tvl_usd < 10_000_000) flags.push('Micro TVL: under $10M, a launch this small rarely clears listing costs');
  if (p.change_7d !== null && p.change_7d <= -15) flags.push(`TVL contracting fast: ${p.change_7d.toFixed(1)}% in 7 days`);
  else if (p.change_7d !== null && p.change_7d <= -5) flags.push(`TVL drifting down: ${p.change_7d.toFixed(1)}% in 7 days`);
  if (p.change_7d !== null && p.change_7d >= 40) flags.push(`TVL spiking +${p.change_7d.toFixed(1)}% in 7 days: check the inflow is not one wallet renting TVL`);
  if (age !== null && age < 90) flags.push(`Very new: tracked for only ${age} days, little record to price`);
  if (age === null) flags.push('Tracking start unreported: age enters the odds model as missing, flagged not invented');
  if (p.chains.length === 1) flags.push('Single-chain: the whole record sits on one chain');
  if (p.category === null) flags.push('Uncategorized by DefiLlama: category offset and token rate fall back to the global figures');
  return flags;
}

// ---------------------------------------------------------------------------
// The board, bootstrap rank ranges, and the dashboard dataset.
// ---------------------------------------------------------------------------

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number; // expected value: value-if-launches x launch odds (ranking number)
  value_if_launch_usd: number;
  launch_odds: number;
  rank_range: { p10: number; median: number; p90: number };
  model: {
    size_curve_a: number;
    size_curve_b: number;
    category_offset_dex: number;
    category_token_rate: number;
  };
  risk_flags: string[];
  farm_summary: FarmSummary;
  farm_verdict: FarmVerdict;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  mcap_tvl: number | null;
  fitted_mcap_usd: number;
  miss_x: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  farm_assumptions: typeof FARM;
  protocols_size: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  evidence: Evidence;
  categories: { category: string; offset_dex: number; token_rate: number; peers: number }[];
  rows: BoardRow[];
  live: LiveRow[];
  set_aside: { name: string; slug: string; category: string | null; tvl_usd: number; reason: string }[];
  tier_counts: { FARM: number; MARGINAL: number; WAIT: number };
}

function chosenProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  return [...chosen.values()];
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const peers = snapshot.protocols.filter(isPositivePeer);
  const universe = oddsUniverse(snapshot);
  const valueFit = fitValue(peers);
  const oddsFit = fitOdds(universe, snapshot.as_of);
  const chosen = chosenProtocols(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const chosenSlugs = new Set(chosen.map((p) => p.slug));
  const setAside = snapshot.protocols.filter((p) => isPreToken(p) && !chosenSlugs.has(p.slug));

  const scored = chosen.map((p) => {
    const value = valueOf(valueFit, p);
    const odds = oddsOf(oddsFit, p, snapshot.as_of);
    return { p, value, odds, expected: Math.max(1, Math.round(value * odds)) };
  });
  scored.sort((x, y) => y.expected - x.expected || (x.p.slug < y.p.slug ? -1 : 1));

  // Bootstrap rank ranges: resample both training sets, refit both models, re-rank.
  const rand = rng(20261211);
  const bootRanks = new Map<string, number[]>(chosen.map((p) => [p.slug, []]));
  for (let rep = 0; rep < BOOTSTRAP_REPS; rep++) {
    const peerSample = peers.map(() => peers[Math.floor(rand() * peers.length)]!);
    const uniSample = universe.map(() => universe[Math.floor(rand() * universe.length)]!);
    const vf = fitValue(peerSample, 20);
    const of = fitOdds(uniSample, snapshot.as_of, 220, oddsFit.weights);
    const exp = chosen
      .map((p) => ({ slug: p.slug, e: valueOf(vf, p) * oddsOf(of, p, snapshot.as_of) }))
      .sort((x, y) => y.e - x.e || (x.slug < y.slug ? -1 : 1));
    exp.forEach((r, i) => bootRanks.get(r.slug)!.push(i + 1));
  }

  const board: BoardRow[] = scored.map((s, i) => {
    const age = ageDays(snapshot.as_of, s.p.listed_at);
    const verdict = farmVerdict(s.p, age, s.value, s.odds);
    const ranks = bootRanks.get(s.p.slug)!;
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      watchlist: watchlist.has(s.p.slug),
      age_days: age,
      implied_value_usd: s.expected,
      value_if_launch_usd: Math.round(s.value),
      launch_odds: round(s.odds, 4),
      rank_range: {
        p10: quantile(ranks, 0.1),
        median: quantile(ranks, 0.5),
        p90: quantile(ranks, 0.9),
      },
      model: {
        size_curve_a: round(valueFit.a, 4),
        size_curve_b: round(valueFit.b, 4),
        category_offset_dex: round(valueFit.offsets.get(s.p.category ?? 'Uncategorized') ?? 0, 4),
        category_token_rate: round(oddsFit.catRate.get(s.p.category ?? 'Uncategorized') ?? oddsFit.baseRate, 4),
      },
      risk_flags: riskFlags(s.p, age, s.odds, verdict),
      farm_summary: farmSummary(s.p, age),
      farm_verdict: verdict,
      farm_steps: farmSteps(s.p, age, verdict, s.odds),
    };
  });

  const evidence = computeEvidence(snapshot, board.length, setAside);
  const peerCountByCat = new Map<string, number>();
  for (const p of peers) {
    const c = p.category ?? 'Uncategorized';
    peerCountByCat.set(c, (peerCountByCat.get(c) ?? 0) + 1);
  }
  const categories = [...new Set(snapshot.protocols.map((p) => p.category ?? 'Uncategorized'))]
    .map((category) => ({
      category,
      offset_dex: round(valueFit.offsets.get(category) ?? 0, 3),
      token_rate: round(oddsFit.catRate.get(category) ?? oddsFit.baseRate, 3),
      peers: peerCountByCat.get(category) ?? 0,
    }))
    .sort((x, y) => y.peers - x.peers || (x.category < y.category ? -1 : 1));

  const live: LiveRow[] = [...peers]
    .sort((x, y) => (y.mcap_usd ?? 0) - (x.mcap_usd ?? 0) || (x.slug < y.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => {
      const fitted = valueOf(valueFit, p);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd,
        change_7d: p.change_7d,
        mcap_tvl: round(p.mcap_usd! / p.tvl_usd, 4),
        fitted_mcap_usd: Math.round(fitted),
        miss_x: round(Math.max(fitted / p.mcap_usd!, p.mcap_usd! / fitted), 2),
      };
    });

  const tierCounts = { FARM: 0, MARGINAL: 0, WAIT: 0 };
  for (const r of board) tierCounts[r.farm_verdict.tier]++;

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    farm_assumptions: FARM,
    protocols_size: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    evidence,
    categories,
    rows: board,
    live,
    set_aside: setAside
      .map((p) => ({
        name: p.name,
        slug: p.slug,
        category: p.category,
        tvl_usd: p.tvl_usd,
        reason: setAsideReason(p) ?? 'below the watchlist floor and not rankable',
      }))
      .sort((x, y) => y.tvl_usd - x.tvl_usd),
    tier_counts: tierCounts,
  };
  return { board, radar };
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows: the gate wants at least 100`;
  for (let i = 0; i < board.length; i++) if (board[i]!.rank !== i + 1) return `rank ${i + 1} is ${board[i]!.rank}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all rows share the same implied value: a board that ranks nothing by value is not a ranking';
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  const accounted = board.length +
    snapshot.protocols.filter(isPositivePeer).length +
    snapshot.protocols.filter((p) => !isPreToken(p) && !isPositivePeer(p)).length +
    snapshot.protocols.filter((p) => isPreToken(p) && !slugs.has(p.slug)).length;
  if (accounted !== snapshot.protocols.length) return `accounting lanes sum to ${accounted}, not ${snapshot.protocols.length}`;
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
