// Launch Radar model "radar-2": one snapshot in, one ranked board out.
//
// What is different from a flat TVL multiple: the multiple is not a constant anyone picked. It is
// calibrated from the snapshot itself. Every protocol in the snapshot whose token already trades
// carries both tvl_usd and mcap_usd, so the market's own price for a dollar of TVL is observable,
// per category. A pre-token protocol is priced the way the market already prices its traded peers:
//
//   peerMultiple(category) = median of winsorized mcap_usd / tvl_usd over the traded protocols in
//                            that category (the global median when the category has < 5 peers),
//                            clamped to [0.03, 1.5]
//   growthFactor           = 1 + clamp(change_7d, -50, 100) / 100 x 0.35   (null change counts 0)
//   maturityFactor         = 0.80 + 0.20 x min(age_days, 1460) / 1460      (unknown age: 365)
//   implied_value_usd      = max(1, round(tvl_usd x peerMultiple x growthFactor x maturityFactor))
//
// The same function scores every row; no protocol name is ever special-cased. Protocols whose token
// already trades are never ranked: they are the calibration peers, shown apart in the Live view with
// the market's own values. The board covers the whole watchlist (the floor) plus every other
// rankable pre-token protocol the house's own exclusions do not mark as a wrapped, staked, bridged
// or versioned product of a protocol that already trades, or as an exchange.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants: stated in the dashboard, applied to every row alike. */
export interface ModelConstants {
  ratio_winsor_low: number;
  ratio_winsor_high: number;
  multiple_floor: number;
  multiple_cap: number;
  min_category_peers: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  ratio_winsor_low: 0.02,
  ratio_winsor_high: 4,
  multiple_floor: 0.03,
  multiple_cap: 1.5,
  min_category_peers: 5,
  growth_weight: 0.35,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.8,
  maturity_range: 0.2,
  maturity_days: 1460,
  unknown_age_days: 365,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-2 peer-calibrated';

/** How many traded protocols the Live view carries, by market cap. */
export const LIVE_ROWS = 36;

/** One category's calibration: the multiple, how many traded peers set it, and where it came from. */
export interface CategoryMultiple {
  category: string;
  multiple: number;
  peers: number;
  source: 'category' | 'global';
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A row's farm plan in totals, so a reader can compare plans without opening every row. */
export interface FarmSummary {
  capital_usd: number;
  gas_usd: number;
  weeks: number;
  minutes_per_week: number;
}

/** One row of board.json: the ranked board's row. */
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
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    peer_count: number;
    multiple_source: 'category' | 'global';
    growth_pct: number;
    growth_factor: number;
    maturity_factor: number;
    age_days: number | null;
  };
  risk_flags: string[];
  farm_summary: FarmSummary;
  farm_steps: string[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  peer_multiple: number;
  peer_count: number;
  multiple_source: 'category' | 'global';
  growth_factor: number;
  maturity_factor: number;
  risk_flags: string[];
  farm_summary: FarmSummary;
  farm_steps: string[];
}

/** A traded protocol: the board never ranks it; it calibrates the model and fills the Live view. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  mcap_tvl: number | null;
}

/** Everything the dashboard needs: the board, the live set, the calibration and the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  protocols_size: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  peer_size: number;
  global_multiple: number;
  categories: CategoryMultiple[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The median of a non-empty list of numbers. */
export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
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

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word that marks a wrapped or staked product of a token that already trades. */
const DERIVATIVE_NAME = /\b(wrapped|staked|staking)\b/i;

/** Categories that are products of another protocol's asset, per the watchlist's own rule. */
const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/**
 * Whether a pre-token protocol below the watchlist floor may join the board: not an exchange, not a
 * versioned pool, and not a wrapped, staked or bridged product of a token that already trades.
 * Watchlist rows are always kept: the floor is covered whatever their category.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    p.category !== 'CEX' &&
    !VERSIONED.test(p.name) &&
    !DERIVATIVE_NAME.test(p.name) &&
    !(p.category !== null && DERIVATIVE_CATEGORIES.has(p.category))
  );
}

/**
 * The calibration: one multiple per category from the traded protocols of this snapshot, and the
 * global median every thin category falls back to. Deterministic: medians of fixed lists.
 */
export function calibrate(snapshot: Snapshot, model: ModelConstants = MODEL): { global: number; byCategory: Map<string, CategoryMultiple> } {
  const winsor = (r: number): number => Math.min(model.ratio_winsor_high, Math.max(model.ratio_winsor_low, r));
  const peers = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.tvl_usd > 0);
  const globalRaw = peers.length > 0 ? median(peers.map((p) => winsor(p.mcap_usd! / p.tvl_usd))) : 0.17;
  const global = Math.min(model.multiple_cap, Math.max(model.multiple_floor, globalRaw));
  const groups = new Map<string, number[]>();
  for (const p of peers) {
    const key = p.category ?? 'Uncategorized';
    const list = groups.get(key) ?? [];
    list.push(winsor(p.mcap_usd! / p.tvl_usd));
    groups.set(key, list);
  }
  const byCategory = new Map<string, CategoryMultiple>();
  for (const [category, ratios] of groups) {
    if (ratios.length >= model.min_category_peers) {
      byCategory.set(category, {
        category,
        multiple: round4(Math.min(model.multiple_cap, Math.max(model.multiple_floor, median(ratios)))),
        peers: ratios.length,
        source: 'category',
      });
    } else {
      byCategory.set(category, { category, multiple: round4(global), peers: ratios.length, source: 'global' });
    }
  }
  return { global: round4(global), byCategory };
}

/** The multiple one protocol is priced with, and the calibration line behind it. */
function multipleFor(p: SnapshotProtocol, calib: { global: number; byCategory: Map<string, CategoryMultiple> }): CategoryMultiple {
  const found = calib.byCategory.get(p.category ?? 'Uncategorized');
  if (found !== undefined) return found;
  return { category: p.category ?? 'Uncategorized', multiple: calib.global, peers: 0, source: 'global' };
}

/** The factors and the implied value one protocol gets under `model` and the calibration. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  calib: { global: number; byCategory: Map<string, CategoryMultiple> },
): { implied: number; multiple: CategoryMultiple; growthPct: number; growthFactor: number; maturityFactor: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const multiple = multipleFor(protocol, calib);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(protocol.change_7d, 0)));
  const growthFactor = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityFactor = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * multiple.multiple * growthFactor * maturityFactor));
  return { implied, multiple, growthPct, growthFactor, maturityFactor, age };
}

/** Plain-language risk flags from the protocol's own figures; the dashboard shows them, the board carries them. */
export function riskFlags(p: SnapshotProtocol, age: number | null): string[] {
  const flags: string[] = [];
  if (p.tvl_usd < 10_000_000) flags.push('Micro TVL: under $10M, a launch this small rarely clears listing costs');
  if (p.change_7d !== null && p.change_7d <= -15) flags.push(`TVL contracting fast: ${p.change_7d.toFixed(1)}% in 7 days`);
  else if (p.change_7d !== null && p.change_7d <= -5) flags.push(`TVL drifting down: ${p.change_7d.toFixed(1)}% in 7 days`);
  if (p.change_7d !== null && p.change_7d >= 40) flags.push(`TVL spiking +${p.change_7d.toFixed(1)}% in 7 days: check the inflow is not one wallet renting TVL`);
  if (age !== null && age < 90) flags.push(`Very new: tracked for only ${age} days, little record to price`);
  if (age === null) flags.push('Tracking start unreported: age, and so the maturity factor, is estimated');
  if (p.chains.length === 1) flags.push('Single-chain: the whole record sits on one chain');
  if (p.category === null) flags.push('Uncategorized by DefiLlama: priced on the global peer median');
  return flags;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 42;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's core action, in the words a farmer can follow. */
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

/** The plan's totals: capital at risk, gas over the whole hold, weeks, and the weekly minutes. */
export function farmSummary(p: SnapshotProtocol, age: number | null): FarmSummary {
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.max(4, Math.round(hold / 7));
  const setupGas = capital >= 150 ? 8 : 4;
  const weeklyGas = 2;
  return { capital_usd: capital, gas_usd: setupGas + weeklyGas * weeks, weeks, minutes_per_week: 10 };
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time, derived from the
 * protocol's own record (category, chains, TVL, age) — never from a hand-written list of names.
 * Step order is a working order: set up safely, act, deepen, recur, hold, verify and claim, unwind.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const summary = farmSummary(p, age);
  return [
    {
      text: `Create a fresh wallet that holds only the funds you plan to farm with, keep its seed phrase offline, and fund it with $${capital} plus about $${summary.gas_usd} for gas`,
      cost: 'under $3 of gas for the funding transfer',
      time: '10 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '20 minutes to set up',
    },
    {
      text: `Register the wallet wherever ${p.name} itself tracks users: its own points, quests or rewards page, reached only from the protocol's official app, never from a search ad or a DM link`,
      cost: 'no fee to register, and never pay anyone to claim or unlock rewards',
      time: '10 minutes',
    },
    {
      text: `Repeat one qualifying action every week — a deposit, a borrow and repay, a swap or a vote — so the wallet shows a pattern of real use rather than one burst`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity spans more than one weekly snapshot of the protocol's users`,
      cost: `the $${capital} stays in the position for the whole hold`,
      time: `${hold} days`,
    },
    {
      text: `Once a month, recheck ${p.name}'s record here: if its TVL has fallen for three straight checks or its app announces a snapshot date, finish the current week and prepare to unwind`,
      cost: 'nothing to check',
      time: '5 minutes a month',
    },
    {
      text: `When you exit, withdraw through the same app screens you entered by, move the funds back to your main wallet, and keep the farm log with every date and transaction hash`,
      cost: 'about $4 of gas to unwind',
      time: '15 minutes',
    },
  ];
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const calib = calibrate(snapshot, model);
  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, model, calib);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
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
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      peer_multiple: s.multiple.multiple,
      peer_count: s.multiple.peers,
      multiple_source: s.multiple.source,
      growth_pct: s.growthPct,
      growth_factor: round4(s.growthFactor),
      maturity_factor: round4(s.maturityFactor),
      age_days: s.age,
    },
    risk_flags: riskFlags(s.p, s.age),
    farm_summary: farmSummary(s.p, s.age),
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** The traded protocols, by market cap, for the Live view: the model's peers, at the market's own values. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      mcap_tvl: p.tvl_usd > 0 && p.mcap_usd !== null ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    watchlist: row.watchlist,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    peer_multiple: row.model.peer_multiple,
    peer_count: row.model.peer_count,
    multiple_source: row.model.multiple_source,
    growth_factor: row.model.growth_factor,
    maturity_factor: row.model.maturity_factor,
    risk_flags: row.risk_flags,
    farm_summary: row.farm_summary,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const calib = calibrate(snapshot, model);
  const peerSize = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.tvl_usd > 0).length;
  const categories = [...calib.byCategory.values()].sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    protocols_size: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    live_size: live.length,
    peer_size: peerSize,
    global_multiple: calib.global,
    categories,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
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
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows: the gate wants at least 100`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
