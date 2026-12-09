/* radar.js: the Launch Radar engine. main.ts runs it in Node to write board.json; the page runs it again
   on the raw snapshot (data.js). No hardcoded names: every number comes from the snapshot's own fields.
   Deterministic (no clock, seeded bootstrap), so both runtimes print the same board. */
(function (root) {
  'use strict';
  const MODEL = 'radar-v1';
  const OUT_CATEGORY = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
  const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  const WRAPPED = /\b(wrapped|staked|staking)\b/i;
  const EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/;
  const DAY = 864e5, YEAR = 365.25;

  /** Plan defaults: the page's sliders move them, board.json uses these. */
  const PLAN = { deposit: 10000, share: 0.075, weeks: 12, farmPerHour: 20, tbill: 0.04 };
  /** Fee per transaction on each chain, USD (typical, Nov 2026); unknown chains pay 0.10. */
  const GAS = { Ethereum: 2.5, Bitcoin: 1.5, Tron: 1, Binance: 0.05, Solana: 0.01, Sui: 0.01, Algorand: 0.002, Stellar: 0.001, Ripple: 0.001, Monad: 0.02, Base: 0.04, Arbitrum: 0.05, Optimism: 0.05, Ink: 0.03, Unichain: 0.03, Polygon: 0.02, Avalanche: 0.05, Plasma: 0.01, Flare: 0.01, Mezo: 0.05, Berachain: 0.03 };

  const isToken = (p) => p.gecko_id !== null || p.symbol !== null;
  const ageYears = (p, asOf) => (p.listed_at ? (Date.parse(asOf) - Date.parse(p.listed_at)) / DAY / YEAR : null);
  const clip = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lg = (v) => Math.log10(v);
  const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const quantile = (a, q) => { const s = [...a].sort((x, y) => x - y), i = (s.length - 1) * q, f = Math.floor(i); return s[f] + (s[Math.min(f + 1, s.length - 1)] - s[f]) * (i - f); };

  /** Why the house rule (or this radar) sets a no-token protocol aside, or null when it may be ranked. */
  function setAsideReason(p) {
    if (OUT_CATEGORY.includes(p.category)) return p.category === 'CEX' ? 'exchange' : /Bridge/.test(p.category) ? 'bridge' : 'staked';
    if (VERSIONED.test(p.name)) return 'versioned';
    if (WRAPPED.test(p.name)) return 'staked';
    if (EXCHANGE.test(p.name)) return 'exchange';
    return null;
  }

  /** Every protocol in exactly one group: the ranked pre-token rows, the live tokens, the set-asides. */
  function classify(snap) {
    const watch = new Set(snap.watchlist);
    return snap.protocols.map((p) => {
      let group;
      if (isToken(p)) group = p.mcap_usd > 0 ? 'priced' : 'capless';
      else if (watch.has(p.slug)) group = 'watch';
      else { const r = setAsideReason(p); group = r ? 'out-' + r : p.tvl_usd >= snap.floor_usd ? 'offlist' : 'early'; }
      return { p, group };
    });
  }

  /** A ranked protocol whose name family already trades (same first word as a token-recording protocol). */
  function familyTokens(snap) {
    const head = (n) => n.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/)[0];
    const fam = new Map();
    for (const p of snap.protocols) if (isToken(p) && head(p.name).length >= 3) {
      const k = head(p.name); if (!fam.has(k)) fam.set(k, []); fam.get(k).push(p.symbol || p.name);
    }
    return (p) => fam.get(head(p.name)) || null;
  }

  /** Solve A x = b by Gaussian elimination with partial pivoting (A is small and symmetric). */
  function solve(A, b) {
    const n = b.length, M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      [M[c], M[piv]] = [M[piv], M[c]];
      const d = M[c][c] || 1e-12;
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / d; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / (r[i] || 1e-12));
  }

  /* ---------- Value if a token launches: a size curve fitted on the snapshot's priced tokens ---------- */

  /** Features of one protocol for the value model: intercept, size (log10 TVL around $100M), and the tested extras. */
  function valueX(p, asOf, terms) {
    const x = [1];
    if (terms.size) x.push(lg(p.tvl_usd) - 8);
    if (terms.growth) x.push(clip(p.change_7d ?? 0, -30, 30) / 10);
    if (terms.age) x.push(clip(ageYears(p, asOf) ?? 2, 0, 6) - 2);
    if (terms.placebo) x.push(clip(terms.placebo.get(p.slug) ?? 0, -30, 30) / 10);
    return x;
  }

  /** Placebo control: each protocol gets the 7-day growth of the protocol seven places after it by slug. */
  function placeboGrowth(protocols) {
    const s = [...protocols].sort((a, b) => (a.slug < b.slug ? -1 : 1));
    return new Map(s.map((p, i) => [p.slug, s[(i + 7) % s.length].change_7d]));
  }

  /** Fit log10(mcap) on the chosen terms by least squares, with a category effect shrunk toward zero by
      `lambda` pseudo-observations (backfitting, 25 rounds). Returns the fitted model. */
  function fitValue(comps, asOf, terms, lambda) {
    const X = comps.map((p) => valueX(p, asOf, terms)), y = comps.map((p) => lg(p.mcap_usd));
    const k = X[0].length, u = new Map();
    let beta = new Array(k).fill(0);
    for (let round = 0; round < (terms.category ? 25 : 1); round++) {
      const A = Array.from({ length: k }, () => new Array(k).fill(0)), b = new Array(k).fill(0);
      comps.forEach((p, i) => { const t = y[i] - (u.get(p.category) || 0); for (let a = 0; a < k; a++) { b[a] += X[i][a] * t; for (let c = 0; c < k; c++) A[a][c] += X[i][a] * X[i][c]; } });
      for (let a = 1; a < k; a++) A[a][a] += 1e-6;
      beta = solve(A, b);
      if (!terms.category) break;
      const sum = new Map(), cnt = new Map();
      comps.forEach((p, i) => { const r = y[i] - X[i].reduce((s, v, j) => s + v * beta[j], 0); sum.set(p.category, (sum.get(p.category) || 0) + r); cnt.set(p.category, (cnt.get(p.category) || 0) + 1); });
      for (const [c, s] of sum) u.set(c, s / (cnt.get(c) + lambda));
    }
    return { terms, beta, cat: u, predict: (p) => valueX(p, asOf, terms).reduce((s, v, j) => s + v * beta[j], 0) + (terms.category ? u.get(p.category) || 0 : 0) };
  }

  /** Held-out test of a value model: leave-one-out and walk-forward (tokens listed earlier price those listed later). */
  function testValue(comps, asOf, terms, lambda) {
    const loo = comps.map((p, i) => { const m = fitValue(comps.filter((_, j) => j !== i), asOf, terms, lambda); return lg(p.mcap_usd) - m.predict(p); });
    const dated = comps.filter((p) => p.listed_at).sort((a, b) => (a.listed_at < b.listed_at ? -1 : a.listed_at > b.listed_at ? 1 : a.slug < b.slug ? -1 : 1));
    const cut = Math.floor(dated.length * 0.6), m = fitValue(dated.slice(0, cut), asOf, terms, lambda);
    const wf = dated.slice(cut).map((p) => lg(p.mcap_usd) - m.predict(p));
    return { loo: 10 ** median(loo.map(Math.abs)), wf: 10 ** median(wf.map(Math.abs)), resid: loo };
  }

  /* ---------- Launch odds: how often peers with the same record already carry a token ---------- */

  const ODDS_TERMS = ['age', 'size', 'growth', 'category'];
  /** Features for the odds model: intercept, no-token age (years, capped at 6; missing dates flagged), size, 7-day growth, the placebo. */
  function oddsX(p, asOf, cats, placebo, family) {
    const a = ageYears(p, asOf);
    const x = [1, a === null ? 0 : clip(a, 0, 6) - 2, a === null ? 1 : 0, lg(p.tvl_usd) - 8, clip(p.change_7d ?? 0, -30, 30) / 10, family && family.get(p.slug) ? 1 : 0, placebo ? clip(placebo.get(p.slug) ?? 0, -30, 30) / 10 : 0];
    for (const c of cats) x.push(p.category === c ? 1 : 0);
    return x;
  }

  /** Penalised logistic regression by Newton's method (12 steps). `use` switches terms off; categories carry an L2 penalty `lambda`. */
  function fitOdds(rows, asOf, use, lambda) {
    const cats = use.category ? [...new Set(rows.map((p) => p.category || '-'))].sort() : [];
    const mask = [1, use.age ? 1 : 0, use.age ? 1 : 0, use.size ? 1 : 0, use.growth ? 1 : 0, use.family ? 1 : 0, use.placebo ? 1 : 0, ...cats.map(() => 1)];
    const feats = (p) => oddsX({ ...p, category: p.category || '-' }, asOf, cats, use.placebo, use.family).map((v, j) => v * mask[j]);
    const X = rows.map(feats);
    const y = rows.map((p) => (isToken(p) ? 1 : 0)), k = X[0].length;
    let w = new Array(k).fill(0);
    for (let it = 0; it < 12; it++) {
      const H = Array.from({ length: k }, () => new Array(k).fill(0)), g = new Array(k).fill(0);
      X.forEach((x, i) => {
        const pr = 1 / (1 + Math.exp(-x.reduce((s, v, j) => s + v * w[j], 0))), wt = pr * (1 - pr);
        for (let a = 0; a < k; a++) { if (!x[a]) continue; g[a] += (y[i] - pr) * x[a]; for (let c = 0; c < k; c++) if (x[c]) H[a][c] += wt * x[a] * x[c]; }
      });
      for (let a = 0; a < k; a++) { const pen = a >= 7 ? lambda : 0.01; g[a] -= pen * w[a]; H[a][a] += pen; }
      const step = solve(H, g); w = w.map((v, j) => v + step[j]);
    }
    const terms = (p) => feats(p).map((v, j) => v * w[j]);
    /** Each term's push on the log-odds (age includes its missing-date flag). */
    const explain = (p) => { const t = terms(p); return { base: t[0], age: t[1] + t[2], size: t[3], growth: t[4], family: t[5], category: t.slice(7).reduce((s, v) => s + v, 0) }; };
    return { use, w, cats, explain, predict: (p) => 1 / (1 + Math.exp(-terms(p).reduce((s, v) => s + v, 0))) };
  }

  /** Area under the ROC curve: the chance a token-recording protocol scores above one with none. */
  function auc(ps, ys) {
    const idx = ps.map((p, i) => [p, ys[i]]).sort((a, b) => a[0] - b[0]);
    let rank = 0, pos = 0, sum = 0;
    for (const [, y] of idx) { rank++; if (y) { pos++; sum += rank; } }
    const neg = ys.length - pos; return (sum - (pos * (pos + 1)) / 2) / (pos * neg);
  }

  /** Five-fold held-out test of an odds model (folds by slug order), scored by Brier and AUC. */
  function testOdds(rows, asOf, use, lambda) {
    const ps = new Array(rows.length);
    for (let f = 0; f < 5; f++) {
      const m = fitOdds(rows.filter((_, i) => i % 5 !== f), asOf, use, lambda);
      rows.forEach((p, i) => { if (i % 5 === f) ps[i] = m.predict(p); });
    }
    const ys = rows.map((p) => (isToken(p) ? 1 : 0));
    // Walk-forward: fit on the 60% listed earliest (undated ones count as oldest), score the 40% listed since.
    const byDate = [...rows].sort((a, b) => ((a.listed_at || '') < (b.listed_at || '') ? -1 : (a.listed_at || '') > (b.listed_at || '') ? 1 : a.slug < b.slug ? -1 : 1));
    const cut = Math.floor(byDate.length * 0.6), m = fitOdds(byDate.slice(0, cut), asOf, use, lambda), later = byDate.slice(cut);
    const pw = later.map((p) => m.predict(p)), yw = later.map((p) => (isToken(p) ? 1 : 0));
    const brier = (p, y) => p.reduce((s, v, i) => s + (v - y[i]) ** 2, 0) / p.length;
    // Reliability: the held-out predictions in five equal groups, mean predicted against observed share.
    const s = ps.map((p, i) => [p, ys[i]]).sort((a, b) => a[0] - b[0]), mean = (g, j) => g.reduce((t, r) => t + r[j], 0) / g.length;
    const rel = [0, 1, 2, 3, 4].map((q) => s.slice(Math.floor((q * s.length) / 5), Math.floor(((q + 1) * s.length) / 5))).map((g) => [mean(g, 0), mean(g, 1)]);
    return { brier: brier(ps, ys), auc: auc(ps, ys), brierWF: brier(pw, yw), aucWF: auc(pw, yw), rel };
  }

  /* ---------- Farming: what a plan costs, what it may return, and the steps ---------- */

  /** The protocol's cheapest chain and its fee per transaction. */
  function cheapestChain(p) {
    let best = null;
    for (const c of p.chains) { const fee = GAS[c] ?? 0.1; if (!best || fee < best.fee) best = { chain: c, fee }; }
    return best || { chain: 'Ethereum', fee: GAS.Ethereum };
  }

  /** Risk flags read off the record itself: a falling TVL, a new or undated listing, one chain, mainnet-only fees, a parent or a sibling token. */
  function riskFlags(row) {
    const p = row.p, f = [];
    if (p.change_7d !== null && p.change_7d <= -10) f.push(`TVL ${p.change_7d.toFixed(0)}% in 7d`);
    if (row.age !== null && row.age < 0.25) f.push(`listed ${Math.round(row.age * YEAR)} d ago`);
    if (row.age === null) f.push('no listing date');
    if (p.chains.length === 1) f.push('one chain');
    if (row.gas.fee >= 1) f.push(`${row.gas.chain} fees`);
    if (row.group === 'offlist') f.push('parent recorded');
    if (row.family) f.push(`sibling token ${row.family[0]}`);
    return f;
  }

  /** The plan's economics: your pro-rata slice of an odds-weighted drop against fees and hours. */
  function farmEconomics(row, plan) {
    const { fee } = row.gas, kyc = row.p.category === 'RWA' ? 0.5 : 0;
    const txs = 4 + plan.weeks + 2, fees = Math.round((txs * fee + 1) * 100) / 100;
    const hours = 0.75 + kyc + plan.weeks / 6 + 0.25;
    const slice = plan.deposit / (row.p.tvl_usd + plan.deposit);
    const drop = row.implied * plan.share * slice;
    // Carry: what the deposit would earn in T-bills meanwhile.
    const carry = plan.deposit * plan.tbill * plan.weeks / 52, net = drop - fees - carry, perHour = net / hours;
    // SKIP: the drop does not cover fees. FARM: after fees and carry it pays the hourly bar. MARGINAL: in between.
    let verdict = drop <= fees ? 'skip' : perHour >= plan.farmPerHour && drop >= 2 * fees ? 'farm' : 'marginal';
    if (verdict === 'farm' && (row.family || row.group === 'offlist')) verdict = 'marginal';
    return { txs, fees, carry, hours, slice, drop, net, perHour, verdict, breakEvenShare: (fees + carry) / (row.implied * slice) };
  }

  const usd = (v) => (v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(1) + 'K' : '$' + v.toFixed(2));

  /** What the core farming action is for each kind of protocol. */
  /** The opening move and the weekly move for each kind of protocol (its DefiLlama category). */
  function coreAction(p, plan, chain) {
    const c = p.category || '', d = usd(plan.deposit), n = p.name;
    if (/Lending/.test(c)) return [`Supply ${d} of USDC to ${n} on ${chain} and borrow 20% back in a second asset; keep the health factor above 2.`, 'repay part of the loan and borrow it again'];
    if (/Dexs|Liquidity Manager/.test(c)) return [`Add ${d} to ${n}'s deepest stablecoin pool on ${chain}, in a wide range.`, 'make one swap through that pool and re-centre the range if it drifts out'];
    if (/Derivatives|Prediction|Options|Interest Rate/.test(c)) return [`Post ${d} of margin on ${n} (${chain}); leverage 2x or less, positions hedged.`, 'make two small hedged trades: volume, not risk'];
    if (/CDP|Dual-Token/.test(c)) return [`Lock collateral on ${n} (${chain}) and mint its stablecoin at a ratio of 250% or more.`, 'mint or repay a little, keeping the ratio above 250%'];
    if (/RWA/.test(c)) return [`Pass ${n}'s KYC and subscribe ${d} to its main fund on ${chain}.`, "check the fund's NAV and top up only at a subscription window"];
    if (/Restaking|Collateral|Staking|Governance|Insurance/.test(c)) return [`Stake ${d} of the asset ${n} accepts on ${chain} with the default operator; note the unbonding period.`, 'claim and restake the rewards'];
    if (/Chain/.test(c)) return [`Bridge ${d} to ${chain} through its canonical bridge.`, 'make one swap, one lend and one stake on its native apps'];
    if (/Payments/.test(c)) return [`Fund a self-custodial ${chain} wallet that runs on ${n}.`, 'make a few small payments'];
    return [`Deposit ${d} of USDC into ${n}'s main vault on ${chain} and hold the receipt token; read what the vault stacks beneath it.`, 'make a small top-up or a claim'];
  }

  /** The farm plan: concrete steps, each with what it costs and how long it takes. */
  function farmSteps(row, plan) {
    const p = row.p, { chain, fee } = row.gas, e = row.econ, f = (n) => usd(n * fee);
    const warn = row.family ? ` Sibling token ${row.family[0]}: confirm it does not cover ${p.name}.` : row.group === 'offlist' ? ` DefiLlama records a parent: confirm it has no token.` : '';
    // Each dollar deposited earns implied × share ÷ TVL of drop and costs carry; fees are fixed.
    const [open, weekly] = coreAction(p, plan, chain), edge = (row.implied * plan.share) / p.tvl_usd - (plan.tbill * plan.weeks) / 52;
    const min = edge > 0 ? `the minimum useful deposit is ${usd(e.fees / edge)} (below it fees beat the drop)` : `no deposit beats the T-bill carry at a ${(plan.share * 100).toFixed(1)}% drop share`;
    const fell = p.change_7d !== null && p.change_7d <= -10 ? `; TVL already fell ${Math.abs(p.change_7d).toFixed(0)}% this week, so stop topping up on any further 10% fall` : '';
    // Each step opens with when it happens and closes with what it costs and how long it takes.
    return [
      `Day 1: Set up a fresh wallet used only for ${p.name}, on ${chain} (its cheapest chain at about ${usd(fee)} a transaction), and fund it with gas from an exchange. Cost: about $1 withdrawal fee. Time: 10 min.${warn}`,
      `Day 1 (generic): Open ${p.name} only from its DefiLlama page (defillama.com/protocol/${p.slug}) and match its contract addresses against its docs; never sign a link sent by DM. Cost: free. Time: 5 min.`,
      `Day 1: ${open} Cost: ${usd(plan.deposit)} at risk plus about ${f(4)} of fees. Time: ${p.category === 'RWA' ? '45' : '15'} min.`,
      `Day 1: Size it: ${min}; ${usd(plan.deposit)} is ${(e.slice * 100).toFixed(3)}% of TVL${p.chains.length > 1 ? `, and it also runs on ${p.chains.filter((c) => c !== chain).slice(0, 2).join(' and ')}` : ''}. ${row.risks.length ? `Flags: ${row.risks.join(', ')}; start with a tenth and add after one clean week.` : 'No risk flag on its record.'} Cost: free. Time: 5 min.`,
      `Weeks 1-${plan.weeks}: Once a week, ${weekly} from the same wallet, then check ${p.name}'s points or rewards page and claim only from links it publishes. Cost: about ${f(plan.weeks)} in all. Time: 10 min a week.`,
      `Any time: Withdraw if TVL prints below ${usd(p.tvl_usd * 0.8)} (20% under today's ${usd(p.tvl_usd)}), if withdrawals pause or a snapshot is announced${fell}. Cost: about ${f(2)}. Time: 10 min.`,
      `Week ${plan.weeks}: Stay another ${plan.weeks} weeks only if TVL is at or above ${usd(p.tvl_usd)} and the points page still counts deposits; otherwise unwind in reverse order. Cost: about ${f(2)}. Time: 15 min.`,
      `Throughout (generic): Log every transaction (date, hash, amount, dollar value); a drop is often taxable on arrival. Model: ${usd(e.drop)} expected against ${usd(e.fees)} of fees and ${usd(e.carry)} of carry, ${e.hours.toFixed(1)} h hands-on. Cost: free. Time: 5 min a week.`,
    ];
  }

  /* ---------- The whole radar ---------- */

  /** FNV-1a over each row's slug, rank and value: the page and board.json must print the same digest. */
  function digest(rows) {
    let h = 0x811c9dc5;
    for (const r of rows) for (const ch of `${r.slug}:${r.rank}:${r.implied_value_usd};`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }

  /** Seeded generator (mulberry32) for the bootstrap, so both runtimes draw the same resamples. */
  function rng(seed) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  function buildRadar(snap, plan = PLAN, opts = {}) {
    const asOf = snap.as_of, groups = classify(snap), fam = familyTokens(snap);
    const comps = groups.filter((g) => g.group === 'priced' && g.p.category !== 'CEX').map((g) => g.p);
    const lambda = 8;

    // Value model: terms added in order, each kept only if it lowers the held-out miss on both tests.
    const steps = [];
    let kept = {};
    for (const [label, add] of [['flat multiple', null], ['+ size curve', 'size'], ['+ category, shrunk', 'category'], ['+ 7-day growth', 'growth'], ['+ no-token age', 'age']]) {
      const terms = add ? { ...kept, [add]: true } : {};
      const t = testValue(comps, asOf, terms, lambda);
      const prev = steps.filter((s) => s.kept).slice(-1)[0];
      const keep = !prev || (t.loo < prev.loo && t.wf < prev.wf);
      steps.push({ label, terms, loo: t.loo, wf: t.wf, kept: keep, resid: t.resid });
      if (keep) kept = terms;
    }
    const final = steps.filter((s) => s.kept).slice(-1)[0];
    // Control, never kept: the kept model plus another protocol's growth. It should not beat the kept model.
    const placebo = placeboGrowth(snap.protocols), pv = testValue(comps, asOf, { ...kept, placebo }, lambda);
    steps.push({ label: "placebo: another's growth", control: true, loo: pv.loo, wf: pv.wf, kept: false, beat: pv.loo < final.loo && pv.wf < final.wf });
    const value = fitValue(comps, asOf, kept, lambda);
    const sd = Math.sqrt(final.resid.reduce((s, r) => s + r * r, 0) / final.resid.length);
    const within = (z) => final.resid.filter((r) => Math.abs(r) <= z * sd).length / final.resid.length;

    // Odds model: every protocol in the snapshot is a peer; the held-out test adds terms in order.
    const peers = snap.protocols;
    // Family: another protocol whose name starts with the same word records a token.
    const family = new Map(peers.map((p) => [p.slug, (fam(p) || []).length > (isToken(p) ? 1 : 0)]));
    const fourth = { age: true, size: true, growth: true, family }, full = { ...fourth, category: true };
    const oddsSteps = [{ label: 'base rate', use: {} }, { label: '+ no-token age', use: { age: true } }, { label: '+ size (TVL)', use: { age: true, size: true } }, { label: '+ 7-day growth', use: { age: true, size: true, growth: true } }, { label: '+ family records a token', use: fourth }, { label: '+ category', use: full }, { label: "placebo: another's growth", use: { ...full, placebo }, control: true }]
      .map((s) => ({ ...s, ...testOdds(peers, asOf, s.use, 4) }));
    const odds = fitOdds(peers, asOf, full, 4);

    // Rows: every ranked pre-token protocol, valued if a token launched, then weighted by its odds.
    let rows = groups.filter((g) => g.group === 'watch' || g.group === 'early' || g.group === 'offlist').map(({ p, group }) => {
      const launch = 10 ** value.predict(p), pr = odds.predict(p);
      const row = { p, group, family: fam(p), launch, odds: pr, implied: Math.max(1, Math.round(launch * pr)), gas: cheapestChain(p), age: ageYears(p, asOf) };
      row.band = [0.674, 1.282].map((z) => [Math.round(row.implied * 10 ** (-z * sd)), Math.round(row.implied * 10 ** (z * sd))]);
      return row;
    });
    rows.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));
    rows.forEach((r, i) => { r.rank = i + 1; r.risks = riskFlags(r); r.econ = farmEconomics(r, plan); r.steps = farmSteps(r, plan); });

    // Rank ranges: refit the value model on 200 bootstrap resamples of the priced tokens.
    if (!opts.noBootstrap) {
      const rand = rng(20261114), draws = rows.map(() => []);
      for (let b = 0; b < 200; b++) {
        const sample = comps.map(() => comps[Math.floor(rand() * comps.length)]);
        const m = fitValue(sample, asOf, kept, lambda);
        const vals = rows.map((r) => 10 ** m.predict(r.p) * r.odds);
        const order = vals.map((v, i) => [v, i]).sort((a, c) => c[0] - a[0]);
        order.forEach(([, i], k) => draws[i].push(k + 1));
      }
      rows.forEach((r, i) => { r.rankRange = [Math.round(quantile(draws[i], 0.1)), Math.round(quantile(draws[i], 0.9))]; });
    }

    const board = rows.map((r) => ({ slug: r.p.slug, name: r.p.name, rank: r.rank, implied_value_usd: r.implied, value_if_launch_usd: Math.round(r.launch), token_odds: Math.round(r.odds * 1000) / 1000, tier: r.group, category: r.p.category, tvl_usd: r.p.tvl_usd, change_7d: r.p.change_7d, no_token_age_days: r.age === null ? null : Math.round(r.age * YEAR), verdict: r.econ.verdict, risk_flags: r.risks, farm_steps: r.steps }));
    const loo = new Map(comps.map((p, i) => [p.slug, final.resid[i]]));
    return { model: MODEL, asOf, plan, groups, comps, rows, board, digest: digest(board), value, valueSteps: steps, sd, loo, bands: { p50: within(0.674), p80: within(1.282) }, odds, oddsSteps };
  }

  const RADAR = { MODEL, PLAN, GAS, classify, setAsideReason, fitValue, testValue, fitOdds, testOdds, farmEconomics, farmSteps, riskFlags, buildRadar, digest, usd, ageYears, isToken, cheapestChain };
  if (typeof module === 'object' && module.exports) module.exports = RADAR; else root.RADAR = RADAR;
})(typeof globalThis !== 'undefined' ? globalThis : this);
