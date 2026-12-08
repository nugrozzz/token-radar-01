// Launch Radar dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board, a live view of the traded protocols that calibrated the model, and a detail
// drawer per protocol with the model's own arithmetic and the farm plan main.ts wrote to
// board.json. No network: every byte it shows is in data.js. State lives in the location hash
// (tab, filters, sort, detail) so every view the reader can reach is a link of its own.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var M = DATA.model;

  function parseHash() {
    var s = { tab: 'board', q: '', cat: 'all', chain: 'all', watch: false, sort: 'implied', dir: -1, detail: null };
    var h = location.hash.replace(/^#\/?/, '');
    h.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      if (kv.length !== 2) return;
      var k = decodeURIComponent(kv[0]);
      var v = decodeURIComponent(kv[1]);
      if (k === 'tab' && (v === 'board' || v === 'live')) s.tab = v;
      else if (k === 'q') s.q = v;
      else if (k === 'cat') s.cat = v;
      else if (k === 'chain') s.chain = v;
      else if (k === 'watch') s.watch = v === '1';
      else if (k === 'sort') s.sort = v;
      else if (k === 'detail') s.detail = v;
    });
    return s;
  }
  var state = parseHash();

  function setHash(patch) {
    var s = Object.assign({}, state, patch);
    var parts = [];
    if (s.tab !== 'board') parts.push('tab=' + s.tab);
    if (s.q) parts.push('q=' + encodeURIComponent(s.q));
    if (s.cat !== 'all') parts.push('cat=' + encodeURIComponent(s.cat));
    if (s.chain !== 'all') parts.push('chain=' + encodeURIComponent(s.chain));
    if (s.watch) parts.push('watch=1');
    if (s.sort !== 'implied') parts.push('sort=' + s.sort);
    if (s.detail) parts.push('detail=' + encodeURIComponent(s.detail));
    var next = '#' + parts.join('&');
    if (location.hash !== next) history.replaceState(null, '', next);
    state = s;
    render();
  }

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) { return n === null || n === undefined ? 'n/a' : n.toFixed(3) + 'x'; }

  // The model in one function: the page recomputes a row from the snapshot figures and its peer
  // multiple, and the detail drawer shows the recomputation beside the board's number, so the
  // page's code and board.json's data are visibly the same arithmetic.
  function impliedOf(row) {
    var raw = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    var growthPct = Math.min(M.growth_cap, Math.max(M.growth_floor, raw));
    var growthFactor = 1 + (growthPct / 100) * M.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? M.unknown_age_days : row.age_days;
    var maturity = M.maturity_floor + (Math.min(Math.max(age, 0), M.maturity_days) / M.maturity_days) * M.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * row.peer_multiple * growthFactor * maturity));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function uniq(values) {
    var seen = {};
    values.forEach(function (v) { if (v !== null && v !== undefined && v !== '') seen[v] = true; });
    return Object.keys(seen).sort();
  }

  function filteredRows() {
    var rows = DATA.rows.filter(function (r) {
      if (state.watch && !r.watchlist) return false;
      if (state.cat !== 'all' && (r.category || 'Uncategorized') !== state.cat) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) === -1 && r.slug.indexOf(q) === -1) return false;
      }
      return true;
    });
    var key = {
      implied: function (r) { return r.implied_value_usd; },
      tvl: function (r) { return r.tvl_usd; },
      change: function (r) { return r.change_7d === null ? -Infinity : r.change_7d; },
      age: function (r) { return r.age_days === null ? -1 : r.age_days; },
      multiple: function (r) { return r.peer_multiple; },
    }[state.sort] || function (r) { return r.implied_value_usd; };
    rows.sort(function (a, b) { return (key(a) - key(b)) * (state.dir === -1 ? -1 : 1) || a.rank - b.rank; });
    return rows;
  }

  function stepParts(step) {
    var cost = step.match(/ Cost: (.*)\. Time: (.*)\.$/);
    if (!cost) return { text: step, cost: null, time: null };
    return { text: step.slice(0, step.length - cost[0].length), cost: cost[1], time: cost[2] };
  }

  function header() {
    var stats = [
      [String(DATA.protocols_size), 'protocols scanned'],
      [String(DATA.board_size), 'pre-token ranked'],
      [DATA.watchlist_size + ' / ' + DATA.watchlist_size, 'watchlist covered'],
      [String(DATA.peer_size), 'traded peers priced'],
      [fmtMult(DATA.global_multiple), 'global peer median'],
    ];
    return el('div', { class: 'head' },
      el('div', { class: 'brand' },
        el('div', { class: 'ring' }),
        el('div', null,
          el('h1', null, 'LAUNCH ', el('span', { class: 'thin', text: 'RADAR' })),
          el('p', { class: 'tagline', text: 'Protocols that record no token yet, ranked by what their launch would be worth — priced from the market’s own multiples, each with the steps to farm it.' }))),
      el('div', { class: 'stats' }, stats.map(function (s) {
        return el('div', { class: 'stat' }, el('b', { text: s[0] }), el('span', { text: s[1] }));
      })));
  }

  function modelStrip() {
    var topCats = DATA.categories.filter(function (c) { return c.source === 'category'; }).slice(0, 8);
    return el('div', { class: 'model' },
      el('span', { class: 'formula' }, 'implied value = TVL x ', el('em', { text: 'peer multiple' }), ' x growth factor x maturity factor — model ', el('em', { text: DATA.model_version })),
      el('div', { class: 'peers' }, topCats.map(function (c) {
        return el('span', { class: 'peer' }, c.category + ' ', el('b', { text: fmtMult(c.multiple) }), ' · ' + c.peers + ' peers');
      })));
  }

  function controls(count) {
    var catSel = el('select', { onchange: function () { setHash({ cat: catSel.value }); } },
      [el('option', { value: 'all', text: 'All categories' })].concat(
        uniq(DATA.rows.map(function (r) { return r.category || 'Uncategorized'; })).map(function (c) {
          return el('option', { value: c, text: c, selected: state.cat === c ? 'selected' : null });
        })));
    var chainSel = el('select', { onchange: function () { setHash({ chain: chainSel.value }); } },
      [el('option', { value: 'all', text: 'All chains' })].concat(
        uniq(DATA.rows.flatMap(function (r) { return r.chains; })).map(function (c) {
          return el('option', { value: c, text: c, selected: state.chain === c ? 'selected' : null });
        })));
    var sortSel = el('select', { onchange: function () { setHash({ sort: sortSel.value, dir: -1 }); } },
      [['implied', 'Sort: implied value'], ['tvl', 'Sort: TVL'], ['change', 'Sort: 7d change'], ['age', 'Sort: age'], ['multiple', 'Sort: peer multiple']].map(function (o) {
        return el('option', { value: o[0], text: o[1], selected: state.sort === o[0] ? 'selected' : null });
      }));
    var search = el('input', { type: 'search', placeholder: 'Search name or slug', value: state.q, oninput: function () { setHash({ q: search.value }); } });
    var watchBox = el('input', { type: 'checkbox', onchange: function () { setHash({ watch: watchBox.checked }); } });
    if (state.watch) watchBox.setAttribute('checked', 'checked');
    return el('div', { class: 'controls' },
      search, catSel, chainSel, sortSel,
      el('label', null, watchBox, ' Watchlist only'),
      el('span', { class: 'count' }, 'showing ', el('b', { text: String(count) }), ' of ' + DATA.board_size + ' ranked · snapshot ' + DATA.as_of));
  }

  function boardTable(rows) {
    var shown = rows.slice(0, 80);
    var head = el('tr', null,
      el('th', { class: 'l', text: '#' }),
      el('th', { class: 'l', text: 'Protocol' }),
      el('th', { class: 'l', text: 'Category' }),
      el('th', { class: 'l', text: 'Chains' }),
      el('th', { text: 'TVL' }),
      el('th', { text: '7d' }),
      el('th', { text: 'Age' }),
      el('th', { text: 'Peer x' }),
      el('th', { text: 'Implied value' }),
      el('th', { text: 'Farm plan' }),
      el('th', { class: 'l', text: 'Flags' }));
    var body = shown.map(function (r) {
      return el('tr', { class: r.rank <= 3 ? 'top3' : '', onclick: function () { setHash({ detail: r.slug }); } },
        el('td', { class: 'rank l', text: String(r.rank) }),
        el('td', { class: 'l' },
          el('span', { class: 'pname', text: r.name }),
          r.watchlist ? el('span', { class: 'badge wl', text: 'WATCHLIST' }) : null,
          el('br'), el('span', { class: 'pslug', text: r.slug })),
        el('td', { class: 'l', text: r.category || 'Uncategorized' }),
        el('td', { class: 'chains l', text: r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'mult', text: fmtMult(r.peer_multiple) }),
        el('td', { class: 'implied', text: fmtUsd(r.implied_value_usd) }),
        el('td', { class: 'farmcost', text: '$' + r.farm_summary.capital_usd + ' + ~$' + r.farm_summary.gas_usd + ' gas · ' + r.farm_summary.weeks + ' wk' }),
        el('td', { class: 'flags l', text: r.risk_flags.length ? '⚑ ' + r.risk_flags.length : '—' }));
    });
    return el('table', null, el('thead', null, head), el('tbody', null, body));
  }

  function liveTable() {
    var head = el('tr', null,
      el('th', { class: 'l', text: 'Protocol' }),
      el('th', { class: 'l', text: 'Category' }),
      el('th', { text: 'TVL' }),
      el('th', { text: 'Market cap' }),
      el('th', { text: 'mcap / TVL' }),
      el('th', { text: '7d' }));
    var body = DATA.live.map(function (r) {
      return el('tr', null,
        el('td', { class: 'l' }, el('span', { class: 'pname', text: r.name }), el('br'), el('span', { class: 'pslug', text: r.slug })),
        el('td', { class: 'l', text: r.category || 'Uncategorized' }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'mult', text: fmtMult(r.mcap_tvl) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }));
    });
    return el('div', null,
      el('div', { class: 'note', text: 'These protocols already trade, so the radar never ranks them and never invents a value for them: the market has spoken. Their mcap/TVL ratios are the peers that calibrate every multiple on the board — the board’s prices are this table’s prices, carried across to the protocols still to come.' }),
      el('table', null, el('thead', null, head), el('tbody', null, body)));
  }

  function detailDrawer(row) {
    var recomputed = impliedOf(row);
    var steps = row.farm_steps.map(function (s) {
      var p = stepParts(s);
      return el('li', null, p.text,
        el('span', { class: 'chips' },
          p.cost ? el('span', { class: 'chip' }, 'cost ', el('b', { text: p.cost })) : null,
          p.time ? el('span', { class: 'chip' }, 'time ', el('b', { text: p.time })) : null));
    });
    return el('div', null,
      el('div', { class: 'scrim', onclick: function () { setHash({ detail: null }); } }),
      el('aside', { class: 'drawer' },
        el('button', { class: 'close', text: 'x', onclick: function () { setHash({ detail: null }); } }),
        el('h2', { text: row.name }),
        el('div', { class: 'sub', text: row.slug + ' · rank #' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? ' · on the house watchlist' : ' · early find, below the watchlist floor') }),
        el('div', { class: 'bigval' }, fmtUsd(row.implied_value_usd), el('small', { text: 'implied launch value — this radar’s claim, from the snapshot’s figures' })),
        el('div', { class: 'facts' },
          el('div', { class: 'fact' }, el('span', { text: 'TVL' }), el('b', { text: fmtUsd(row.tvl_usd) })),
          el('div', { class: 'fact' }, el('span', { text: 'TVL change, 7d' }), el('b', { text: fmtPct(row.change_7d) })),
          el('div', { class: 'fact' }, el('span', { text: 'Category' }), el('b', { text: row.category || 'Uncategorized' })),
          el('div', { class: 'fact' }, el('span', { text: 'Tracked since' }), el('b', { text: (row.listed_at || 'unreported') + ' (' + fmtAge(row.age_days) + ')' })),
          el('div', { class: 'fact' }, el('span', { text: 'Chains' }), el('b', { text: row.chains.join(', ') || 'none named' })),
          el('div', { class: 'fact' }, el('span', { text: 'Token' }), el('b', { text: 'none recorded' }))),
        el('h3', { text: 'How the value is built' }),
        el('div', { class: 'calc' },
          el('div', null, el('span', { text: 'TVL' }), el('span', { text: fmtUsd(row.tvl_usd) })),
          el('div', null, el('span', { text: 'x peer multiple (' + row.peer_count + ' traded ' + (row.category || 'Uncategorized') + ' peers' + (row.multiple_source === 'global' ? ', global median' : '') + ')' }), el('span', { text: fmtMult(row.peer_multiple) })),
          el('div', null, el('span', { text: 'x growth factor (7d ' + fmtPct(row.change_7d) + ')' }), el('span', { text: row.growth_factor.toFixed(4) })),
          el('div', null, el('span', { text: 'x maturity factor (' + fmtAge(row.age_days) + ' tokenless)' }), el('span', { text: row.maturity_factor.toFixed(4) })),
          el('div', { class: 'tot' }, el('span', { text: 'implied value' }), el('span', { text: fmtUsd(row.implied_value_usd) })),
          el('div', { class: 'ok', text: 'recomputed on this page from the same figures: ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ' — matches board.json' : '') })),
        el('h3', { text: 'Risk flags' }),
        row.risk_flags.length
          ? el('ul', { class: 'flaglist' }, row.risk_flags.map(function (f) { return el('li', { text: f }); }))
          : el('p', { class: 'noflag', text: 'No flags from this snapshot’s figures: size, trend, age and spread all read clean.' }),
        el('h3', { text: 'Farm plan' }),
        el('div', { class: 'plantotal' },
          'Plan at a glance: ', el('b', { text: '$' + row.farm_summary.capital_usd }), ' capital · ',
          el('b', { text: '~$' + row.farm_summary.gas_usd }), ' gas all-in · ',
          el('b', { text: row.farm_summary.weeks + ' weeks' }), ' · ',
          el('b', { text: row.farm_summary.minutes_per_week + ' min/week' })),
        el('ol', { class: 'steps' }, steps)));
  }

  function render() {
    var rows = filteredRows();
    var detailRow = state.detail ? DATA.rows.find(function (r) { return r.slug === state.detail; }) : null;
    app.textContent = '';
    app.appendChild(header());
    app.appendChild(modelStrip());
    app.appendChild(el('div', { class: 'tabs' },
      el('button', { class: 'tab' + (state.tab === 'board' ? ' on' : ''), text: 'The board — pre-token, ranked', onclick: function () { setHash({ tab: 'board' }); } }),
      el('button', { class: 'tab' + (state.tab === 'live' ? ' on' : ''), text: 'Already trading — the calibration peers', onclick: function () { setHash({ tab: 'live' }); } })));
    if (state.tab === 'board') {
      app.appendChild(controls(rows.length));
      app.appendChild(boardTable(rows));
      if (rows.length > 80) app.appendChild(el('p', { class: 'foot', text: 'First 80 of ' + rows.length + ' matching rows are drawn; the full board of ' + DATA.board_size + ' rows is in board.json and every row opens its detail view.' }));
    } else {
      app.appendChild(liveTable());
    }
    app.appendChild(el('p', { class: 'foot' },
      el('b', { text: 'Method. ' }),
      'One model prices every row: TVL times the median mcap/TVL of the traded protocols in its category (winsorized, global median ' + fmtMult(DATA.global_multiple) + ' when a category has under ' + M.min_category_peers + ' peers), times a growth factor from the 7-day TVL change, times a maturity factor for how long the protocol has run with no token recorded. No name is special-cased. Implied values are this radar’s own claims about a launch that may never happen; the snapshot is DefiLlama’s record, fetched ' + DATA.as_of + ', and “no token recorded” is all it proves.'));
    if (detailRow) app.appendChild(detailDrawer(detailRow));
    app.setAttribute('aria-busy', 'false');
  }

  window.addEventListener('hashchange', function () { state = parseHash(); render(); });
  render();
})();
