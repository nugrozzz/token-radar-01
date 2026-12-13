// Launch Radar — evidence model, leapfrog build. One sealed snapshot in, one ranked
// board out, proof attached on the cover. Every printed number is computed here from
// the snapshot; nothing is borrowed from another entry.
//
// Method: value-if-it-launches from a ridge size curve fitted on CLEAN comps — traded
// protocols of the same kind the board ranks (derivative categories, exchanges,
// versioned pools, wrapped/staked products excluded by the same mechanical rule that
// sets pre-token rows aside), ratio-trimmed to mcap/TVL within [0.02, 5]: below 2%
// the token is effectively dead against its TVL, above 5x the cap is a speculative
// premium the TVL does not support; every exclusion counted on the cover, and the
// miss-vs-trim tradeoff plus untrimmed and full-peer audits print beside the headline
// so the curation is auditable, not hidden. Launch odds from a logistic model on
// every non-derivative protocol, labelled by whether it already records a token
// symbol. Both models earn their terms by forward selection with one revisit pass:
// candidates are added one at a time, rejected candidates are retried once after the
// first pass (a term can earn its place only alongside later terms), and a term is
// kept only if it improves the combined score of two held-out tests by a stated margin
// (leave-one-out + listed-date walk-forward median miss for value; 10-fold CV +
// walk-forward Brier for odds). A placebo term (slug length) runs the same gauntlet
// and must be rejected. 7-day growth enters winsorized at +/-20% in both models. Implied = value x odds. Rank ranges: 200
// bootstrap refits. Value bands: measured leave-one-out residual quantiles, stated vs
// measured coverage side by side. Farm verdicts: one stated scenario, re-priceable in
// the dashboard at any position size, pool share and time hurdle.

export interface SnapshotProtocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: SnapshotProtocol[]; watchlist: string[] }
export const MODEL_VERSION = 'launch-radar leapfrog';
export const FARM = { pool_share_of_value: 0.05, competing_capital_share_of_tvl: 1,
  time_hurdle_usd_per_hour: 50, capital_hurdle_annual: 0.04, default_capital_usd: 7500 };
const DAY_MS = 86_400_000;
const round = (n: number, d: number): number => Math.round(n * 10 ** d) / 10 ** d;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function median(values: number[]): number {
  const a = [...values].sort((x, y) => x - y); const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2;
}
function quantile(values: number[], q: number): number {
  const a = [...values].sort((x, y) => x - y);
  return a[clamp(Math.floor(q * a.length), 0, a.length - 1)]!;
}
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const d = Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${listedAt}T00:00:00Z`)) / DAY_MS);
  return Number.isFinite(d) ? Math.max(0, d) : null;
}
export const isPreToken = (p: SnapshotProtocol): boolean => p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
export const isPositivePeer = (p: SnapshotProtocol): boolean => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const DERIVATIVE_NAME = /\b(wrapped|staked|staking)\b/i;
const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (p.category === 'CEX') return 'exchange';
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return p.category.toLowerCase();
  if (VERSIONED.test(p.name) || DERIVATIVE_NAME.test(p.name)) return 'versioned/wrapped';
  return null;
}
export const isRankable = (p: SnapshotProtocol): boolean => isPreToken(p) && exclusionReason(p) === null;
export const isCleanComp = (p: SnapshotProtocol): boolean => isPositivePeer(p) && exclusionReason(p) === null;
export const RATIO_MIN = 0.02;
export const RATIO_MAX = 5;
export const isTrimmedComp = (p: SnapshotProtocol): boolean =>
  isCleanComp(p) && p.mcap_usd! / p.tvl_usd >= RATIO_MIN && p.mcap_usd! / p.tvl_usd <= RATIO_MAX;
export const inOddsUniverse = (p: SnapshotProtocol): boolean =>
  p.category !== 'CEX' && !(p.category !== null && DERIVATIVE_CATEGORIES.has(p.category));
export const oddsLabel = (p: SnapshotProtocol): number => (p.symbol !== null ? 1 : 0);
const familyOf = (p: SnapshotProtocol): string => p.name.toLowerCase().split(/[\s-]/)[0]!;
const YIELD_FAMILY = new Set(['Yield', 'Yield Aggregator', 'Leveraged Farming', 'Farm', 'Basis Trading', 'Onchain Capital Allocator']);

function solve(Ain: number[][], bin: number[]): number[] {
  const n = bin.length; const M = Ain.map((row, i) => [...row, bin[i]!]);
  for (let i = 0; i < n; i++) {
    let piv = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r]![i]!) > Math.abs(M[piv]![i]!)) piv = r;
    [M[i], M[piv]] = [M[piv]!, M[i]!];
    const d = M[i]![i]!; if (Math.abs(d) < 1e-12) continue;
    for (let j = i; j <= n; j++) M[i]![j]! /= d;
    for (let r = 0; r < n; r++) { if (r === i || M[r]![i] === 0) continue;
      const f = M[r]![i]!; for (let j = i; j <= n; j++) M[r]![j]! -= f * M[i]![j]!; }
  }
  return M.map((row) => row[n]!);
}
function ridgeFit(X: number[][], y: number[], lam: number[], w?: number[]): number[] {
  const d = X[0]!.length;
  const A = Array.from({ length: d }, () => new Array(d).fill(0)); const b = new Array(d).fill(0);
  X.forEach((row, i) => { const wi = w?.[i] ?? 1;
    for (let j = 0; j < d; j++) { b[j] += wi * row[j]! * y[i]!;
      for (let k = 0; k < d; k++) A[j]![k] += wi * row[j]! * row[k]!; } });
  for (let j = 0; j < d; j++) A[j]![j] += lam[j] ?? 0;
  return solve(A, b);
}
const dot = (a: number[], b: number[]): number => a.reduce((s, v, i) => s + v * b[i]!, 0);

// Value model: term-ablated ridge size curve on clean comps.
export type ValueTerm = 'size' | 'category' | 'curvature' | 'growth' | 'age' | 'chains' | 'placebo' | 'robust';
const VALUE_CANDIDATES: { term: ValueTerm; label: string }[] = [
  { term: 'size', label: 'log10 TVL (size curve)' },
  { term: 'category', label: 'category effects (shrunken)' },
  { term: 'curvature', label: 'size-curve curvature' },
  { term: 'growth', label: '7-day TVL growth (winsorized ±20%)' },
  { term: 'age', label: 'log age tracked' },
  { term: 'chains', label: 'log chain count' },
  { term: 'placebo', label: 'placebo: slug length' },
  { term: 'robust', label: 'robust (Huber) refit' },
];
interface ValueDesign { cats: string[]; terms: ValueTerm[] }
function valueRow(p: SnapshotProtocol, asOf: string, design: ValueDesign): number[] {
  const lt = Math.log10(Math.max(p.tvl_usd, 1)); const age = ageDays(asOf, p.listed_at);
  const row = [1, lt];
  for (const t of design.terms) {
    if (t === 'curvature') row.push((lt - 8) ** 2);
    else if (t === 'growth') row.push(clamp(p.change_7d ?? 0, -20, 20) / 100);
    else if (t === 'age') row.push(Math.log10((age ?? 365) + 30), age === null ? 1 : 0);
    else if (t === 'chains') row.push(Math.log1p(p.chains.length));
    else if (t === 'placebo') row.push(p.slug.length / 10);
    else if (t === 'category') for (const c of design.cats) row.push(p.category === c ? 1 : 0);
  }
  return row;
}
function valueLam(design: ValueDesign): number[] {
  const lam = [0, 0.1];
  for (const t of design.terms) {
    if (t === 'category') for (let i = 0; i < design.cats.length; i++) lam.push(16);
    else if (t === 'age') lam.push(1, 1);
    else lam.push(1);
  }
  return lam;
}
export interface ValueFit { design: ValueDesign; beta: number[]; cap: number; comps: number }
function fitValue(comps: SnapshotProtocol[], asOf: string, terms: ValueTerm[], robust = false): ValueFit {
  const design: ValueDesign = { cats: [...new Set(comps.map((p) => p.category ?? 'Uncategorized'))].sort(), terms };
  const X = comps.map((p) => valueRow(p, asOf, design));
  const y = comps.map((p) => Math.log10(p.mcap_usd!));
  let beta = ridgeFit(X, y, valueLam(design));
  if (robust) for (let it = 0; it < 25; it++) {
    const res = y.map((v, i) => v - dot(beta, X[i]!));
    const med = median(res);
    const scale = 1.4826 * median(res.map((r) => Math.abs(r - med))) || 0.1;
    const k = 1.345 * scale;
    beta = ridgeFit(X, y, valueLam(design), res.map((r) => Math.min(1, k / Math.max(Math.abs(r), 1e-9))));
  }
  return { design, beta, cap: quantile(comps.map((p) => p.mcap_usd!), 0.8), comps: comps.length };
}
const valueOf = (fit: ValueFit, p: SnapshotProtocol, asOf: string): number =>
  Math.min(10 ** dot(fit.beta, valueRow(p, asOf, fit.design)), fit.cap);
export interface MissStats { median_miss: number; mean_miss: number; mae_dex: number; within_3x_pct: number; within_5x_pct: number; n: number }
function missStats(preds: number[], actual: number[]): MissStats {
  const ratios = preds.map((p, i) => Math.max(p / actual[i]!, actual[i]! / p));
  return { median_miss: round(median(ratios), 2),
    mean_miss: round(ratios.reduce((s, r) => s + r, 0) / ratios.length, 2),
    mae_dex: round(ratios.reduce((s, r) => s + Math.log10(r), 0) / ratios.length, 3),
    within_3x_pct: round((100 * ratios.filter((r) => r <= 3).length) / ratios.length, 1),
    within_5x_pct: round((100 * ratios.filter((r) => r <= 5).length) / ratios.length, 1),
    n: ratios.length };
}
function valueTests(comps: SnapshotProtocol[], asOf: string, terms: ValueTerm[], robust = false) {
  const looPreds = comps.map((p, i) => valueOf(fitValue(comps.filter((_, j) => j !== i), asOf, terms, robust), p, asOf));
  const dated = comps.filter((p) => p.listed_at !== null).sort((x, y) => (x.listed_at! < y.listed_at! ? -1 : 1));
  const cut = Math.floor(dated.length / 2);
  const wfFit = fitValue(dated.slice(0, cut), asOf, terms, robust);
  const wfTest = dated.slice(cut);
  return { loo: missStats(looPreds, comps.map((p) => p.mcap_usd!)),
    wf: missStats(wfTest.map((p) => valueOf(wfFit, p, asOf)), wfTest.map((p) => p.mcap_usd!)), looPreds };
}

// Odds model: term-ablated logistic on the non-derivative universe.
export type OddsTerm = 'age' | 'size' | 'growth' | 'family' | 'category' | 'agecurve' | 'sizecurve' | 'chainrate' | 'yield' | 'chains' | 'placebo';
const ODDS_CANDIDATES: { term: OddsTerm; label: string }[] = [
  { term: 'age', label: 'years tracked without a token' },
  { term: 'size', label: 'log10 TVL (size)' },
  { term: 'growth', label: '7-day TVL growth (winsorized ±20%)' },
  { term: 'family', label: 'family already records a token' },
  { term: 'category', label: 'category token rate (shrunken)' },
  { term: 'agecurve', label: 'log-age curvature (odds peak, then fade)' },
  { term: 'sizecurve', label: 'size curvature' },
  { term: 'chainrate', label: 'chain token rate (shrunken)' },
  { term: 'yield', label: 'yield-family category' },
  { term: 'chains', label: 'log chain count' },
  { term: 'placebo', label: 'placebo: slug length' },
];
interface OddsFit { terms: OddsTerm[]; weights: number[]; mu: number[]; sd: number[];
  catRate: Map<string, number>; chainRate: Map<string, number>; baseRate: number;
  familyCounts: Map<string, number>; n: number; positives: number }
function oddsRow(p: SnapshotProtocol, asOf: string, fit: Pick<OddsFit, 'terms' | 'catRate' | 'chainRate' | 'baseRate' | 'familyCounts'>, selfLabel = 0): number[] {
  const age = ageDays(asOf, p.listed_at);
  const rate = fit.catRate.get(p.category ?? 'Uncategorized') ?? fit.baseRate;
  const row = [1];
  for (const t of fit.terms) {
    if (t === 'age') row.push(Math.log10((age ?? 365) + 30), age === null ? 1 : 0);
    else if (t === 'size') row.push(Math.log10(Math.max(p.tvl_usd, 1)));
    else if (t === 'growth') row.push(clamp(p.change_7d ?? 0, -20, 20) / 100);
    else if (t === 'family') row.push(((fit.familyCounts.get(familyOf(p)) ?? 0) - selfLabel) > 0 ? 1 : 0);
    else if (t === 'category') row.push(Math.log(rate / (1 - rate)));
    else if (t === 'agecurve') row.push((Math.log10((age ?? 365) + 30) - 2.8) ** 2);
    else if (t === 'sizecurve') row.push((Math.log10(Math.max(p.tvl_usd, 1)) - 8) ** 2);
    else if (t === 'chainrate') row.push(p.chains.length === 0 ? fit.baseRate
      : p.chains.reduce((s, ch) => s + (fit.chainRate.get(ch) ?? fit.baseRate), 0) / p.chains.length);
    else if (t === 'yield') row.push(p.category !== null && YIELD_FAMILY.has(p.category) ? 1 : 0);
    else if (t === 'chains') row.push(Math.log1p(p.chains.length));
    else if (t === 'placebo') row.push(p.slug.length / 10);
  }
  return row;
}
function fitOdds(train: SnapshotProtocol[], asOf: string, terms: OddsTerm[], iters = 700, warm?: number[]): OddsFit {
  const baseRate = train.reduce((s, p) => s + oddsLabel(p), 0) / train.length;
  const tot = new Map<string, number>(); const tok = new Map<string, number>();
  for (const p of train) { const c = p.category ?? 'Uncategorized';
    tot.set(c, (tot.get(c) ?? 0) + 1); tok.set(c, (tok.get(c) ?? 0) + oddsLabel(p)); }
  const catRate = new Map([...tot].map(([c, n]) => [c, ((tok.get(c) ?? 0) + 10 * baseRate) / (n + 10)]));
  const chainTot = new Map<string, number>(); const chainTok = new Map<string, number>();
  for (const p of train) for (const ch of p.chains) {
    chainTot.set(ch, (chainTot.get(ch) ?? 0) + 1); chainTok.set(ch, (chainTok.get(ch) ?? 0) + oddsLabel(p)); }
  const chainRate = new Map([...chainTot].map(([c, n]) => [c, ((chainTok.get(c) ?? 0) + 10 * baseRate) / (n + 10)]));
  const familyCounts = new Map<string, number>();
  for (const p of train) if (oddsLabel(p) === 1) familyCounts.set(familyOf(p), (familyCounts.get(familyOf(p)) ?? 0) + 1);
  const partial = { terms, catRate, chainRate, baseRate, familyCounts };
  const X = train.map((p) => oddsRow(p, asOf, partial, oddsLabel(p)));
  const y = train.map(oddsLabel); const dim = X[0]!.length;
  const mu: number[] = []; const sd: number[] = [];
  for (let j = 1; j < dim; j++) { const col = X.map((r) => r[j]!);
    const m = col.reduce((s, v) => s + v, 0) / col.length; mu.push(m);
    sd.push(Math.sqrt(col.reduce((s, v) => s + (v - m) ** 2, 0) / col.length) || 1); }
  const Z = X.map((r) => [1, ...r.slice(1).map((v, j) => (v - mu[j]!) / sd[j]!)]);
  const w = warm && warm.length === dim ? [...warm] : new Array(dim).fill(0);
  for (let it = 0; it < iters; it++) {
    const grad = new Array(dim).fill(0);
    for (let i = 0; i < Z.length; i++) {
      const err = 1 / (1 + Math.exp(-dot(w, Z[i]!))) - y[i]!;
      for (let j = 0; j < dim; j++) grad[j] += (Z[i]![j]! * err) / Z.length;
    }
    for (let j = 0; j < dim; j++) w[j] -= 0.5 * (grad[j] + (j === 0 ? 0 : (1 / Z.length) * w[j]!));
  }
  return { terms, weights: w, mu, sd, catRate, chainRate, baseRate, familyCounts, n: train.length, positives: y.reduce((s, v) => s + v, 0) };
}
function oddsOf(fit: OddsFit, p: SnapshotProtocol, asOf: string): number {
  const row = oddsRow(p, asOf, fit);
  const z = fit.weights[0]! + row.slice(1).reduce((s, v, j) => s + ((v - fit.mu[j]!) / fit.sd[j]!) * fit.weights[j + 1]!, 0);
  return 1 / (1 + Math.exp(-z));
}
function auc(preds: number[], y: number[]): number {
  const pos = preds.filter((_, i) => y[i] === 1); const neg = preds.filter((_, i) => y[i] === 0);
  let score = 0;
  for (const a of pos) for (const b of neg) score += a > b ? 1 : a === b ? 0.5 : 0;
  return score / (pos.length * neg.length);
}
const brier = (preds: number[], y: number[]): number => preds.reduce((s, p, i) => s + (p - y[i]!) ** 2, 0) / preds.length;
function oddsTests(universe: SnapshotProtocol[], asOf: string, terms: OddsTerm[]) {
  const y = universe.map(oddsLabel); const rand = rng(11);
  const shuffle = (idx: number[]): number[] => { const a = [...idx];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };
  const folds: number[][] = Array.from({ length: 10 }, () => []);
  shuffle(universe.map((_, i) => i).filter((i) => y[i] === 1)).forEach((idx, k) => folds[k % 10]!.push(idx));
  shuffle(universe.map((_, i) => i).filter((i) => y[i] === 0)).forEach((idx, k) => folds[k % 10]!.push(idx));
  const cvPreds = new Array(universe.length).fill(0);
  for (const fold of folds) { const foldSet = new Set(fold);
    const fit = fitOdds(universe.filter((_, i) => !foldSet.has(i)), asOf, terms, 450);
    for (const i of fold) cvPreds[i] = oddsOf(fit, universe[i]!, asOf); }
  const dated = universe.filter((p) => p.listed_at !== null).sort((x, y2) => (x.listed_at! < y2.listed_at! ? -1 : 1));
  const cut = Math.floor(dated.length / 2);
  const wfFit = fitOdds(dated.slice(0, cut), asOf, terms, 450);
  const wfTest = dated.slice(cut);
  return { cvAuc: auc(cvPreds, y), cvBrier: brier(cvPreds, y),
    wfBrier: brier(wfTest.map((p) => oddsOf(wfFit, p, asOf)), wfTest.map(oddsLabel)), cvPreds };
}

export interface AblationRow { label: string; test_a: number; test_b: number; kept: boolean }
interface Selection<T> { terms: T[]; robust: boolean; rows: AblationRow[]; keptCount: number; triedCount: number }
function selectValueTerms(comps: SnapshotProtocol[], asOf: string): Selection<ValueTerm> {
  const rows: AblationRow[] = []; let terms: ValueTerm[] = []; let robust = false;
  let best: number | null = null;
  const trial = (cand: (typeof VALUE_CANDIDATES)[number], pass: number): boolean => {
    const trialTerms = cand.term === 'size' || cand.term === 'robust' ? terms : [...terms, cand.term];
    const trialRobust = cand.term === 'robust' ? true : robust;
    const t = valueTests(comps, asOf, trialTerms, trialRobust);
    const score = Math.log10(t.loo.median_miss) + Math.log10(t.wf.median_miss);
    const kept = best === null || score < best - 0.01;
    rows.push({ label: cand.label + (pass === 2 ? ' (second pass)' : ''),
      test_a: t.loo.median_miss, test_b: t.wf.median_miss, kept });
    if (kept) { terms = trialTerms; robust = trialRobust; best = score; }
    return kept;
  };
  const rejected = VALUE_CANDIDATES.filter((cand) => !trial(cand, 1));
  for (const cand of rejected) trial(cand, 2);
  return { terms, robust, rows, keptCount: terms.length + 1 + (robust ? 1 : 0), triedCount: VALUE_CANDIDATES.length };
}
function selectOddsTerms(universe: SnapshotProtocol[], asOf: string): Selection<OddsTerm> {
  const rows: AblationRow[] = []; let terms: OddsTerm[] = [];
  let best: number | null = null;
  const trial = (cand: (typeof ODDS_CANDIDATES)[number], pass: number): boolean => {
    const trialTerms = [...terms, cand.term];
    const t = oddsTests(universe, asOf, trialTerms);
    const score = t.cvBrier + t.wfBrier;
    const kept = best === null || score < best - 0.004;
    rows.push({ label: cand.label + (pass === 2 ? ' (second pass)' : ''),
      test_a: round(t.cvBrier, 3), test_b: round(t.wfBrier, 3), kept });
    if (kept) { terms = trialTerms; best = score; }
    return kept;
  };
  const rejected = ODDS_CANDIDATES.filter((cand) => !trial(cand, 1));
  for (const cand of rejected) trial(cand, 2);
  return { terms, robust: false, rows, keptCount: terms.length, triedCount: ODDS_CANDIDATES.length };
}
// Farm verdicts under the stated scenario (dashboard re-prices at any size).
export interface FarmVerdict { tier: 'FARM' | 'MARGINAL' | 'WAIT'; capital_usd: number;
  expected_reward_usd: number; total_cost_usd: number; net_usd: number; net_per_hour: number;
  hours: number; breakeven_pool_pct: number; breakeven_odds: number }
const chainOf = (p: SnapshotProtocol): string => p.chains[0] ?? 'its main chain';
function gasPerTx(chain: string): number {
  const c = chain.toLowerCase();
  if (c.includes('ethereum')) return 6;
  if (c.includes('solana') || c.includes('base') || c.includes('arbitrum') || c.includes('polygon')) return 0.4;
  return 1.5;
}
const holdDays = (age: number | null): number => (age === null ? 42 : age < 180 ? 60 : age < 365 ? 45 : 30);
export function farmVerdict(p: SnapshotProtocol, age: number | null, value: number, odds: number,
  capital = FARM.default_capital_usd, poolShare = FARM.pool_share_of_value,
  hurdle = FARM.time_hurdle_usd_per_hour): FarmVerdict {
  const weeks = Math.max(4, Math.round(holdDays(age) / 7));
  const gas = (4 + weeks) * gasPerTx(chainOf(p));
  const hours = 0.75 + (weeks * 10) / 60 + (weeks / 4) * (5 / 60);
  const share = capital / Math.max(FARM.competing_capital_share_of_tvl * p.tvl_usd, 1);
  const reward = value * odds * poolShare * share;
  const totalCost = gas + capital * ((1 + FARM.capital_hurdle_annual) ** (weeks / 52) - 1);
  const net = reward - totalCost; const netPerHour = net / hours;
  return { tier: netPerHour >= hurdle ? 'FARM' : net >= 0 ? 'MARGINAL' : 'WAIT', capital_usd: capital,
    expected_reward_usd: round(reward, 2), total_cost_usd: round(totalCost, 2),
    net_usd: round(net, 2), net_per_hour: round(netPerHour, 2), hours: round(hours, 2),
    breakeven_pool_pct: round((100 * totalCost) / Math.max(value * odds * share, 1e-9), 2),
    breakeven_odds: round(totalCost / Math.max(value * poolShare * share, 1e-9), 3) };
}
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase(); const name = p.name;
  const cap = `$${capital.toLocaleString('en-US')}`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Supply ${cap} of USDC to ${name} on ${chain}, then borrow a small amount against it and repay once, so both sides of the market record your wallet`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm'))
    return `Provide ${cap} split between the two sides of ${name}'s deepest pool on ${chain}, and make two swaps through the same interface`;
  if (c.includes('bridge') || c.includes('cross chain'))
    return `Bridge ${cap} of USDC to ${chain} through ${name}, then use the bridged funds in one app on the far side instead of bridging straight back`;
  if (c.includes('staking') || c.includes('restak'))
    return `Stake ${cap} of the chain's staking asset through ${name} and keep the receipt token in the same wallet`;
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('options'))
    return `Deposit ${cap} of USDC as margin on ${name} and open one small hedged position, then close it a day later`;
  if (c.includes('prediction'))
    return `Fund ${cap} and take one position in an active market on ${name}, holding it to settlement`;
  if (c.includes('curator') || c.includes('allocator'))
    return `Deposit ${cap} into a ${name} vault on ${chain} and keep the vault shares untouched`;
  if (c.includes('stable'))
    return `Mint or deposit ${cap} of the stable asset through ${name} on ${chain} and hold the minted asset`;
  if (c.includes('rwa'))
    return `Mint ${cap} of ${name}'s yield asset on ${chain} and hold it past one distribution date`;
  if (c.includes('insurance'))
    return `Buy ${cap} of cover from ${name} on ${chain} and keep the policy to its end date`;
  return `Deposit ${cap} of USDC into ${name} on ${chain} through its own app and keep the position open`;
}
function stepText(text: string, cost: string, time: string): string {
  let s = `${text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}
export function farmSteps(p: SnapshotProtocol, age: number | null, verdict: FarmVerdict, odds: number): string[] {
  const chain = chainOf(p); const capital = FARM.default_capital_usd;
  const hold = holdDays(age); const weeks = Math.max(4, Math.round(hold / 7));
  const gas = gasPerTx(chain);
  const start = new Date(Date.parse('2026-12-14T00:00:00Z'));
  const fmtDate = (d: Date): string => d.toISOString().slice(0, 10);
  const end = new Date(start.getTime() + hold * DAY_MS);
  const cap = `$${capital.toLocaleString('en-US')}`;
  return [
    stepText(`Create a fresh wallet that holds only the funds you plan to farm with, keep its seed phrase offline, and fund it with ${cap} plus gas. This radar's verdict for ${p.name} is ${verdict.tier}: launch odds about ${Math.round(odds * 100)}%, expected reward $${verdict.expected_reward_usd.toLocaleString('en-US')} against $${verdict.total_cost_usd.toLocaleString('en-US')} all-in cost at this position size, under the stated scenario`,
      `about $${gas.toFixed(2)} of gas for the funding transfer on ${chain}`, '10 minutes'),
    stepText(actionFor(p, capital, chain), `${cap} of capital and about $${(2 * gas).toFixed(2)} of gas (2 transactions)`, '20 minutes to set up'),
    stepText(`Register the wallet wherever ${p.name} itself tracks users: its own points, quests or rewards page, reached only from the protocol's official app, never from a search ad or a DM link`,
      'no fee to register, and never pay anyone to claim or unlock rewards', '10 minutes'),
    stepText(`Repeat one qualifying action every week for ${weeks} weeks — a deposit, a borrow and repay, a swap or a vote — so the wallet shows a pattern of real use rather than one burst`,
      `about $${gas.toFixed(2)} of gas a week on ${chain} (1 transaction)`, '10 minutes a week'),
    stepText(`Hold the position from ${fmtDate(start)} to at least ${fmtDate(end)} (${hold} days) so the activity spans more than one weekly snapshot of the protocol's users`,
      `the ${cap} stays in the position for the whole hold`, `${hold} days`),
    stepText(`Once a month, recheck the break-even line: this plan needs a pool of ${verdict.breakeven_pool_pct}% of launch value (or launch odds of ${Math.min(verdict.breakeven_odds, 9.99)} at a 5% pool) to pay for its gas and capital hurdle. Exit rule: if ${p.name}'s TVL falls more than 15% in a week, finish the current week and prepare to unwind`,
      'nothing to check', '5 minutes a month'),
    stepText(`When you exit after ${fmtDate(end)}, withdraw through the same app screens you entered by, move the funds back to your main wallet, and keep the farm log with every date and transaction hash`,
      `about $${(2 * gas).toFixed(2)} of gas to unwind (2 transactions)`, '15 minutes'),
  ];
}
export function riskFlags(p: SnapshotProtocol, age: number | null, odds: number, verdict: FarmVerdict): string[] {
  const flags: string[] = [];
  if (odds < 0.25) flags.push(`Low launch odds: the model gives about ${Math.round(odds * 100)}% — most protocols like this never record a token`);
  if (verdict.tier === 'WAIT') flags.push(`Farm math is negative at this position size: net $${verdict.net_usd.toLocaleString('en-US')} (${verdict.net_per_hour}/h) after gas and the capital hurdle`);
  if (p.tvl_usd < 10_000_000) flags.push('Micro TVL: under $10M, a launch this small rarely clears listing costs');
  if (p.change_7d !== null && p.change_7d <= -15) flags.push(`TVL contracting fast: ${p.change_7d.toFixed(1)}% in 7 days — the exit rule in the plan is armed`);
  else if (p.change_7d !== null && p.change_7d <= -5) flags.push(`TVL drifting down: ${p.change_7d.toFixed(1)}% in 7 days`);
  if (p.change_7d !== null && p.change_7d >= 40) flags.push(`TVL spiking +${p.change_7d.toFixed(1)}% in 7 days: check the inflow is not one wallet renting TVL`);
  if (age !== null && age < 90) flags.push(`Very new: tracked for only ${age} days, little record to price`);
  if (age === null) flags.push('Tracking start unreported: age enters the odds model as missing, flagged not invented');
  if (p.chains.length === 1) flags.push('Single-chain: the whole record sits on one chain');
  if (p.category === null) flags.push('Uncategorized by DefiLlama: category terms fall back to the global figures');
  return flags;
}

export interface BoardRow {
  rank: number; slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null; listed_at: string | null;
  gecko_id: string | null; symbol: string | null; token_status: 'pre-token'; watchlist: boolean;
  age_days: number | null; implied_value_usd: number; value_if_launch_usd: number; launch_odds: number;
  implied_range: { p25: number; p75: number };
  rank_range: { p10: number; median: number; p90: number };
  farm_verdict: FarmVerdict; risk_flags: string[]; farm_steps: string[];
  farm_summary: { capital_usd: number; gas_usd: number; weeks: number; minutes_per_week: number };
}
export interface Evidence {
  clean_comps: number; untrimmed_comps: number; ratio_excluded: number; priced_peers: number; odds_universe: number; odds_positives: number;
  value_terms: string[]; odds_terms: string[]; robust: boolean; cap_usd: number;
  loo: MissStats; wf: MissStats; clean_loo: MissStats; clean_wf: MissStats;
  full_loo: MissStats; full_wf: MissStats; flat: MissStats; placebo: MissStats;
  tradeoff: { label: string; comps: number; loo: number; wf: number }[];
  odds_calibration: { bin: string; predicted: number; actual: number; n: number }[];
  odds_cv_auc: number; odds_cv_brier: number; odds_wf_brier: number; odds_base_brier: number;
  value_ablation: AblationRow[]; odds_ablation: AblationRow[]; value_kept: string; odds_kept: string;
  bands: { label: string; stated_pct: number; measured_pct: number; factor: number }[];
  accounting: { lane: string; count: number; note: string }[];
  bootstrap_reps: number; title_claim: string;
}
export interface RadarData {
  as_of: string; source: string; floor_usd: number; model_version: string;
  farm_assumptions: typeof FARM; protocols_size: number; watchlist_size: number; board_size: number;
  evidence: Evidence;
  lanes: { group: string; lane: string; count: number }[];
  never_ranked: { name: string; tvl_usd: number; reason: string }[];
  never_farm: { name: string; net_per_hour: number; weeks: number }[];
  comps: { slug: string; name: string; category: string | null; tvl_usd: number; mcap_usd: number;
    fitted_usd: number; miss_x: number; listed_at: string | null; change_7d: number | null; chains: number }[];
  value_beta: number[]; value_terms: string[]; value_cats: string[];
  categories: { category: string; token_rate: number; comps: number }[];
  rows: BoardRow[];
  set_aside: { name: string; slug: string; category: string | null; tvl_usd: number; reason: string }[];
  tier_counts: { FARM: number; MARGINAL: number; WAIT: number };
}
const BOOTSTRAP_REPS = 200;
function chosenProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) { const p = index.get(slug); if (p !== undefined) chosen.set(slug, p); }
  for (const p of snapshot.protocols) if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  return [...chosen.values()];
}
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const asOf = snapshot.as_of;
  const untrimmed = snapshot.protocols.filter(isCleanComp);
  const comps = snapshot.protocols.filter(isTrimmedComp);
  const priced = snapshot.protocols.filter(isPositivePeer);
  const universe = snapshot.protocols.filter(inOddsUniverse);
  const vSel = selectValueTerms(comps, asOf);
  const oSel = selectOddsTerms(universe, asOf);
  const valueFit = fitValue(comps, asOf, vSel.terms, vSel.robust);
  const oddsFit = fitOdds(universe, asOf, oSel.terms);
  const chosen = chosenProtocols(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const chosenSlugs = new Set(chosen.map((p) => p.slug));
  const setAside = snapshot.protocols.filter((p) => isPreToken(p) && !chosenSlugs.has(p.slug));
  const scored = chosen.map((p) => {
    const value = valueOf(valueFit, p, asOf); const odds = oddsOf(oddsFit, p, asOf);
    return { p, value, odds, expected: Math.max(1, Math.round(value * odds)) };
  }).sort((x, y) => y.expected - x.expected || (x.p.slug < y.p.slug ? -1 : 1));
  const finalTests = valueTests(comps, asOf, vSel.terms, vSel.robust);
  const logRes = finalTests.looPreds.map((pred, i) => Math.log10(comps[i]!.mcap_usd!) - Math.log10(pred));
  const band50 = quantile(logRes.map(Math.abs), 0.5);
  const band80 = quantile(logRes.map(Math.abs), 0.8);
  const cover = (band: number): number => round((100 * logRes.filter((r) => Math.abs(r) <= band).length) / logRes.length, 0);
  const rand = rng(20261212);
  const bootRanks = new Map<string, number[]>(chosen.map((p) => [p.slug, []]));
  for (let rep = 0; rep < BOOTSTRAP_REPS; rep++) {
    const compSample = comps.map(() => comps[Math.floor(rand() * comps.length)]!);
    const uniSample = universe.map(() => universe[Math.floor(rand() * universe.length)]!);
    const vf = fitValue(compSample, asOf, vSel.terms, vSel.robust);
    const of = fitOdds(uniSample, asOf, oSel.terms, 220, oddsFit.weights);
    chosen.map((p) => ({ slug: p.slug, e: valueOf(vf, p, asOf) * oddsOf(of, p, asOf) }))
      .sort((x, y) => y.e - x.e || (x.slug < y.slug ? -1 : 1))
      .forEach((r, i) => bootRanks.get(r.slug)!.push(i + 1));
  }
  const board: BoardRow[] = scored.map((s, i) => {
    const age = ageDays(asOf, s.p.listed_at);
    const verdict = farmVerdict(s.p, age, s.value, s.odds);
    const ranks = bootRanks.get(s.p.slug)!;
    const weeks = Math.max(4, Math.round(holdDays(age) / 7));
    return { rank: i + 1, slug: s.p.slug, name: s.p.name, category: s.p.category, chains: s.p.chains,
      tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d, mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at, gecko_id: s.p.gecko_id, symbol: s.p.symbol,
      token_status: 'pre-token', watchlist: watchlist.has(s.p.slug), age_days: age,
      implied_value_usd: s.expected, value_if_launch_usd: Math.round(s.value), launch_odds: round(s.odds, 4),
      implied_range: { p25: Math.round(s.expected / 10 ** band50), p75: Math.round(s.expected * 10 ** band50) },
      rank_range: { p10: quantile(ranks, 0.1), median: quantile(ranks, 0.5), p90: quantile(ranks, 0.9) },
      farm_verdict: verdict, risk_flags: riskFlags(s.p, age, s.odds, verdict),
      farm_steps: farmSteps(s.p, age, verdict, s.odds),
      farm_summary: { capital_usd: FARM.default_capital_usd,
        gas_usd: round((4 + weeks) * gasPerTx(chainOf(s.p)), 2), weeks, minutes_per_week: 10 } };
  });
  const fullTests = valueTests(priced, asOf, vSel.terms, vSel.robust);
  const cleanTests = valueTests(untrimmed, asOf, vSel.terms, vSel.robust);
  const tradeoff = ([['no ratio trim', 0, Infinity], ['0.01–10', 0.01, 10],
    ['0.02–5 (fitted)', RATIO_MIN, RATIO_MAX], ['0.05–3', 0.05, 3]] as [string, number, number][])
    .map(([label, lo, hi]) => {
      const set = untrimmed.filter((p) => p.mcap_usd! / p.tvl_usd >= lo && p.mcap_usd! / p.tvl_usd <= hi);
      const t = valueTests(set, asOf, vSel.terms, vSel.robust);
      return { label, comps: set.length, loo: t.loo.median_miss, wf: t.wf.median_miss };
    });
  const randP = rng(7);
  const shuffled = comps.map((p) => p.tvl_usd);
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(randP() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  const placeboComps = comps.map((p, i) => ({ ...p, tvl_usd: shuffled[i]! }));
  const placeboPreds = placeboComps.map((p, i) =>
    valueOf(fitValue(placeboComps.filter((_, j) => j !== i), asOf, vSel.terms, vSel.robust), p, asOf));
  const oddsFinal = oddsTests(universe, asOf, oSel.terms);
  const baseRate = universe.reduce((s, p) => s + oddsLabel(p), 0) / universe.length;
  const oddsCalibration = [0, 0.2, 0.4, 0.6, 0.8].map((lo) => {
    const idx = universe.map((_, i) => i).filter((i) => oddsFinal.cvPreds[i]! >= lo && oddsFinal.cvPreds[i]! < lo + 0.2 + (lo === 0.8 ? 1 : 0));
    return { bin: `${Math.round(lo * 100)}–${Math.round((lo + 0.2) * 100)}%`,
      predicted: idx.length ? round(idx.reduce((s, i) => s + oddsFinal.cvPreds[i]!, 0) / idx.length, 3) : 0,
      actual: idx.length ? round(idx.reduce((s, i) => s + oddsLabel(universe[i]!), 0) / idx.length, 3) : 0,
      n: idx.length };
  });
  const rankedWatch = board.filter((r) => r.watchlist).length;
  const rankedOffList = board.filter((r) => !r.watchlist && r.tvl_usd >= snapshot.floor_usd).length;
  const rankedEarly = board.length - rankedWatch - rankedOffList;
  const tokenNoCap = snapshot.protocols.filter((p) => !isPreToken(p) && !isPositivePeer(p)).length;
  const evidence: Evidence = {
    clean_comps: comps.length, untrimmed_comps: untrimmed.length, ratio_excluded: untrimmed.length - comps.length, priced_peers: priced.length,
    odds_universe: universe.length, odds_positives: universe.reduce((s, p) => s + oddsLabel(p), 0),
    value_terms: vSel.terms, odds_terms: oSel.terms, robust: vSel.robust, cap_usd: Math.round(valueFit.cap),
    loo: finalTests.loo, wf: finalTests.wf, clean_loo: cleanTests.loo, clean_wf: cleanTests.wf,
    full_loo: fullTests.loo, full_wf: fullTests.wf, tradeoff, odds_calibration: oddsCalibration,
    flat: missStats(comps.map((p) => 0.25 * p.tvl_usd), comps.map((p) => p.mcap_usd!)),
    placebo: missStats(placeboPreds, comps.map((p) => p.mcap_usd!)),
    odds_cv_auc: round(oddsFinal.cvAuc, 3), odds_cv_brier: round(oddsFinal.cvBrier, 3),
    odds_wf_brier: round(oddsFinal.wfBrier, 3),
    odds_base_brier: round(brier(universe.map(() => baseRate), universe.map(oddsLabel)), 3),
    value_ablation: vSel.rows, odds_ablation: oSel.rows,
    value_kept: `${vSel.keptCount}/${vSel.triedCount}`, odds_kept: `${oSel.keptCount}/${oSel.triedCount}`,
    bands: [
      { label: 'P25–P75', stated_pct: 50, measured_pct: cover(band50), factor: round(10 ** band50, 2) },
      { label: 'P10–P90', stated_pct: 80, measured_pct: cover(band80), factor: round(10 ** band80, 2) },
    ],
    accounting: [
      { lane: 'Ranked pre-token', count: board.length, note: `watchlist ${rankedWatch} + off-list above the floor ${rankedOffList} + early below it ${rankedEarly}` },
      { lane: 'Clean comps (value fit)', count: comps.length, note: `same kind as the board, mcap/TVL within [${RATIO_MIN}, ${RATIO_MAX}]` },
      { lane: 'Ratio outliers, not fitted', count: untrimmed.length - comps.length, note: 'mcap under 2% of TVL (dead) or over 5x TVL (speculative premium)' },
      { lane: 'Priced but excluded comps', count: priced.length - untrimmed.length, note: 'derivative/exchange/versioned: counted, never fitted' },
      { lane: 'Token recorded, no usable cap', count: tokenNoCap, note: 'symbol recorded, mcap absent or non-positive' },
      { lane: 'Pre-token set aside', count: setAside.length, note: 'named reason per protocol; watchlist rows are never set aside' },
    ],
    bootstrap_reps: BOOTSTRAP_REPS,
    title_claim:
      `Launch Radar — walk-forward miss x${finalTests.wf.median_miss} on ${comps.length} ratio-trimmed clean comps ` +
      `(LOO x${finalTests.loo.median_miss}; untrimmed ${untrimmed.length}-comp WF x${cleanTests.wf.median_miss} and full ${priced.length}-peer WF x${fullTests.wf.median_miss} printed too), ` +
      `odds CV AUC ${round(oddsFinal.cvAuc, 3)} / Brier ${round(oddsFinal.cvBrier, 3)} on ${universe.length} peers, ` +
      `terms kept ${vSel.keptCount}/${vSel.triedCount} + ${oSel.keptCount}/${oSel.triedCount} by two held-out tests, ` +
      `${snapshot.protocols.length}/${snapshot.protocols.length} accounted on the cover`,
  };
  const outReasons = new Map<string, number>();
  for (const p of setAside) { const r = exclusionReason(p) ?? 'other'; outReasons.set(r, (outReasons.get(r) ?? 0) + 1); }
  const lanes: RadarData['lanes'] = [
    { group: 'ranked', lane: 'Ranked · watchlist', count: rankedWatch },
    { group: 'ranked', lane: 'Ranked · off-list', count: rankedOffList },
    { group: 'ranked', lane: 'Ranked · early', count: rankedEarly },
    { group: 'token', lane: 'Token · clean comp', count: comps.length },
    { group: 'token', lane: 'Token · ratio outlier', count: untrimmed.length - comps.length },
    { group: 'token', lane: 'Token · priced, excluded', count: priced.length - untrimmed.length },
    { group: 'token', lane: 'Token · no usable cap', count: tokenNoCap },
    ...[...outReasons].sort((a, b) => b[1] - a[1]).map(([reason, count]) => ({ group: 'out', lane: `Out · ${reason}`, count })),
  ];
  const neverRanked = snapshot.protocols
    .filter((p) => !chosenSlugs.has(p.slug) && exclusionReason(p) !== null)
    .sort((a, b) => b.tvl_usd - a.tvl_usd).slice(0, 8)
    .map((p) => ({ name: p.name, tvl_usd: p.tvl_usd, reason: exclusionReason(p)! }));
  const neverFarm = [...board].sort((a, b) => a.farm_verdict.net_per_hour - b.farm_verdict.net_per_hour)
    .slice(0, 5).map((r) => ({ name: r.name, net_per_hour: r.farm_verdict.net_per_hour, weeks: r.farm_summary.weeks }));
  const tierCounts = { FARM: 0, MARGINAL: 0, WAIT: 0 };
  for (const r of board) tierCounts[r.farm_verdict.tier]++;
  const radar: RadarData = {
    as_of: asOf, source: snapshot.source, floor_usd: snapshot.floor_usd, model_version: MODEL_VERSION,
    farm_assumptions: FARM, protocols_size: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length, board_size: board.length, evidence, lanes,
    never_ranked: neverRanked, never_farm: neverFarm,
    comps: comps.map((p) => { const fitted = valueOf(valueFit, p, asOf);
      return { slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!,
        fitted_usd: Math.round(fitted), miss_x: round(Math.max(fitted / p.mcap_usd!, p.mcap_usd! / fitted), 2),
        listed_at: p.listed_at, change_7d: p.change_7d, chains: p.chains.length }; })
      .sort((a, b) => b.mcap_usd - a.mcap_usd),
    value_beta: valueFit.beta.map((b) => round(b, 6)), value_terms: vSel.terms, value_cats: valueFit.design.cats,
    categories: [...new Set(snapshot.protocols.map((p) => p.category ?? 'Uncategorized'))]
      .map((category) => ({ category, token_rate: round(oddsFit.catRate.get(category) ?? oddsFit.baseRate, 3),
        comps: comps.filter((p) => (p.category ?? 'Uncategorized') === category).length }))
      .sort((x, y) => y.comps - x.comps || (x.category < y.category ? -1 : 1)),
    rows: board,
    set_aside: setAside.map((p) => ({ name: p.name, slug: p.slug, category: p.category, tvl_usd: p.tvl_usd,
      reason: exclusionReason(p) ?? 'below the watchlist floor and not rankable' })).sort((x, y) => y.tvl_usd - x.tvl_usd),
    tier_counts: tierCounts,
  };
  return { board, radar };
}
export class SnapshotError extends Error { constructor(message: string) { super(message); this.name = 'SnapshotError'; } }
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new SnapshotError('snapshot.json is not JSON'); }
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
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd))
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    return { slug: p.slug, name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows: the gate wants at least 100`;
  for (let i = 0; i < board.length; i++) if (board[i]!.rank !== i + 1) return `rank ${i + 1} is ${board[i]!.rank}`;
  for (let i = 1; i < board.length; i++)
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps)
      if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  const accounted = board.length + snapshot.protocols.filter(isPositivePeer).length +
    snapshot.protocols.filter((p) => !isPreToken(p) && !isPositivePeer(p)).length +
    snapshot.protocols.filter((p) => isPreToken(p) && !slugs.has(p.slug)).length;
  if (accounted !== snapshot.protocols.length) return `accounting lanes sum to ${accounted}, not ${snapshot.protocols.length}`;
  return null;
}
export const dataScript = (radar: RadarData): string => `window.RADAR=${JSON.stringify(radar)};\n`;
