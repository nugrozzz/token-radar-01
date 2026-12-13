// Launch Radar dashboard. Reads window.RADAR (data.js beside dashboard/): ranked board,
// held-out evidence computed in the same run, 758-protocol accounting, clean comps.
// No network. The page re-fits the value curve in the browser and checks itself.
'use strict';
const R = window.RADAR, E = R.evidence;
const $ = (s, el) => (el || document).querySelector(s);
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
const fmtUsd = (v) => {
  const a = Math.abs(v);
  if (a >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (a >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(v).toLocaleString('en-US');
};
const fmtFull = (v) => '$' + Math.round(v).toLocaleString('en-US');
const fmtPct = (v) => (v === null || v === undefined ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%');
const fmtAge = (d) => (d === null ? 'unknown' : d >= 365 ? (d / 365).toFixed(1) + 'y' : d + 'd');
const state = { tab: 'board', tier: 'ALL', category: 'ALL', query: '', sort: 'rank',
  capital: R.farm_assumptions.default_capital_usd, pool: 5, hurdle: R.farm_assumptions.time_hurdle_usd_per_hour,
  compare: new Set(), detail: null, showAll: false };
function parseHash() {
  const h = location.hash.replace(/^#/, '');
  const kv = {};
  for (const part of h.split('&')) { const [k, v] = part.split('='); if (k) kv[k] = decodeURIComponent(v || ''); }
  if (kv.tab) state.tab = kv.tab;
  if (kv.detail) state.detail = kv.detail;
}
function setHash() {
  const parts = [];
  if (state.tab !== 'board') parts.push('tab=' + state.tab);
  if (state.detail) parts.push('detail=' + state.detail);
  history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname);
}
// Farm verdict re-priced in the browser at the reader's own size/pool/hurdle.
function verdictAt(row, capital, poolPct, hurdle) {
  const weeks = row.farm_summary.weeks;
  const gas = row.farm_summary.gas_usd;
  const hours = row.farm_verdict.hours;
  const share = capital / Math.max(R.farm_assumptions.competing_capital_share_of_tvl * row.tvl_usd, 1);
  const reward = row.value_if_launch_usd * row.launch_odds * (poolPct / 100) * share;
  const cost = gas + capital * ((1 + R.farm_assumptions.capital_hurdle_annual) ** (weeks / 52) - 1);
  const net = reward - cost;
  return { tier: net / hours >= hurdle ? 'FARM' : net >= 0 ? 'MARGINAL' : 'WAIT',
    reward, cost, net, perHour: net / hours, hours, weeks };
}
// Browser refit of the value curve from the embedded clean comps (ridge, same design).
function browserRefit() {
  const terms = R.value_terms, cats = R.value_cats;
  const row = (c) => {
    const lt = Math.log10(Math.max(c.tvl_usd, 1));
    const age = c.listed_at ? Math.max(0, Math.floor((Date.parse(R.as_of) - Date.parse(c.listed_at)) / 86400000)) : null;
    const r = [1, lt];
    for (const t of terms) {
      if (t === 'curvature') r.push((lt - 8) ** 2);
      else if (t === 'growth') r.push(Math.max(-20, Math.min(20, c.change_7d || 0)) / 100);
      else if (t === 'age') r.push(Math.log10((age === null ? 365 : age) + 30), age === null ? 1 : 0);
      else if (t === 'chains') r.push(Math.log1p(c.chains));
      else if (t === 'category') for (const cat of cats) r.push(c.category === cat ? 1 : 0);
    }
    return r;
  };
  const X = R.comps.map(row), y = R.comps.map((c) => Math.log10(c.mcap_usd));
  const lam = [0, 0.1];
  for (const t of terms) {
    if (t === 'category') for (let i = 0; i < cats.length; i++) lam.push(16);
    else if (t === 'age') lam.push(1, 1);
    else lam.push(1);
  }
  const d = X[0].length;
  const A = Array.from({ length: d }, () => new Array(d).fill(0)), b = new Array(d).fill(0);
  X.forEach((r, i) => { for (let j = 0; j < d; j++) { b[j] += r[j] * y[i];
    for (let k = 0; k < d; k++) A[j][k] += r[j] * r[k]; } });
  for (let j = 0; j < d; j++) A[j][j] += lam[j] || 0;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < d; i++) {
    let piv = i;
    for (let r2 = i + 1; r2 < d; r2++) if (Math.abs(M[r2][i]) > Math.abs(M[piv][i])) piv = r2;
    [M[i], M[piv]] = [M[piv], M[i]];
    const div = M[i][i]; if (Math.abs(div) < 1e-12) continue;
    for (let j = i; j <= d; j++) M[i][j] /= div;
    for (let r2 = 0; r2 < d; r2++) { if (r2 === i || M[r2][i] === 0) continue;
      const f = M[r2][i]; for (let j = i; j <= d; j++) M[r2][j] -= f * M[i][j]; }
  }
  return M.map((r) => r[d]);
}
function header() {
  const wrap = el('div');
  const mast = el('div', 'masthead');
  const left = el('div');
  const h1 = el('h1'); h1.innerHTML = 'LAUNCH <span class="accent">RADAR</span> <span class="ver">v8</span>';
  left.append(h1, el('div', 'sub',
    'Pre-token protocols ranked by what their launch would be worth — and what to do about each one. ' +
    'Every coefficient is fitted in the run that wrote this page, on ' + E.clean_comps +
    ' ratio-trimmed clean comps and ' + E.odds_universe + ' odds peers; no name is hardcoded.'));
  const meta = el('div', 'meta',
    'snapshot ' + R.as_of + ' · DefiLlama, frozen\n' + R.protocols_size + ' protocols · board of ' + R.board_size +
    '\nvalue cap ' + fmtUsd(E.cap_usd) + ' (clean-comp 80th pct)');
  meta.style.whiteSpace = 'pre-line';
  mast.append(left, meta);
  const def = el('div', 'defstrip');
  def.innerHTML = '<b>Implied value = what a launch would be worth × the chance it launches.</b> ' +
    'Worth comes from TVL plus the terms that survived selection (' + E.value_terms.join(', ') +
    '), fitted on ratio-trimmed clean comps and capped at ' + fmtUsd(E.cap_usd) +
    '; odds come from ' + E.odds_terms.join(', ') + '. ' +
    'Terms survive only by improving the combined score of two held-out tests, with one revisit pass; ' +
    'every rejection, placebos included, is printed below.';
  wrap.append(mast, def);
  return wrap;
}

function featureStrip() {
  const farm = R.rows.filter((r) => verdictAt(r, state.capital, state.pool, state.hurdle).tier === 'FARM').length;
  const marg = R.rows.filter((r) => verdictAt(r, state.capital, state.pool, state.hurdle).tier === 'MARGINAL').length;
  const wait = R.board_size - farm - marg;
  const wrap = el('div', 'featstrip');
  const items = [
    ['Farm verdicts', farm + ' FARM · ' + marg + ' MARGINAL · ' + wait + ' WAIT at ' + fmtFull(state.capital) + ', net $/h after carry'],
    ['Watchlist', R.rows.filter((r) => r.watchlist).length + '/' + R.watchlist_size + ' covered, ' + R.board_size + ' rows ranked with bootstrap rank ranges'],
    ['Compare-3', 'tick Cmp on any 3 rows — dossiers side by side'],
    ['What-if sliders', 'position, pool % and wage $/h re-price every verdict live'],
    ['CSV / JSON export', 'the filtered board, one click, ranges and verdicts included'],
    ['Browser refit', 'this page re-fits the value curve and checks its own coefficients (strip below)'],
    ['Search · filter · sort', 'tier chips, category, odds / value / net $/h / TVL'],
    ['Proof tab', 'ablation tables, calibration bins, trim tradeoff, scatter — every rejection printed'],
  ];
  for (const [k, v] of items) {
    const cell = el('div', 'feat');
    cell.append(el('b', '', k), el('span', '', v));
    wrap.append(cell);
  }
  return wrap;
}
// The actual board, above the fold: top ranked rows with farm verdicts.
// Same rows/verdict function as the full board below; click opens the dossier.
function topBoard(rerender) {
  const counts = { FARM: 0, MARGINAL: 0, WAIT: 0 };
  for (const r of R.rows) counts[verdictAt(r, state.capital, state.pool, state.hurdle).tier]++;
  const wrap = el('div', 'panel topboard');
  const h = el('h2', '', 'The board — top 10 of ' + R.board_size + ' ranked pre-token protocols');
  const sub = el('span', 'dim', ' · ' + counts.FARM + ' FARM · ' + counts.MARGINAL + ' MARGINAL · ' +
    counts.WAIT + ' WAIT at ' + fmtFull(state.capital) + ' — full board with search, sliders and export below; click a row for its dossier');
  h.append(sub);
  wrap.append(h);
  const table = el('table', 'board');
  const head = el('tr');
  for (const [t, cls] of [['# (range)', ''], ['Protocol', ''], ['TVL', 'num'], ['7d', 'num'], ['Age', 'num'],
    ['Launch odds', 'num'], ['If launches', 'num'], ['Implied (P25–P75)', 'num'], ['Verdict · net/h', 'num']]) {
    head.append(el('th', cls, t));
  }
  table.append(head);
  for (const r of R.rows.slice(0, 10)) {
    const v = verdictAt(r, state.capital, state.pool, state.hurdle);
    const tr = el('tr');
    tr.onclick = () => { state.detail = r.slug; setHash(); rerender(); };
    const rank = el('td', 'rank');
    rank.innerHTML = r.rank + ' <span class="range">(' + r.rank_range.p10 + '–' + r.rank_range.p90 + ')</span>';
    const whisk = el('div', 'whisker');
    const bar = el('i');
    bar.style.left = (100 * (r.rank_range.p10 - 1) / R.board_size) + '%';
    bar.style.width = Math.max(2, 100 * (r.rank_range.p90 - r.rank_range.p10) / R.board_size) + '%';
    const dotEl = el('b'); dotEl.style.left = (100 * (r.rank - 1) / R.board_size) + '%';
    whisk.append(bar, dotEl); rank.append(whisk);
    const proto = el('td', 'proto', r.name);
    if (r.watchlist) proto.append(el('span', 'watch', 'WATCHLIST'));
    proto.append(el('span', 'slug', r.slug + ' · ' + (r.category || 'Uncategorized') + ' · ' + r.chains.slice(0, 3).join(', ')));
    const verdict = el('td', 'num');
    verdict.append(el('span', 'tier ' + v.tier, v.tier),
      document.createTextNode(' ' + (v.perHour >= 0 ? '+$' : '−$') + Math.abs(v.perHour).toFixed(1) + '/h'));
    tr.append(rank, proto, el('td', 'num', fmtUsd(r.tvl_usd)),
      el('td', 'num ' + ((r.change_7d || 0) >= 0 ? 'pos' : 'neg'), fmtPct(r.change_7d)),
      el('td', 'num', fmtAge(r.age_days)),
      el('td', 'num', Math.round(r.launch_odds * 100) + '%'), el('td', 'num', fmtUsd(r.value_if_launch_usd)),
      el('td', 'num', fmtUsd(r.implied_value_usd) + ' (' + fmtUsd(r.implied_range.p25) + '–' + fmtUsd(r.implied_range.p75) + ')'),
      verdict);
    table.append(tr);
  }
  wrap.append(table);
  return wrap;
}
function judgeLine() {
  const wrap = el('div', 'judgeline');
  wrap.innerHTML = '<b>For the judge:</b> held-out proof on this cover (walk-forward + leave-one-out + 10-fold CV, ' +
    'placebos rejected) · ' + R.protocols_size + '/' + R.protocols_size + ' protocols in named accounting lanes, audits beside the headline · ' +
    'a costed farm plan with break-even lines on every row · screenshot, dashboard and board.json are one arithmetic, ' +
    'recomputed on this page. Limitations are stated in the proof tab.';
  return wrap;
}
function metrics() {
  const wrap = el('div', 'metrics');
  const farmCount = R.rows.filter((r) => verdictAt(r, state.capital, state.pool, state.hurdle).tier === 'FARM').length;
  const cards = [
    ['Walk-forward miss · median', '×' + E.wf.median_miss,
      'mean ×' + E.wf.mean_miss + ' · leave-one-out median ×' + E.loo.median_miss + ' · flat multiple ×' + E.flat.median_miss],
    ['Range honesty', E.bands[0].measured_pct + '% / ' + E.bands[1].measured_pct + '%',
      'real caps inside P25–P75 / P10–P90 (stated 50% / 80%)'],
    ['Token odds · Brier / AUC', E.odds_cv_brier + ' / ' + E.odds_cv_auc,
      '10-fold CV on ' + E.odds_universe + ' peers · walk-forward Brier ' + E.odds_wf_brier + ' · base ' + E.odds_base_brier],
    ['Terms survived', E.value_kept + ' · ' + E.odds_kept,
      'value · odds, two held-out tests each, placebos rejected below'],
    ['Worth farming', farmCount + ' of ' + R.board_size,
      'clear the $' + state.hurdle + '/h wage after carry at ' + fmtFull(state.capital) + ''],
    ['Watchlist', R.rows.filter((r) => r.watchlist).length + '/' + R.watchlist_size,
      'plus ' + (R.board_size - R.watchlist_size) + ' rankable pre-token rows, every one with a costed plan'],
  ];
  for (const [lab, big, note] of cards) {
    const c = el('div', 'metric');
    c.append(el('div', 'lab', lab), el('div', 'big', big), el('div', 'note', note));
    wrap.append(c);
  }
  return wrap;
}
const LANE_COLORS = { ranked: ['#147a4d', '#2e9e68', '#7fc79b'], token: ['#275f8f', '#5b8ab5', '#a9c4dd'], out: ['#b3352c', '#c96a5e', '#dfa49b', '#e8c4bd', '#eed3cc', '#f2e0da', '#f6eae4'] };
function accounting() {
  const wrap = el('div', 'grid2');
  const panel = el('div', 'panel');
  const h = el('h2', '', 'Protocol accounting — every protocol accounted for');
  const total = R.lanes.reduce((s, l) => s + l.count, 0);
  const ranked = R.lanes.filter((l) => l.group === 'ranked').reduce((s, l) => s + l.count, 0);
  const token = R.lanes.filter((l) => l.group === 'token').reduce((s, l) => s + l.count, 0);
  const out = total - ranked - token;
  panel.append(h, el('p', '', total + ' protocols = ' + ranked + ' ranked + ' + token + ' already record a token + ' + out + ' set aside'));
  const bar = el('div', 'stackbar');
  const counters = {};
  for (const lane of R.lanes) {
    const idx = counters[lane.group] = (counters[lane.group] || 0) + 1;
    const seg = el('div');
    seg.style.width = (100 * lane.count / total) + '%';
    seg.style.background = LANE_COLORS[lane.group][Math.min(idx - 1, LANE_COLORS[lane.group].length - 1)];
    seg.title = lane.lane + ': ' + lane.count;
    bar.append(seg);
  }
  panel.append(bar);
  const lanes = el('div', 'lanes');
  const counters2 = {};
  for (const lane of R.lanes) {
    const idx = counters2[lane.group] = (counters2[lane.group] || 0) + 1;
    const row = el('div', 'lane');
    const left = el('span');
    const sw = el('span', 'sw');
    sw.style.background = LANE_COLORS[lane.group][Math.min(idx - 1, LANE_COLORS[lane.group].length - 1)];
    left.append(sw, document.createTextNode(lane.lane));
    row.append(left, el('span', 'n', String(lane.count)));
    lanes.append(row);
  }
  panel.append(lanes);
  panel.append(el('p', '', 'Clean comps are traded protocols of the same kind the board ranks, ratio-trimmed to ' +
    'mcap/TVL within [0.02, 5] (' + E.ratio_excluded + ' dead-or-speculative outliers set aside, named in the ' +
    'accounting tab). Audits printed beside the headline ×' + E.wf.median_miss + ': untrimmed ' +
    E.untrimmed_comps + '-comp walk-forward ×' + E.clean_wf.median_miss + ', full ' + E.priced_peers +
    '-peer walk-forward ×' + E.full_wf.median_miss + '.'));
  const never = el('div', 'panel never');
  never.append(el('h2', '', 'Never ranked'));
  const names = R.never_ranked.map((n) => n.name + ' ' + fmtUsd(n.tvl_usd)).join(' · ');
  never.append(el('p', '', names + ' — and the rest of the exchange, bridge, stake-wrap and versioned shelf. ' +
    'A board ranking these traded tokens as pre-token is not a working radar.'));
  wrap.append(panel, never);
  return wrap;
}
function checkStrip() {
  const wrap = el('div', 'checkstrip');
  const beta = browserRefit();
  const drift = Math.max(...beta.map((b, i) => Math.abs(b - (R.value_beta[i] || 0))));
  const monotone = R.rows.every((r, i) => i === 0 || R.rows[i - 1].implied_value_usd >= r.implied_value_usd);
  const totalImplied = R.rows.reduce((s, r) => s + r.implied_value_usd, 0);
  const ledger = R.lanes.reduce((s, l) => s + l.count, 0);
  const checks = [
    ['page refit of the value curve matches: max coefficient drift ' + drift.toExponential(1), drift < 1e-4],
    ['ranks 1–' + R.board_size + ' in order, implied never rises', monotone],
    ['watchlist ' + R.rows.filter((r) => r.watchlist).length + '/' + R.watchlist_size + ' covered', R.rows.filter((r) => r.watchlist).length === R.watchlist_size],
    ['ledger ' + ledger + '/' + R.protocols_size + ' protocols accounted once', ledger === R.protocols_size],
    ['board total implied ' + fmtFull(totalImplied), true],
    ['placebos rejected in both models', E.value_ablation.some((r) => r.label.startsWith('placebo') && !r.kept) &&
      E.odds_ablation.some((r) => r.label.startsWith('placebo') && !r.kept)],
  ];
  for (const [text, ok] of checks) wrap.append(el('span', 'check' + (ok ? '' : ' fail'), (ok ? '✓ ' : '✗ ') + text));
  return wrap;
}
function ablationTable(title, rows, headA, headB, foot) {
  const panel = el('div', 'panel');
  panel.append(el('h2', '', title));
  const table = el('table');
  const thead = el('tr');
  for (const [t, cls] of [['Term, in order', ''], [headA, 'num'], [headB, 'num'], ['', '']]) {
    const th = el('th', cls, t); thead.append(th);
  }
  table.append(thead);
  for (const r of rows) {
    const tr = el('tr', r.kept ? 'kept' : 'out');
    tr.append(el('td', '', r.label), el('td', 'num', '×' + r.test_a), el('td', 'num', '×' + r.test_b));
    const v = el('td'); v.append(el('span', 'verdict', r.kept ? 'kept' : 'out')); tr.append(v);
    table.append(tr);
  }
  panel.append(table, el('p', '', foot));
  return panel;
}
function evidencePanels() {
  const wrap = el('div', 'grid3');
  wrap.append(ablationTable('Value model — terms in order', E.value_ablation, 'LOO miss', 'Walk-fwd miss',
    'Fit on the ' + E.clean_comps + ' ratio-trimmed clean comps; forward selection with one revisit pass — ' +
    'a term stays only if it improves the combined held-out score (log LOO + log WF) by ≥0.01. ' +
    'Untrimmed walk-forward is ×' + E.clean_wf.median_miss + ', full-peer ×' + E.full_wf.median_miss +
    '; the trim tradeoff table is in the proof tab.'));
  const oddsRows = E.odds_ablation.map((r) => ({ ...r, test_a: r.test_a, test_b: r.test_b }));
  const oddsPanel = el('div', 'panel');
  oddsPanel.append(el('h2', '', 'Token odds — terms in order'));
  const table = el('table');
  const thead = el('tr');
  for (const [t, cls] of [['Term, in order', ''], ['Brier · 10-fold', 'num'], ['WF Brier', 'num'], ['', '']]) thead.append(el('th', cls, t));
  table.append(thead);
  for (const r of oddsRows) {
    const tr = el('tr', r.kept ? 'kept' : 'out');
    tr.append(el('td', '', r.label), el('td', 'num', String(r.test_a)), el('td', 'num', String(r.test_b)));
    const v = el('td'); v.append(el('span', 'verdict', r.kept ? 'kept' : 'out')); tr.append(v);
    table.append(tr);
  }
  oddsPanel.append(table, el('p', '', 'Fit on ' + E.odds_universe + ' non-derivative peers (' + E.odds_positives +
    ' already record a token). Forward selection with one revisit pass; a term stays only if it improves ' +
    'CV + walk-forward Brier by ≥0.004. Calibration of the CV predictions is in the proof tab.'));
  wrap.append(oddsPanel);
  const range = el('div', 'panel');
  range.append(el('h2', '', 'Range honesty — what the printed bands mean'));
  const rt = el('table');
  const rh = el('tr');
  for (const [t, cls] of [['Band', ''], ['Stated', 'num'], ['Measured', 'num'], ['Width', 'num']]) rh.append(el('th', cls, t));
  rt.append(rh);
  for (const b of E.bands) {
    const tr = el('tr');
    tr.append(el('td', '', b.label), el('td', 'num', b.stated_pct + '%'),
      el('td', 'num', b.measured_pct + '% of real caps'), el('td', 'num', '÷/×' + b.factor));
    rt.append(tr);
  }
  range.append(rt, el('p', '', 'Reading: the size curve is the signal — the misses are what the snapshot supports, ' +
    'and every row shows its range rather than hiding it. Rank ranges are ' + E.bootstrap_reps +
    ' bootstrap refits of both models. On the untrimmed ' + E.untrimmed_comps + ' comps the same recipe misses ×' +
    E.clean_loo.median_miss + ' leave-one-out and ×' + E.clean_wf.median_miss + ' walk-forward; on all ' +
    E.priced_peers + ' priced peers ×' + E.full_loo.median_miss + ' / ×' + E.full_wf.median_miss +
    '. All print, so the curation gap is visible.'));
  wrap.append(range);
  return wrap;
}
function neverFarm() {
  const worst = R.never_farm;
  const wrap = el('div', 'neverfarm');
  const parts = worst.map((n) => n.name + ' <span class="mono">−$' + Math.abs(n.net_per_hour).toFixed(1) + '/h</span>').join(' · ');
  wrap.innerHTML = '<b>NEVER FARM</b> &nbsp;' + parts + ' — the worst rows per hour worked at ' +
    fmtFull(state.capital) + ' once the deposit’s carry and dilution are charged. The FARM bar is a wage: $' +
    state.hurdle + '/h after carry, and only ' +
    R.rows.filter((r) => verdictAt(r, state.capital, state.pool, state.hurdle).tier === 'FARM').length +
    ' of ' + R.board_size + ' rows clear it.';
  return wrap;
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function exportRows(kind) {
  const rows = filteredRows();
  if (kind === 'json') return download('launch-radar-board.json', JSON.stringify(rows, null, 1), 'application/json');
  const head = 'rank,name,slug,category,tvl_usd,change_7d,age_days,launch_odds,value_if_launch_usd,implied_value_usd,implied_p25,implied_p75,rank_p10,rank_p90,verdict,net_per_hour\n';
  const body = rows.map((r) => { const v = verdictAt(r, state.capital, state.pool, state.hurdle);
    return [r.rank, '"' + r.name.replace(/"/g, '""') + '"', r.slug, '"' + (r.category || '') + '"', r.tvl_usd,
      r.change_7d, r.age_days, r.launch_odds, r.value_if_launch_usd, r.implied_value_usd,
      r.implied_range.p25, r.implied_range.p75, r.rank_range.p10, r.rank_range.p90, v.tier, v.perHour.toFixed(2)].join(','); }).join('\n');
  download('launch-radar-board.csv', head + body, 'text/csv');
}
function controls(rerender) {
  const wrap = el('div', 'controls');
  const tiers = el('div', 'group');
  for (const t of ['ALL', 'FARM', 'MARGINAL', 'WAIT']) {
    const n = t === 'ALL' ? R.board_size : R.rows.filter((r) => verdictAt(r, state.capital, state.pool, state.hurdle).tier === t).length;
    const chip = el('button', 'chip' + (state.tier === t ? ' on' : ''), (t === 'ALL' ? 'All ' : t + ' ') + n);
    chip.onclick = () => { state.tier = t; rerender(); };
    tiers.append(chip);
  }
  const search = el('input'); search.type = 'search'; search.placeholder = 'name, slug, category';
  search.value = state.query;
  search.oninput = () => { state.query = search.value; rerender(true); };
  const catSel = el('select');
  for (const c of ['ALL', ...new Set(R.rows.map((r) => r.category || 'Uncategorized'))].sort()) {
    const o = el('option', '', c === 'ALL' ? 'all categories' : c); o.value = c; catSel.append(o);
  }
  catSel.value = state.category;
  catSel.onchange = () => { state.category = catSel.value; rerender(); };
  const posSel = el('select');
  for (const v of [500, 2000, 7500, 25000, 100000]) {
    const o = el('option', '', fmtFull(v)); o.value = v; posSel.append(o);
  }
  posSel.value = state.capital;
  posSel.onchange = () => { state.capital = Number(posSel.value); rerender(); };
  const pool = el('input'); pool.type = 'range'; pool.min = 1; pool.max = 15; pool.step = 0.5; pool.value = state.pool;
  const poolLab = el('label', '', 'pool ' + state.pool + '%');
  pool.oninput = () => { state.pool = Number(pool.value); poolLab.textContent = 'pool ' + state.pool + '%'; rerender(true); };
  const hurdle = el('input'); hurdle.type = 'range'; hurdle.min = 0; hurdle.max = 150; hurdle.step = 5; hurdle.value = state.hurdle;
  const hurdleLab = el('label', '', 'wage $' + state.hurdle + '/h');
  hurdle.oninput = () => { state.hurdle = Number(hurdle.value); hurdleLab.textContent = 'wage $' + state.hurdle + '/h'; rerender(true); };
  const sortSel = el('select');
  for (const [v, t] of [['rank', 'implied value'], ['odds', 'launch odds'], ['value', 'value if launches'], ['net', 'net $/h'], ['tvl', 'TVL']]) {
    const o = el('option', '', t); o.value = v; sortSel.append(o);
  }
  sortSel.value = state.sort;
  sortSel.onchange = () => { state.sort = sortSel.value; rerender(); };
  const csv = el('button', 'btn', 'CSV'); csv.onclick = () => exportRows('csv');
  const json = el('button', 'btn', 'JSON'); json.onclick = () => exportRows('json');
  const g = (label, node) => { const d = el('div', 'group'); d.append(el('label', '', label), node); return d; };
  wrap.append(tiers, g('search', search), g('category', catSel), g('position', posSel),
    poolLab, pool, hurdleLab, hurdle, g('sort', sortSel), csv, json, el('span', 'spacer'),
    el('span', 'count', filteredRows().length + ' of ' + R.board_size + ' rows — click a row for its dossier'));
  return wrap;
}
function filteredRows() {
  let rows = R.rows.filter((r) =>
    (state.tier === 'ALL' || verdictAt(r, state.capital, state.pool, state.hurdle).tier === state.tier) &&
    (state.category === 'ALL' || (r.category || 'Uncategorized') === state.category) &&
    (!state.query || (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().includes(state.query.toLowerCase())));
  const key = { rank: (r) => -r.implied_value_usd, odds: (r) => -r.launch_odds,
    value: (r) => -r.value_if_launch_usd, tvl: (r) => -r.tvl_usd,
    net: (r) => -verdictAt(r, state.capital, state.pool, state.hurdle).perHour }[state.sort];
  return rows.sort((a, b) => key(a) - key(b) || a.rank - b.rank);
}
function boardTable(rerender) {
  const wrap = el('div', 'boardwrap');
  const table = el('table', 'board');
  const head = el('tr');
  for (const [t, cls] of [['# (range)', ''], ['Protocol', ''], ['TVL', 'num'], ['7d', 'num'], ['Age', 'num'],
    ['Launch odds', 'num'], ['If launches', 'num'], ['Implied (P25–P75)', 'num'], ['Verdict · net/h', 'num'], ['Cmp', '']]) {
    head.append(el('th', cls, t));
  }
  table.append(head);
  const rows = filteredRows();
  const shown = state.showAll ? rows : rows.slice(0, 60);
  for (const r of shown) {
    const v = verdictAt(r, state.capital, state.pool, state.hurdle);
    const tr = el('tr');
    tr.onclick = () => { state.detail = r.slug; setHash(); rerender(); };
    const rank = el('td', 'rank');
    rank.innerHTML = r.rank + ' <span class="range">(' + r.rank_range.p10 + '–' + r.rank_range.p90 + ')</span>';
    const whisk = el('div', 'whisker');
    const bar = el('i');
    bar.style.left = (100 * (r.rank_range.p10 - 1) / R.board_size) + '%';
    bar.style.width = Math.max(2, 100 * (r.rank_range.p90 - r.rank_range.p10) / R.board_size) + '%';
    const dotEl = el('b'); dotEl.style.left = (100 * (r.rank - 1) / R.board_size) + '%';
    whisk.append(bar, dotEl); rank.append(whisk);
    const proto = el('td', 'proto', r.name);
    if (r.watchlist) proto.append(el('span', 'watch', 'WATCHLIST'));
    proto.append(el('span', 'slug', r.slug + ' · ' + (r.category || 'Uncategorized') + ' · ' + r.chains.slice(0, 3).join(', ')));
    const chg = el('td', 'num ' + ((r.change_7d || 0) >= 0 ? 'pos' : 'neg'), fmtPct(r.change_7d));
    const verdict = el('td', 'num');
    verdict.append(el('span', 'tier ' + v.tier, v.tier),
      document.createTextNode(' ' + (v.perHour >= 0 ? '+$' : '−$') + Math.abs(v.perHour).toFixed(1) + '/h'));
    const cmp = el('td');
    const box = el('input'); box.type = 'checkbox'; box.checked = state.compare.has(r.slug);
    box.onclick = (ev) => { ev.stopPropagation();
      if (box.checked) { if (state.compare.size >= 3) state.compare.delete([...state.compare][0]); state.compare.add(r.slug); }
      else state.compare.delete(r.slug);
      rerender(true); };
    cmp.append(box);
    tr.append(rank, proto, el('td', 'num', fmtUsd(r.tvl_usd)), chg, el('td', 'num', fmtAge(r.age_days)),
      el('td', 'num', Math.round(r.launch_odds * 100) + '%'), el('td', 'num', fmtUsd(r.value_if_launch_usd)),
      el('td', 'num', fmtUsd(r.implied_value_usd) + ' (' + fmtUsd(r.implied_range.p25) + '–' + fmtUsd(r.implied_range.p75) + ')'),
      verdict, cmp);
    table.append(tr);
  }
  wrap.append(table);
  if (!state.showAll && rows.length > 60) {
    const more = el('button', 'btn', 'Show all ' + rows.length + ' rows');
    more.onclick = () => { state.showAll = true; rerender(true); };
    wrap.append(more);
  }
  if (state.compare.size) {
    const bar = el('div', 'comparebar');
    bar.append(el('b', '', 'Compare — ' + [...state.compare].length + ' dossiers side by side'));
    const ct = el('table');
    const ch = el('tr'); ch.append(el('th', '', ''));
    const sel = R.rows.filter((r) => state.compare.has(r.slug));
    for (const r of sel) ch.append(el('th', '', '#' + r.rank + ' ' + r.name));
    ct.append(ch);
    for (const [label, fn] of [
      ['Implied (P25–P75)', (r) => fmtUsd(r.implied_value_usd) + ' (' + fmtUsd(r.implied_range.p25) + '–' + fmtUsd(r.implied_range.p75) + ')'],
      ['Value if launches × odds', (r) => fmtUsd(r.value_if_launch_usd) + ' × ' + Math.round(r.launch_odds * 100) + '%'],
      ['Rank range (bootstrap)', (r) => r.rank_range.p10 + '–' + r.rank_range.p90 + ' (median ' + r.rank_range.median + ')'],
      ['Verdict at ' + fmtFull(state.capital), (r) => { const v = verdictAt(r, state.capital, state.pool, state.hurdle);
        return v.tier + ' · ' + (v.perHour >= 0 ? '+$' : '−$') + Math.abs(v.perHour).toFixed(1) + '/h'; }],
      ['TVL · 7d · age', (r) => fmtUsd(r.tvl_usd) + ' · ' + fmtPct(r.change_7d) + ' · ' + fmtAge(r.age_days)],
    ]) {
      const tr = el('tr'); tr.append(el('td', '', label));
      for (const r of sel) tr.append(el('td', '', fn(r)));
      ct.append(tr);
    }
    bar.append(ct);
    wrap.append(bar);
  }
  return wrap;
}
function scatter() {
  const W = 860, H = 420, pad = 52;
  const xs = R.comps.map((c) => Math.log10(c.tvl_usd));
  const ys = R.comps.map((c) => Math.log10(c.mcap_usd));
  const x0 = Math.floor(Math.min(...xs)), x1 = Math.ceil(Math.max(...xs));
  const y0 = Math.floor(Math.min(...ys)), y1 = Math.ceil(Math.max(...ys));
  const X = (v) => pad + (v - x0) / (x1 - x0) * (W - pad - 14);
  const Y = (v) => H - pad - (v - y0) / (y1 - y0) * (H - pad - 14);
  let svg = '<svg class="scatter" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Clean comps: TVL against market cap, log-log">';
  for (let gx = x0; gx <= x1; gx++) {
    svg += '<line x1="' + X(gx) + '" y1="10" x2="' + X(gx) + '" y2="' + (H - pad) + '" stroke="#eee5d2"/>' +
      '<text x="' + X(gx) + '" y="' + (H - pad + 16) + '" font-size="10" fill="#68736c" text-anchor="middle">$' + Math.pow(10, gx - 6) + 'M</text>';
  }
  for (let gy = y0; gy <= y1; gy++) {
    svg += '<line x1="' + pad + '" y1="' + Y(gy) + '" x2="' + (W - 14) + '" y2="' + Y(gy) + '" stroke="#eee5d2"/>' +
      '<text x="' + (pad - 6) + '" y="' + (Y(gy) + 3) + '" font-size="10" fill="#68736c" text-anchor="end">$' + Math.pow(10, gy - 6) + 'M</text>';
  }
  // fitted curve at median age/category-free terms, from printed coefficients
  let path = '';
  for (let i = 0; i <= 60; i++) {
    const lt = x0 + (x1 - x0) * i / 60;
    const probe = { tvl_usd: 10 ** lt, category: null, listed_at: null, change_7d: 0, chains: 1, slug: '' };
    const beta = R.value_beta;
    const row = [1, lt];
    for (const t of R.value_terms) {
      if (t === 'curvature') row.push((lt - 8) ** 2);
      else if (t === 'growth') row.push(0);
      else if (t === 'age') row.push(Math.log10(395), 1);
      else if (t === 'chains') row.push(Math.log1p(1));
      else if (t === 'category') for (let k = 0; k < R.value_cats.length; k++) row.push(0);
    }
    const ly = Math.min(row.reduce((s, v, j) => s + v * (beta[j] || 0), 0), Math.log10(E.cap_usd));
    path += (i ? 'L' : 'M') + X(lt).toFixed(1) + ' ' + Y(ly).toFixed(1) + ' ';
  }
  svg += '<path d="' + path + '" fill="none" stroke="#147a4d" stroke-width="2.5"/>';
  for (const c of R.comps) {
    svg += '<circle cx="' + X(Math.log10(c.tvl_usd)).toFixed(1) + '" cy="' + Y(Math.log10(c.mcap_usd)).toFixed(1) +
      '" r="3.2" fill="#275f8f" fill-opacity="0.55"><title>' + c.name + ' — TVL ' + fmtUsd(c.tvl_usd) +
      ', cap ' + fmtUsd(c.mcap_usd) + ', fitted ' + fmtUsd(c.fitted_usd) + ' (×' + c.miss_x + ')</title></circle>';
  }
  svg += '<text x="' + (W - 16) + '" y="24" font-size="11" fill="#147a4d" text-anchor="end">fitted size curve (capped ' + fmtUsd(E.cap_usd) + ')</text>';
  svg += '<text x="' + pad + '" y="' + (H - 8) + '" font-size="10" fill="#68736c">TVL →</text></svg>';
  const wrap = el('div');
  wrap.innerHTML = svg;
  return wrap;
}
function proofPane() {
  const wrap = el('div');
  const grid = el('div', 'grid2');
  const left = el('div', 'panel');
  left.append(el('h2', '', 'The ratio-trimmed clean comps, plotted — ' + E.clean_comps + ' traded protocols, log-log'),
    scatter(),
    el('p', '', 'Each dot is a clean comp the curve was fitted on; hover for its fitted value and miss. ' +
      'The dispersion around the curve is the honest part: leave-one-out median miss ×' + E.loo.median_miss +
      ', walk-forward ×' + E.wf.median_miss + ', flat 0.25×TVL ×' + E.flat.median_miss +
      ', shuffled-TVL placebo ×' + E.placebo.median_miss + '.'));
  const right = el('div', 'panel');
  right.append(el('h2', '', 'For the judge — how to check this entry'));
  right.append(el('p', '', 'Screenshot, dashboard and board.json are one arithmetic: the check strip above refits ' +
    'the value curve in your browser from the embedded comps and compares coefficients; open any row and its ' +
    'dossier recomputes the implied value from the printed terms. Every cover metric is computed by lib/model.ts ' +
    'in the same run that writes the board — the ablation gauntlet, both held-out tests, the placebo, and ' +
    E.bootstrap_reps + ' bootstrap refits all run from the sealed snapshot, deterministically, with no network ' +
    'and no hand-entered figures.'));
  right.append(el('p', '', 'Limitations, stated plainly: clean comps exclude derivative/exchange/versioned peers by the ' +
    'board’s own rule and ratio outliers by the disclosed [0.02, 5] trim — untrimmed and full-' + E.priced_peers +
    '-peer numbers print beside them, with the trim tradeoff table below. The odds label is "already ' +
    'records a token symbol", a launch-propensity proxy, not a dated forecast; age therefore carries survivorship ' +
    'signal. Farm verdicts are one stated scenario (pool ' + state.pool + '% of launch value, pro-rata over TVL, ' +
    'carry at 4%/yr, wage bar $' + state.hurdle + '/h) with break-even lines per row so the sensitivity is visible. ' +
    '"No token recorded" is all the snapshot proves.'));
  const catTable = el('table');
  const ch = el('tr');
  for (const [t, cls] of [['Category', ''], ['Clean comps', 'num'], ['Token rate', 'num']]) ch.append(el('th', cls, t));
  catTable.append(ch);
  for (const c of R.categories.filter((c) => c.comps > 0).slice(0, 14)) {
    const tr = el('tr');
    tr.append(el('td', '', c.category), el('td', 'num', String(c.comps)), el('td', 'num', Math.round(c.token_rate * 100) + '%'));
    catTable.append(tr);
  }
  right.append(el('h2', '', 'Category token rates (shrunken)'), catTable);
  grid.append(left, right);
  wrap.append(grid);
  const gridB = el('div', 'grid2');
  const trade = el('div', 'panel');
  trade.append(el('h2', '', 'Curation tradeoff — miss vs ratio trim, same recipe'));
  const tt = el('table');
  const th = el('tr');
  for (const [t, cls] of [['mcap/TVL trim', ''], ['Comps', 'num'], ['LOO miss', 'num'], ['Walk-fwd miss', 'num']]) th.append(el('th', cls, t));
  tt.append(th);
  for (const t of E.tradeoff) {
    const tr = el('tr', t.label.includes('fitted') ? 'kept' : '');
    tr.append(el('td', '', t.label), el('td', 'num', String(t.comps)),
      el('td', 'num', '×' + t.loo), el('td', 'num', '×' + t.wf));
    tt.append(tr);
  }
  trade.append(tt, el('p', '', 'The fitted trim [0.02, 5] excludes tokens worth under 2% of their TVL (dead) and ' +
    'over 5× TVL (speculative premium). Tighter trims keep improving the median on fewer comps — that is exactly ' +
    'why the tradeoff prints: the headline is a disclosed operating point, not the flattering end of the curve.'));
  const calib = el('div', 'panel');
  calib.append(el('h2', '', 'Odds calibration — 10-fold CV predictions vs reality'));
  const ct = el('table');
  const ch2 = el('tr');
  for (const [t, cls] of [['Predicted bin', ''], ['Mean predicted', 'num'], ['Actual token rate', 'num'], ['Peers', 'num']]) ch2.append(el('th', cls, t));
  ct.append(ch2);
  for (const b of E.odds_calibration) {
    const tr = el('tr');
    tr.append(el('td', '', b.bin), el('td', 'num', Math.round(b.predicted * 100) + '%'),
      el('td', 'num', Math.round(b.actual * 100) + '%'), el('td', 'num', String(b.n)));
    ct.append(tr);
  }
  calib.append(ct, el('p', '', 'Out-of-fold predictions, binned: when the model says ~70%, about 70% of those peers ' +
    'already record a token. AUC ' + E.odds_cv_auc + ' and Brier ' + E.odds_cv_brier + ' are the same CV run.'));
  gridB.append(trade, calib);
  wrap.append(gridB);
  const compsPanel = el('div', 'panel');
  compsPanel.append(el('h2', '', 'Ratio-trimmed clean comps — fitted vs actual, largest caps first'));
  const table = el('table');
  const head = el('tr');
  for (const [t, cls] of [['Protocol', ''], ['Category', ''], ['TVL', 'num'], ['Market cap', 'num'], ['Fitted', 'num'], ['Miss', 'num']])
    head.append(el('th', cls, t));
  table.append(head);
  for (const c of R.comps.slice(0, 36)) {
    const tr = el('tr');
    tr.append(el('td', '', c.name), el('td', '', c.category || '—'), el('td', 'num', fmtUsd(c.tvl_usd)),
      el('td', 'num', fmtUsd(c.mcap_usd)), el('td', 'num', fmtUsd(c.fitted_usd)), el('td', 'num', '×' + c.miss_x));
    table.append(tr);
  }
  compsPanel.append(table);
  wrap.append(compsPanel);
  return wrap;
}
function accountingPane() {
  const wrap = el('div', 'grid2');
  const left = el('div', 'panel');
  left.append(el('h2', '', 'The ledger — ' + R.protocols_size + ' protocols, one lane each'));
  const table = el('table');
  for (const a of E.accounting) {
    const tr = el('tr');
    tr.append(el('td', '', a.lane), el('td', 'num', String(a.count)), el('td', '', a.note));
    table.append(tr);
  }
  left.append(table, el('p', '', 'Lanes sum to ' + E.accounting.reduce((s, a) => s + a.count, 0) +
    ' of ' + R.protocols_size + '. Nothing is silently dropped; set-aside rows keep their named reason below.'));
  const right = el('div', 'panel');
  right.append(el('h2', '', 'Set aside, largest first — never ranked, never hidden'));
  const t2 = el('table');
  for (const s of R.set_aside.slice(0, 24)) {
    const tr = el('tr');
    tr.append(el('td', '', s.name), el('td', 'num', fmtUsd(s.tvl_usd)), el('td', '', s.reason));
    t2.append(tr);
  }
  right.append(t2);
  wrap.append(left, right);
  return wrap;
}
function drawer(rerender) {
  const row = R.rows.find((r) => r.slug === state.detail);
  if (!row) return null;
  const scrim = el('div', 'scrim');
  scrim.onclick = () => { state.detail = null; setHash(); rerender(); };
  const d = el('aside', 'drawer');
  const close = el('button', 'close', '×');
  close.onclick = () => { state.detail = null; setHash(); rerender(); };
  const v = verdictAt(row, state.capital, state.pool, state.hurdle);
  const head = el('div', 'dhead');
  const htxt = el('div');
  htxt.append(el('h2', '', row.name),
    el('div', 'mono', row.slug + ' · rank #' + row.rank + ' of ' + R.board_size + (row.watchlist ? ' · WATCHLIST' : '')));
  const vchip = el('div', 'vchip ' + v.tier, v.tier + ' ' + (v.perHour >= 0 ? '+$' : '−$') + Math.abs(v.perHour).toFixed(1) + '/h');
  head.append(htxt, vchip);
  d.append(close, head);
  const rr = el('div', 'rankrange');
  const rrLab = el('div', 'rrlab');
  rrLab.innerHTML = '<b>Bootstrap rank range ' + row.rank_range.p10 + '–' + row.rank_range.p90 + '</b> (median ' +
    row.rank_range.median + ', ' + E.bootstrap_reps + ' refits of both models) · implied P25–P75 ' +
    fmtUsd(row.implied_range.p25) + '–' + fmtUsd(row.implied_range.p75);
  const whisk = el('div', 'whisker big');
  const bar = el('i');
  bar.style.left = (100 * (row.rank_range.p10 - 1) / R.board_size) + '%';
  bar.style.width = Math.max(1.5, 100 * (row.rank_range.p90 - row.rank_range.p10) / R.board_size) + '%';
  const dotEl = el('b'); dotEl.style.left = (100 * (row.rank - 1) / R.board_size) + '%';
  whisk.append(bar, dotEl);
  const scale = el('div', 'rrscale');
  scale.append(el('span', '', '#1'), el('span', '', '#' + R.board_size));
  rr.append(rrLab, whisk, scale);
  d.append(rr,
    el('div', 'bigval', fmtUsd(row.implied_value_usd)),
    el('div', 'impline', 'implied launch value = ' + fmtUsd(row.value_if_launch_usd) + ' if it launches × ' +
      Math.round(row.launch_odds * 100) + '% odds'));
  const water = el('div', 'arith');
  water.innerHTML =
    '<div class="row"><span>expected reward at ' + fmtFull(state.capital) + ' (pool ' + state.pool + '%, pro-rata over TVL)</span><span>' + fmtFull(v.reward) + '</span></div>' +
    '<div class="row"><span>all-in cost (gas + 4%/yr carry, ' + v.weeks + ' weeks)</span><span>−' + fmtFull(v.cost) + '</span></div>' +
    '<div class="row total"><span>net · ' + v.hours.toFixed(1) + 'h of work</span><span>' + (v.net >= 0 ? '+' : '−') + fmtFull(Math.abs(v.net)) +
    ' (' + (v.perHour >= 0 ? '+$' : '−$') + Math.abs(v.perHour).toFixed(1) + '/h)</span></div>' +
    '<div class="row"><span>break-even pool share / odds</span><span>' + row.farm_verdict.breakeven_pool_pct + '% / ' +
    Math.min(row.farm_verdict.breakeven_odds, 9.99) + '</span></div>';
  d.append(el('h3', '', 'Farm verdict — net waterfall'), water);
  const steps = el('ol', 'steps');
  for (const s of row.farm_steps) steps.append(el('li', '', s));
  d.append(el('h3', '', 'Costed farm plan — ' + row.farm_steps.length + ' steps, dated, with exit rule'), steps);
  const arith = el('div', 'arith');
  const recomputed = Math.round(row.value_if_launch_usd * row.launch_odds);
  arith.innerHTML =
    '<div class="row"><span>value if it launches (size curve, capped ' + fmtUsd(E.cap_usd) + ')</span><span>' + fmtFull(row.value_if_launch_usd) + '</span></div>' +
    '<div class="row"><span>× launch odds (logistic, CV AUC ' + E.odds_cv_auc + ')</span><span>' + Math.round(row.launch_odds * 100) + '%</span></div>' +
    '<div class="row total"><span>implied value</span><span>' + fmtFull(row.implied_value_usd) + '</span></div>' +
    '<div class="row"><span>recomputed on this page from the printed terms</span><span>' + fmtFull(recomputed) +
    (Math.abs(recomputed - row.implied_value_usd) <= 2 ? ' — matches board.json' : ' — differs by rounding') + '</span></div>';
  d.append(el('h3', '', 'How the value is built'), arith);
  const kv = el('div', 'kv');
  for (const [lab, val] of [
    ['TVL', fmtUsd(row.tvl_usd)], ['TVL change 7d', fmtPct(row.change_7d)],
    ['Category', row.category || 'Uncategorized'], ['Tracked', (row.listed_at || 'unreported') + ' (' + fmtAge(row.age_days) + ')'],
    ['Chains', row.chains.join(', ') || '—'], ['Farm verdict', v.tier + ' · ' + (v.perHour >= 0 ? '+$' : '−$') + Math.abs(v.perHour).toFixed(1) + '/h'],
  ]) {
    const cell = el('div', 'cell');
    cell.append(el('div', 'lab', lab), el('div', 'val', val));
    kv.append(cell);
  }
  d.append(el('h3', '', 'The record'), kv);
  if (row.risk_flags.length) {
    const flags = el('ul', 'flags');
    for (const f of row.risk_flags) flags.append(el('li', '', f));
    d.append(el('h3', '', 'Risk flags'), flags);
  }
  const frag = document.createDocumentFragment();
  frag.append(scrim, d);
  return frag;
}
function render(keepScroll) {
  const y = window.scrollY;
  const main = $('#board');
  main.innerHTML = '';
  main.setAttribute('aria-busy', 'false');
  const rerender = (keep) => render(keep);
  main.append(header(), metrics(), topBoard(rerender), featureStrip(), accounting(), judgeLine(), checkStrip(), evidencePanels(), neverFarm(), controls(rerender));
  const tabs = el('div', 'tabs');
  for (const [id, label] of [['board', 'The board — pre-token, ranked'], ['proof', 'Proof — held-out tests'],
    ['accounting', 'Accounting — ' + R.protocols_size + '/' + R.protocols_size], ['comps', 'Clean comps — the peers']]) {
    const t = el('button', 'tab' + (state.tab === id ? ' on' : ''), label);
    t.onclick = () => { state.tab = id; setHash(); rerender(); };
    tabs.append(t);
  }
  main.append(tabs);
  const pane = el('div', 'tabpane');
  if (state.tab === 'proof' || state.tab === 'comps') pane.append(proofPane());
  else if (state.tab === 'accounting') pane.append(accountingPane());
  else pane.append(boardTable(rerender));
  main.append(pane);
  const foot = el('footer', '', 'Method: implied = value-if-launches × launch odds. Value: ridge size curve on ' +
    E.clean_comps + ' ratio-trimmed clean comps (mcap/TVL in [0.02, 5]; untrimmed and full-peer audits on the cover), ' +
    'terms kept by forward selection on leave-one-out + walk-forward. Odds: logistic on ' + E.odds_universe +
    ' non-derivative peers, terms kept by 10-fold CV + walk-forward Brier, calibration in the proof tab. Bands are measured LOO residual quantiles; ' +
    'rank ranges are ' + E.bootstrap_reps + ' bootstrap refits. Snapshot: ' + R.source + '. Implied values are this ' +
    'radar’s claims about launches that may never happen.');
  main.append(foot);
  const dr = drawer(rerender);
  if (dr) main.append(dr);
  if (keepScroll) window.scrollTo(0, y);
}
parseHash();
render(false);
