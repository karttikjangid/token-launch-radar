/* app.js: the Launch Radar page. It recomputes the whole board from the raw snapshot with radar.js,
   checks it against the digest main.ts wrote beside board.json, and renders four views from the URL
   hash: the board (sortable, filterable), one protocol's detail, the model's tests and the ledger. */
(function () {
  'use strict';
  const R = window.RADAR, S = window.SNAPSHOT, B = window.BOARD || {};
  const radar = R.buildRadar(S), usd = R.usd, all = radar.rows;
  const bySlug = new Map(all.map((r) => [r.p.slug, r]));
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const pct = (v) => (v === null || v === undefined ? 'n/a' : (v > 0 ? '+' : '') + v.toFixed(1) + '%');
  const sign = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');
  const ageTxt = (a) => (a === null ? 'n/a' : a < 1 ? Math.round(a * 365.25) + ' d' : a.toFixed(1) + ' yr');
  const money = (v) => (v < 0 ? '−' : '') + usd(Math.abs(v));
  const TIER = { watch: 'Watchlist', early: 'Below floor', offlist: 'Off-list' };
  const GROUPS = [['watch', 'Ranked · watchlist', '#5a49b5'], ['early', 'Ranked · below floor', '#0b7a6b'], ['offlist', 'Ranked · off-list', '#d29a3a'], ['priced', 'Token · priced comp', '#13233c'], ['capless', 'Token · no cap', '#8592a8'], ['out-bridge', 'Aside · bridge', '#d6a196'], ['out-staked', 'Aside · staked/wrapped', '#b8574a'], ['out-exchange', 'Aside · exchange', '#8e2f25'], ['out-versioned', 'Aside · versioned', '#d9c7a8']];
  const count = (g) => radar.groups.filter((x) => x.group === g).length;
  const kept = radar.valueSteps.filter((s) => s.kept).slice(-1)[0], flat = radar.valueSteps[0];
  const oddsLast = radar.oddsSteps.filter((s) => !s.control).slice(-1)[0], oddsBase = radar.oddsSteps[0];
  const boardDigest = R.digest(radar.board), matches = boardDigest === B.digest;

  /* ---------- state lives in the hash, so every view (and every screenshot) is a link ---------- */
  let st = {};
  const read = () => { st = Object.fromEntries(new URLSearchParams(location.hash.slice(1))); };
  const go = (patch) => { const n = { ...st, ...patch }; for (const k in n) if (n[k] === '' || n[k] == null) delete n[k]; location.hash = new URLSearchParams(n).toString(); };
  // The sandbox: deposit, drop share, weeks and an FDV multiple on the launch value. Ranks stay board.json's.
  const plan = () => ({ ...R.PLAN, deposit: +(st.dep || R.PLAN.deposit), share: +(st.share || R.PLAN.share * 100) / 100, weeks: +(st.wk || R.PLAN.weeks), fdv: +(st.fdv || 1) });
  const scen = (r, p) => (p.fdv === 1 ? r : { ...r, implied: r.implied * p.fdv });
  const econ = (r, p) => R.farmEconomics(scen(r, p), p);
  /** The shortlist (★): picked slugs, kept in the hash so a shortlist is a link. */
  const picks = () => (st.pick || '').split(',').filter((s) => bySlug.has(s));

  /* ---------- board ---------- */
  const COLS = [['rank', '#'], ['name', 'Protocol'], ['tvl', 'TVL', 1], ['ch', '7d', 1], ['age', 'No-token age', 1], ['odds', 'Token odds'], ['launch', 'If it launches', 1], ['implied', 'Implied value · P25–P75', 1], ['net', 'Verdict · net of fees'], ['ph', 'Net / hour', 1]];
  const KEY = { rank: (r) => r.rank, name: (r) => r.p.name.toLowerCase(), tvl: (r) => r.p.tvl_usd, ch: (r) => r.p.change_7d ?? -1e9, age: (r) => r.age ?? -1, odds: (r) => r.odds, launch: (r) => r.launch, implied: (r) => r.implied, net: (r) => r.e.net, ph: (r) => r.e.perHour };

  function filtered() {
    const q = (st.q || '').toLowerCase();
    const rows = all.filter((r) => (!st.tier || r.group === st.tier) && (!st.verdict || r.e.verdict === st.verdict) && (!st.cat || r.p.category === st.cat) && (!st.chain || r.p.chains.includes(st.chain)) &&
      (!q || (r.p.name + ' ' + r.p.slug + ' ' + r.p.category + ' ' + r.p.chains.join(' ')).toLowerCase().includes(q)));
    const k = KEY[st.sort || 'rank'], dir = st.dir === 'up' ? 1 : st.dir === 'down' ? -1 : st.sort && st.sort !== 'rank' && st.sort !== 'name' ? -1 : 1;
    return rows.sort((a, b) => (k(a) < k(b) ? -dir : k(a) > k(b) ? dir : a.rank - b.rank));
  }

  const opts = (vals, cur, label) => `<option value="">${label}</option>` + vals.map((v) => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const chips = (key, list) => `<div class="chips">${list.map(([v, l]) => `<button class="chip${(st[key] || '') === v ? ' on' : ''}" data-set="${key}" data-val="${v}">${l}</button>`).join('')}</div>`;
  const tag = (r) => `<span class="tag t-${r.group}">${TIER[r.group]}</span>${r.family ? `<span class="tag t-fam" title="a sibling records a token">family: ${esc(r.family[0])}</span>` : ''}`;
  const verdict = (e) => `<span class="v v-${e.verdict}">${e.verdict.toUpperCase()}</span>`;
  const lo = Math.log10(2e5), hi = Math.log10(2e8), at = (v) => Math.max(0, Math.min(100, ((Math.log10(v) - lo) / (hi - lo)) * 100));
  const bandBar = (r) => `<div class="band" title="P25–P75 ${usd(r.band[0][0])}–${usd(r.band[0][1])}"><i style="left:${at(r.band[0][0])}%;width:${at(r.band[0][1]) - at(r.band[0][0])}%"></i><b style="left:${at(r.implied)}%"></b></div>`;

  function kpis() {
    const farm = all.filter((r) => r.e.verdict === 'farm').length, p = plan(), wl = S.watchlist.filter((s) => bySlug.has(s)).length;
    const k = (h, big, sub) => `<div class="card kpi"><h4>${h}</h4><div class="big">${big}</div><p>${sub}</p></div>`;
    return `<section class="grid g6">${[
      k('Watchlist covered', `${wl} / ${S.watchlist.length}`, `+${count('early')} below the $50M floor, +${count('offlist')} off-list: ${all.length} ranked`),
      k('Every protocol accounted', `${S.protocols.length} / ${radar.groups.length}`, `${all.length} pre-token ranked · ${count('priced') + count('capless')} record a token · ${S.protocols.length - all.length - count('priced') - count('capless')} set aside`),
      k('Value · held-out miss', `×${kept.loo.toFixed(2)}`, `leave-one-out, ${radar.comps.length} priced tokens (flat ×${flat.loo.toFixed(2)}); walk-forward ×${kept.wf.toFixed(2)} (flat ×${flat.wf.toFixed(2)})`),
      k('Token odds · held-out', `AUC ${oddsLast.auc.toFixed(2)}`, `Brier ${oddsLast.brier.toFixed(3)} vs ${oddsBase.brier.toFixed(3)} base rate, five folds over all ${S.protocols.length} protocols`),
      k('Ranges · are they honest', `${Math.round(radar.bands.p50 * 100)}% · ${Math.round(radar.bands.p80 * 100)}%`, `of held-out caps inside the stated 50% (P25–P75) and 80% (P10–P90) bands`),
      k('Worth farming now', `${farm} of ${all.length}`, `FARM at ${usd(p.deposit)}, ${(p.share * 100).toFixed(1)}% drop share, ${p.weeks} weeks: ≥ $${p.farmPerHour}/h net of fees`),
    ].join('')}</section>`;
  }

  /** The held-out record of each value term (median miss factor; kept only if it wins on both tests). */
  const valueTable = () => `<table class="kv"><tr class="sub"><td>Term, added in order</td><td>Leave-one-out</td><td>Walk-forward</td><td></td></tr>
      ${radar.valueSteps.map((s) => `<tr><td>${s.label}</td><td>×${s.loo.toFixed(2)}</td><td>×${s.wf.toFixed(2)}</td><td>${s.control ? (s.beat ? '<span class="v v-skip">beat model</span>' : '<span class="v v-marginal">rejected</span>') : s.kept ? '<span class="v v-farm">kept</span>' : '<span class="v v-skip">not kept</span>'}</td></tr>`).join('')}</table>`;
  /** The held-out record of each odds term (Brier: lower is better; AUC: higher is better). */
  const WEIGHT = ['', 1, 3, 4, 'shrunk']; // which fitted weight each odds step adds (index into odds.w)
  const weightTxt = (i) => (typeof WEIGHT[i] === 'number' ? (radar.odds.w[WEIGHT[i]] >= 0 ? '+' : '') + radar.odds.w[WEIGHT[i]].toFixed(2) : WEIGHT[i]);
  const oddsTable = () => `<table class="kv"><tr class="sub"><td>Term, added in order</td><td>5-fold Brier · AUC</td><td>Walk-forward</td><td>Weight</td></tr>
      ${radar.oddsSteps.map((s, i) => `<tr><td>${s.label}</td><td>${s.brier.toFixed(3)} · ${i ? s.auc.toFixed(2) : '0.50'}</td><td>${s.brierWF.toFixed(3)} · ${i ? s.aucWF.toFixed(2) : '0.50'}</td><td>${s.control ? (s.brier < oddsLast.brier && s.brierWF < oddsLast.brierWF ? '<span class="v v-skip">beat model</span>' : '<span class="v v-marginal">rejected</span>') : weightTxt(i)}</td></tr>`).join('')}</table>`;

  /** The three largest protocols by TVL in the groups `pick` accepts. */
  const largest = (pick) => radar.groups.filter((x) => pick(x.group)).sort((a, b) => b.p.tvl_usd - a.p.tvl_usd).slice(0, 3).map((x) => `${esc(x.p.name)} ${usd(x.p.tvl_usd)}`).join(', ');

  function accounting() {
    const n = S.protocols.length;
    return `<section class="card"><h4>Protocol accounting · all ${n} protocols in exactly one group</h4>
      <div class="bar">${GROUPS.map(([g, , c]) => `<i style="width:${(count(g) / n) * 100}%;background:${c}" title="${g}"></i>`).join('')}</div>
      <div class="legend">${GROUPS.map(([g, l, c]) => `<span><span><i style="background:${c}"></i>${l}</span><b class="num">${count(g)}</b></span>`).join('')}</div>
      <p class="note">Off-list: no token and above the floor, but DefiLlama records a parent; ranked and flagged. Tokens that already trade are never ranked (largest: ${largest((g) => g === 'priced' || g === 'capless')}); the ${count('priced') + count('capless')} recording one are kept apart and ${radar.comps.length} of their caps price the value curve. Set aside by the house rule's own tests: ${largest((g) => g.startsWith('out-'))}.</p></section>`;
  }

  function checks() {
    const ok = (good, text) => `<span class="${good ? '' : 'bad'}">${good ? '✓' : '✗'} ${text}</span>`;
    const ranksOk = radar.board.every((r, i) => r.rank === i + 1 && (i === 0 || r.implied_value_usd <= radar.board[i - 1].implied_value_usd));
    return `<div class="checks">${ok(matches, `this table = board.json: digest ${boardDigest} recomputed in this browser`)}${ok(ranksOk, `ranks 1–${all.length}, values never rise`)}${ok(S.watchlist.every((s) => bySlug.has(s)), `watchlist ${S.watchlist.length}/${S.watchlist.length} on the board`)}${ok(radar.groups.length === S.protocols.length, `ledger ${radar.groups.length}/${S.protocols.length}`)}${ok(all.every((r) => r.steps.length >= 3 && r.steps.every((s) => /Cost: .+ Time: /.test(s))), `${all.length} farm plans, every step costed and timed`)}${ok(all.every((r) => !R.isToken(r.p) && !R.setAsideReason(r.p)), 'no token-trading, bridged, staked or exchange protocol ranked')}</div>`;
  }

  const VIEWS = [['Watchlist to farm', 'tier=watch&verdict=farm&sort=ph'], ['Best net / hour', 'verdict=farm&sort=ph'], ['Biggest launches', 'sort=launch']];

  /** The shortlist, side by side: one column per ★ protocol and a total for farming all of them. */
  function tray() {
    const ps = picks().map((s) => bySlug.get(s));
    if (!ps.length) return '';
    const p = plan(), T = (f) => ps.reduce((s, r) => s + f(r), 0), hrs = T((r) => r.e.hours), net = T((r) => r.e.net);
    const line = (l, f, t) => `<tr><td class="sub">${l}</td>${ps.map((r) => `<td>${f(r)}</td>`).join('')}<td><b>${t}</b></td></tr>`;
    return `<section class="card tray"><h4>Shortlist · ${ps.length} compared side by side · farming all: ${usd(p.deposit * ps.length)} at risk → ${money(net)} net of fees, ${hrs.toFixed(1)} h, ${money(net / hrs)}/h</h4><table class="kv">
      <tr><td></td>${ps.map((r) => `<td><a href="#p=${r.p.slug}"><b>#${r.rank} ${esc(r.p.name)}</b></a> <button class="pin" data-pin="${r.p.slug}">✕</button></td>`).join('')}<td><b>Shortlist</b></td></tr>
      ${line('Implied value · P25–P75', (r) => `${usd(r.implied)} · ${usd(r.band[0][0])}–${usd(r.band[0][1])}`, usd(T((r) => r.implied)))}
      ${line('If it launches × odds', (r) => `${usd(r.launch)} × ${Math.round(r.odds * 100)}%`, '')}
      ${line('TVL · 7d · no-token age', (r) => `${usd(r.p.tvl_usd)} · ${pct(r.p.change_7d)} · ${ageTxt(r.age)}`, usd(T((r) => r.p.tvl_usd)))}
      ${line('Odds-weighted drop − fees', (r) => `${usd(r.e.drop)} − ${usd(r.e.fees)}`, `${usd(T((r) => r.e.drop))} − ${usd(T((r) => r.e.fees))}`)}
      ${line('Verdict · net / hour', (r) => `${verdict(r.e)} ${money(r.e.perHour)}`, `${money(net / hrs)}/h`)}
      ${line('Risk flags', (r) => esc(r.risks.join(', ') || 'none'), `${T((r) => r.risks.length)} flags`)}</table></section>`;
  }

  function boardView() {
    const rows = filtered(), p = plan(), cats = [...new Set(all.map((r) => r.p.category))].sort(), chains = [...new Set(all.flatMap((r) => r.p.chains))].sort();
    const sum = rows.reduce((s, r) => s + r.implied, 0), tvl = rows.reduce((s, r) => s + r.p.tvl_usd, 0);
    const active = ['q', 'tier', 'verdict', 'cat', 'chain'].filter((k) => st[k]);
    const formula = `<p class="formula"><b>Implied value</b> = value if a token launches (TVL on a size curve, ×TVL<sup>${radar.value.beta[1].toFixed(2)}</sup>, fitted on ${radar.comps.length} protocols whose token trades) × <b>token odds</b> (how often peers with the same no-token age, TVL, 7-day growth and category already carry a token, fitted on all ${S.protocols.length}).</p>`;
    // With a filter on, the summary folds to one line so the filtered rows get the screen.
    const summary = active.length
      ? `<p class="formula"><b>Filtered:</b> ${active.map((k) => `${k === 'q' ? 'search' : k} = <b>${esc(TIER[st[k]] || st[k])}</b>`).join(' · ')} · <a href="#v=board">clear filters</a> · ranks stay the full board's; ${formula.replace(/^<p class="formula">|<\/p>$/g, '')}</p>` + checks()
      : kpis() + formula + `<div class="grid g3c">${accounting()}<section class="card"><h4>Value if a token launches · held-out median miss</h4>${valueTable()}<p class="note">A value term stays only if it lowers the miss on both tests; growth and age enter through the odds.</p></section><section class="card"><h4>Token odds · five held-out folds</h4>${oddsTable()}<p class="note">No-token age, TVL and 7-day growth stay at their fitted weights; category stays because it lowers Brier.</p></section></div>` + checks();
    return summary +
      `<div class="controls">
        <label>Search<input type="search" id="q" value="${esc(st.q || '')}" placeholder="name, slug, category, chain…"></label>
        <label>Tier${chips('tier', [['', 'All'], ['watch', 'Watchlist'], ['early', 'Below floor'], ['offlist', 'Off-list']])}</label>
        <label>Verdict${chips('verdict', [['', 'All'], ['farm', 'Farm'], ['marginal', 'Marginal'], ['skip', 'Skip']])}</label>
        <label>Category<select id="cat">${opts(cats, st.cat, 'All categories')}</select></label>
        <label>Chain<select id="chain">${opts(chains, st.chain, 'All chains')}</select></label>
      </div>
      <div class="controls"><label>Saved views<div class="chips">${VIEWS.map(([l, h]) => `<a class="chip${location.hash.slice(1) === h ? ' on' : ''}" href="#${h}">${l}</a>`).join('')}</div></label>
        <span class="sandbox"><b>Sandbox</b>
        <label>Deposit ${usd(p.deposit)}<input type="range" id="dep" min="1000" max="50000" step="1000" value="${p.deposit}"></label>
        <label>Drop share ${(p.share * 100).toFixed(1)}%<input type="range" id="share" min="2" max="15" step="0.5" value="${p.share * 100}"></label>
        <label>Weeks ${p.weeks}<input type="range" id="wk" min="4" max="26" value="${p.weeks}"></label>
        <label>FDV × ${p.fdv}<input type="range" id="fdv" min="0.25" max="4" step="0.25" value="${p.fdv}"></label></span>
      </div>
      <div class="count"><span><b>${rows.length}</b> of ${all.length} rows · ${usd(tvl)} TVL · ${usd(sum)} implied · sorted by ${COLS.find((c) => c[0] === (st.sort || 'rank'))[1].toLowerCase()} · export <button class="chip" id="csv">CSV</button> <button class="chip" id="json">JSON</button></span><span>${p.fdv !== 1 || p.weeks !== R.PLAN.weeks ? `scenario: launch value ×${p.fdv}, ${p.weeks} weeks; verdicts recomputed, ranks stay board.json's` : '★ a row to shortlist and compare it; every view is a link'}</span></div>
      ${tray()}
      <div class="tablewrap"><table><thead><tr>${COLS.map(([k, l, n]) => `<th data-sort="${k}" class="${n ? 'n ' : ''}${(st.sort || 'rank') === k ? 's' + (st.dir === 'up' ? ' up' : '') : ''}">${l}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr data-slug="${r.p.slug}">
        <td class="n"><button class="pin" data-pin="${r.p.slug}">${picks().includes(r.p.slug) ? '★' : '☆'}</button> <b>${r.rank}</b>${r.rankRange ? `<div class="sub">${r.rankRange[0]}–${r.rankRange[1]}</div>` : ''}</td>
        <td><span class="pname">${esc(r.p.name)}</span>${tag(r)}<div class="sub">${esc(r.p.category)} · ${esc(r.gas.chain)}${r.p.chains.length > 1 ? ` +${r.p.chains.length - 1}` : ''}${r.risks.length ? ` · <span class="neg">⚑ ${esc(r.risks[0])}${r.risks.length > 1 ? ` +${r.risks.length - 1}` : ''}</span>` : ''}</div></td>
        <td class="n">${usd(r.p.tvl_usd)}</td><td class="n ${sign(r.p.change_7d)}">${pct(r.p.change_7d)}</td><td class="n">${ageTxt(r.age)}</td>
        <td class="num"><span class="meter"><i style="width:${r.odds * 100}%"></i></span>${Math.round(r.odds * 100)}%</td>
        <td class="n">${usd(r.launch)}</td>
        <td class="n"><b>${usd(r.implied)}</b><div class="sub">${usd(r.band[0][0])}–${usd(r.band[0][1])}</div>${bandBar(r)}</td>
        <td>${verdict(r.e)} <span class="num">${money(r.e.net)}</span><div class="sub">drop ${usd(r.e.drop)} − fees ${usd(r.e.fees)}</div></td>
        <td class="n">${money(r.e.perHour)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  /* ---------- one protocol ---------- */
  /** Why it is on the board, read off its own record, then its risk flags. */
  function evidence(r) {
    const p = r.p, c = (good, t) => `<span class="${good ? '' : 'bad'}">${good ? '✓' : '⚠'} ${t}</span>`;
    return `<div class="checks">${c(p.gecko_id === null && p.symbol === null, 'no gecko_id, no symbol')}${c(!R.setAsideReason(p), `${esc(p.category)}, name unversioned: not a bridge, staked, wrapped or exchange product`)}${c(r.group !== 'offlist', r.group === 'watch' ? 'on the house watchlist' : r.group === 'early' ? `below the ${usd(S.floor_usd)} floor` : 'DefiLlama records a parent')}${c(!r.family, r.family ? `sibling token ${esc(r.family.join(', '))}` : 'no sibling records a token')}${r.risks.map((f) => c(false, esc(f))).join('')}</div>`;
  }
  /** A farm step as board.json writes it ("When: what. Cost: x. Time: y.") split into its when, cost and time chips. */
  function stepHtml(s) {
    const m = s.match(/^([^:]{3,16}): (.*?)\s*Cost: (.*?)\.\s*Time: ([^.]*)\.(.*)$/);
    if (!m) return `<li>${esc(s)}</li>`;
    return `<li><span class="cost w">${esc(m[1])}</span> ${esc(m[2])}${m[5] ? ' ' + esc(m[5].trim()) : ''}<br><span class="cost">cost ${esc(m[3])}</span><span class="cost t">time ${esc(m[4])}</span></li>`;
  }
  /** The snapshot's own record by listing age: the share of protocols that age that record a token. */
  function ageBuckets(r) {
    return [[0, 0.5, '<6 mo'], [0.5, 1, '6–12 mo'], [1, 2, '1–2 yr'], [2, 3, '2–3 yr'], [3, 99, '3+ yr']].map(([lo, hi, l]) => {
      const g = S.protocols.filter((p) => { const a = R.ageYears(p, S.as_of); return a !== null && a >= lo && a < hi; });
      const t = `${l} ${Math.round((g.filter(R.isToken).length / g.length) * 100)}%`;
      return r.age !== null && r.age >= lo && r.age < hi ? `<b>${t} ← here</b>` : t;
    }).join(' · ');
  }

  function scatter(r) {
    const W = 560, H = 210, x0 = 6.5, x1 = 10.6, y0 = 4.5, y1 = 11, X = (v) => 58 + ((v - x0) / (x1 - x0)) * (W - 68), Y = (v) => H - 24 - ((v - y0) / (y1 - y0)) * (H - 34);
    const b = radar.value.beta, f = (x) => b[0] + b[1] * (x - 8), d = 0.674 * radar.sd;
    const band = `${X(x0)},${Y(f(x0) + d)} ${X(x1)},${Y(f(x1) + d)} ${X(x1)},${Y(f(x1) - d)} ${X(x0)},${Y(f(x0) - d)}`;
    const dots = radar.comps.map((p) => `<circle cx="${X(Math.log10(p.tvl_usd)).toFixed(1)}" cy="${Y(Math.log10(p.mcap_usd)).toFixed(1)}" r="2.6" fill="#7d8aa0" opacity=".7"><title>${esc(p.name)}</title></circle>`).join('');
    const tx = Math.log10(r.p.tvl_usd), ax = [7, 8, 9, 10].map((v) => `<text x="${X(v)}" y="${H - 6}" text-anchor="middle">${usd(10 ** v)}</text>`).join('') + [5, 6, 7, 8, 9, 10].map((v) => `<text x="52" y="${Y(v) + 3}" text-anchor="end">${usd(10 ** v)}</text>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="size curve"><polygon points="${band}" fill="#9fd3c6" opacity=".45"/>${dots}<line x1="${X(x0)}" y1="${Y(f(x0))}" x2="${X(x1)}" y2="${Y(f(x1))}" stroke="#0b7a6b" stroke-width="2"/>${ax}
      <circle cx="${X(tx)}" cy="${Y(Math.log10(r.launch))}" r="6" fill="none" stroke="#b42318" stroke-width="2"/><circle cx="${X(tx)}" cy="${Y(Math.log10(r.implied))}" r="4.5" fill="#b42318"/>
      <text x="${X(tx) + 9}" y="${Y(Math.log10(r.launch)) - 4}" style="fill:#b42318">if it launches ${usd(r.launch)}</text><text x="${X(tx) + 9}" y="${Y(Math.log10(r.implied)) + 12}" style="fill:#b42318">implied ${usd(r.implied)}</text></svg>`;
  }

  function detail(r) {
    const p = plan(), e = econ(r, p), steps = R.farmSteps({ ...scen(r, p), econ: e }, p), b = radar.value.beta, x = radar.odds.explain(r.p);
    const logit = (v) => Math.log(v / (1 - v)), pp = (t) => `${t >= 0 ? '+' : '−'}${Math.abs(t).toFixed(2)}`;
    const peers = radar.comps.map((c) => [c, (c.category === r.p.category ? 0 : 1) + Math.abs(Math.log10(c.tvl_usd / r.p.tvl_usd)) / 3]).sort((a, c) => a[1] - c[1]).slice(0, 5).map(([c]) => c);
    const shares = [0.03, p.share, 0.1, 0.15].filter((v, i, a) => a.indexOf(v) === i).sort((u, v) => u - v), deps = [1000, 5000, p.deposit, 30000].filter((v, i, a) => a.indexOf(v) === i).sort((u, v) => u - v);
    const cell = (s, d) => { const q = econ(r, { ...p, share: s, deposit: d }); return `<td class="${s === p.share && d === p.deposit ? 'hi ' : ''}${q.net > 0 ? 'pos' : 'neg'}">${money(q.net)}</td>`; };
    return `<p><a class="back" href="#${new URLSearchParams(Object.entries(st).filter(([k]) => k !== 'p')) || 'v=board'}">← Board</a> <span class="sub">/ ${esc(r.p.name)}</span></p>
    <section class="card hero"><div><div class="mono sub">#${r.rank} of ${all.length} by implied value${r.rankRange ? ` · rank ${r.rankRange[0]}–${r.rankRange[1]} across 200 bootstrap refits` : ''}</div>
      <h1>${esc(r.p.name)} ${tag(r)}</h1><div class="sub">${esc(r.p.category)} · ${r.p.chains.map(esc).join(', ')} · DefiLlama records no token for it, which is not proof it has none</div>
      <div class="facts"><div>TVL<b>${usd(r.p.tvl_usd)}</b></div><div>7-day change<b class="${sign(r.p.change_7d)}">${pct(r.p.change_7d)}</b></div><div>Listed since<b>${r.p.listed_at || 'n/a'}</b></div><div>No-token age<b>${ageTxt(r.age)}</b></div><div>Verdict<b>${verdict(e)}</b></div></div>${evidence(r)}</div>
      <div class="value"><h4>Implied value · a model estimate</h4><div class="big">${usd(r.implied)}</div><p class="note">if a token launches ${usd(r.launch)} × token odds ${Math.round(r.odds * 100)}%<br>P25–P75 ${usd(r.band[0][0])}–${usd(r.band[0][1])} · P10–P90 ${usd(r.band[1][0])}–${usd(r.band[1][1])}<br>${matches ? '✓ recomputed here, equals board.json' : '✗ differs from board.json'}</p></div></section>
    <div class="grid g2" style="margin-top:12px"><div class="grid"><section class="card"><h4>How the figure is made</h4><table class="kv">
      <tr><td>TVL, snapshot ${S.as_of}</td><td>${usd(r.p.tvl_usd)}</td></tr>
      <tr><td>Value at $100M TVL (fitted intercept, ${radar.comps.length} priced tokens)</td><td>${usd(10 ** b[0])}</td></tr>
      <tr><td>Size curve: ×(TVL / $100M)<sup>${b[1].toFixed(2)}</sup></td><td>×${(10 ** (b[1] * (Math.log10(r.p.tvl_usd) - 8))).toFixed(2)}</td></tr>
      <tr class="sum"><td>= Value if a token launches</td><td>${usd(r.launch)}</td></tr>
      <tr><td>Odds, base log-odds</td><td>${pp(x.base)}</td></tr>
      <tr><td>No-token age ${ageTxt(r.age)} (older peers mostly carry one)</td><td>${pp(x.age)}</td></tr>
      <tr><td>Size, TVL ${usd(r.p.tvl_usd)}</td><td>${pp(x.size)}</td></tr>
      <tr><td>7-day growth ${pct(r.p.change_7d)}</td><td>${pp(x.growth)}</td></tr>
      <tr><td>Category: ${esc(r.p.category)} (shrunk)</td><td>${pp(x.category)}</td></tr>
      <tr class="sum"><td>= Token odds (log-odds ${logit(r.odds).toFixed(2)})</td><td>${Math.round(r.odds * 100)}%</td></tr>
      <tr class="sum"><td>= Implied value: ${usd(r.launch)} × ${Math.round(r.odds * 100)}%</td><td>${usd(r.implied)}</td></tr></table>
      <p class="note">Peers that record a token, by time listed: ${ageBuckets(r)}.</p>
      <p class="note">Growth and age failed the value curve's held-out test, so they act through the odds. ${r.family ? `A sibling already records a token (${esc(r.family.join(', '))}): the verdict is capped at MARGINAL.` : r.group === 'offlist' ? 'DefiLlama records a parent protocol for it: the verdict is capped at MARGINAL.' : ''}</p></section>
      <section class="card"><h4>On the size curve · ${radar.comps.length} priced tokens, band = P25–P75</h4>${scatter(r)}</section>
      <section class="card"><h4>Nearest priced peers · what the market pays for protocols like it</h4><table class="kv"><tr class="sub"><td>Token</td><td>TVL</td><td>Market cap</td><td>Cap / TVL</td><td>Held-out miss</td></tr>
      ${peers.map((c) => { const m = radar.loo.get(c.slug); return `<tr><td>${esc(c.name)}<div class="sub">${esc(c.symbol || '')} · ${esc(c.category)}</div></td><td>${usd(c.tvl_usd)}</td><td>${usd(c.mcap_usd)}</td><td>×${(c.mcap_usd / c.tvl_usd).toFixed(2)}</td><td>×${(10 ** Math.abs(m)).toFixed(1)} ${m > 0 ? 'under' : 'over'}</td></tr>`; }).join('')}</table>
      <p class="note">Same category first, then nearest TVL. "Held-out miss": the curve fitted without that token, against its real cap.</p></section></div>
      <div class="grid"><section class="card"><h4>Farm plan · ${steps.length} steps, costed on ${esc(r.gas.chain)}</h4><ol class="steps">${steps.map(stepHtml).join('')}</ol></section>
      <section class="card"><h4>Farm verdict · ${usd(p.deposit)}, ${p.weeks} weeks, ${(p.share * 100).toFixed(1)}% drop share</h4>
      <table class="kv"><tr><td>Your slice of TVL</td><td>${(e.slice * 100).toFixed(4)}%</td></tr><tr><td>Odds-weighted drop: ${usd(r.implied)} × ${(p.share * 100).toFixed(1)}% × slice</td><td>${usd(e.drop)}</td></tr>
      <tr><td>Fees: ${e.txs} transactions on ${esc(r.gas.chain)} at ${usd(r.gas.fee)} + $1 withdrawal</td><td>${usd(e.fees)}</td></tr><tr><td>Hands-on time</td><td>${e.hours.toFixed(1)} h</td></tr>
      <tr class="sum"><td>Net of fees · per hour</td><td>${money(e.net)} · ${money(e.perHour)}/h</td></tr><tr><td>Break-even drop share</td><td>${(e.breakEvenShare * 100).toFixed(2)}%</td></tr></table>
      <h4 style="margin-top:10px">Net by drop share × deposit</h4><table class="sens"><tr class="sub"><td>share \\ deposit</td>${deps.map((d) => `<td>${usd(d)}</td>`).join('')}</tr>${shares.map((s) => `<tr><td class="sub">${(s * 100).toFixed(1)}%</td>${deps.map((d) => cell(s, d)).join('')}</tr>`).join('')}</table>
      <p class="note">FARM: net ≥ $${p.farmPerHour}/h and the drop ≥ 2× fees. MARGINAL: positive but below that. SKIP: fees exceed the drop. Yield the deposit earns meanwhile is left out; it is not risk-free.</p></section></div></div>`;
  }

  /* ---------- model and tests ---------- */
  function modelView() {
    const w = radar.odds.w;
    return `<div class="grid g2"><section class="card"><h3>Value if a token launches</h3>${valueTable()}
      <p class="note">Median held-out miss on ${radar.comps.length} priced tokens; walk-forward fits the first 60% by listing date. Fitted: log10 cap = ${radar.value.beta[0].toFixed(2)} + ${radar.value.beta[1].toFixed(3)} × (log10 TVL − 8). Bands: ${Math.round(radar.bands.p50 * 100)}% of held-out caps inside P25–P75, ${Math.round(radar.bands.p80 * 100)}% inside P10–P90.</p></section>
      <section class="card"><h3>Token odds</h3>${oddsTable()}
      <p class="note">Logistic fit on all ${S.protocols.length} protocols: age ${w[1].toFixed(2)} per year, size ${w[3].toFixed(2)} per 10× TVL, growth ${w[4].toFixed(2)} per +10%, category shrunk (λ = 4). The peers' record, not a launch forecast.</p></section></div>
      <section class="card" style="margin-top:12px"><h3>Assumptions</h3><p>Defaults: ${usd(R.PLAN.deposit)}, ${R.PLAN.weeks} weeks, ${(R.PLAN.share * 100).toFixed(1)}% of launch value dropped pro-rata to TVL. Fees per transaction: radar.js GAS. Not modelled: launch timing, allocations, unlocks, points programs the snapshot cannot see.</p></section>`;
  }

  /* ---------- the ledger: every protocol, ranked or not ---------- */
  function ledger() {
    const g = st.g || '', q = (st.q || '').toLowerCase();
    const rows = radar.groups.filter((x) => (!g || x.group === g) && (!q || (x.p.name + ' ' + x.p.slug).toLowerCase().includes(q))).sort((a, b) => b.p.tvl_usd - a.p.tvl_usd);
    return `<div class="controls"><label>Search<input type="search" id="q" value="${esc(st.q || '')}"></label><label>Group${chips('g', [['', 'All'], ...GROUPS.map(([k, l]) => [k, l.replace(/^.*· /, '')])])}</label><div class="count"><b>${rows.length}</b> of ${S.protocols.length}</div></div>
      <div class="tablewrap"><table><thead><tr><th>Protocol</th><th>Group</th><th>Category</th><th class="n">TVL</th><th class="n">7d</th><th>Token</th><th class="n">Market cap</th></tr></thead><tbody>${rows.slice(0, 400).map(({ p, group }) => `<tr data-slug="${bySlug.has(p.slug) ? p.slug : ''}"><td class="pname">${esc(p.name)}</td><td class="sub">${GROUPS.find((x) => x[0] === group)[1]}</td><td class="sub">${esc(p.category)}</td><td class="n">${usd(p.tvl_usd)}</td><td class="n ${sign(p.change_7d)}">${pct(p.change_7d)}</td><td class="mono">${esc(p.symbol || '')}</td><td class="n">${p.mcap_usd ? usd(p.mcap_usd) : ''}</td></tr>`).join('')}</tbody></table></div>`;
  }

  /** Export the rows on screen, filters and sort applied, as CSV or JSON. */
  function save(kind) {
    const rows = filtered(), cols = ['rank', 'slug', 'name', 'tier', 'category', 'tvl_usd', 'change_7d', 'token_odds', 'value_if_launch_usd', 'implied_value_usd', 'verdict'];
    const board = rows.map((r) => ({ ...radar.board[r.rank - 1], verdict: r.e.verdict }));
    const text = kind === 'csv' ? [cols.join(','), ...board.map((b) => cols.map((c) => JSON.stringify(b[c] ?? '')).join(','))].join('\n') : JSON.stringify({ model: radar.model, digest: boardDigest, rows: board }, null, 1);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: kind === 'csv' ? 'text/csv' : 'application/json' }));
    a.download = `launch-radar.${kind}`; a.click();
  }

  /* ---------- wiring ---------- */
  function render() {
    read();
    const p = plan(); all.forEach((r) => { r.e = econ(r, p); });
    const v = st.p && bySlug.has(st.p) ? 'detail' : st.v || 'board';
    document.getElementById('meta').innerHTML = `DefiLlama snapshot <b>${S.as_of}</b> · ${S.protocols.length} protocols ≥ $5M TVL · watchlist floor ${usd(S.floor_usd)}<br>model <b>${radar.model}</b> · ${matches ? 'recomputed in this browser ✓' : 'recompute differs from board.json'}`;
    document.getElementById('tabs').innerHTML = [['board', 'Board'], ['model', 'Model & tests'], ['ledger', `Ledger · all ${S.protocols.length}`]].map(([k, l]) => `<a href="#v=${k}" class="${v === k ? 'on' : ''}">${l}</a>`).join('') + (v === 'detail' ? `<a class="on" href="#p=${st.p}">${esc(bySlug.get(st.p).p.name)}</a>` : '');
    const app = document.getElementById('app');
    app.innerHTML = v === 'detail' ? detail(bySlug.get(st.p)) : v === 'model' ? modelView() : v === 'ledger' ? ledger() : boardView();
    app.querySelectorAll('[data-set]').forEach((b) => (b.onclick = () => go({ [b.dataset.set]: b.dataset.val })));
    app.querySelectorAll('th[data-sort]').forEach((th) => (th.onclick = () => go({ sort: th.dataset.sort, dir: st.sort === th.dataset.sort && st.dir !== 'up' ? 'up' : '' })));
    app.querySelectorAll('tr[data-slug]').forEach((tr) => tr.dataset.slug && (tr.onclick = () => go({ p: tr.dataset.slug })));
    for (const id of ['cat', 'chain']) { const el = document.getElementById(id); if (el) el.onchange = () => go({ [id]: el.value }); }
    app.querySelectorAll('[data-pin]').forEach((b) => (b.onclick = (ev) => { ev.stopPropagation(); const s = picks(), i = s.indexOf(b.dataset.pin); if (i < 0) s.push(b.dataset.pin); else s.splice(i, 1); go({ pick: s.join(',') }); }));
    for (const id of ['dep', 'share', 'wk', 'fdv']) { const el = document.getElementById(id); if (el) el.onchange = () => go({ [id]: el.value }); }
    const q = document.getElementById('q'); if (q) q.onchange = () => go({ q: q.value });
    for (const kind of ['csv', 'json']) { const b = document.getElementById(kind); if (b) b.onclick = () => save(kind); }
    if (v === 'detail') window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', render);
  render();
})();
