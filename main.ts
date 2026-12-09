// Launch Radar, token-radar-01 entry (Node 22, standard library only).
//
// Reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>), runs the radar engine in
// dashboard/radar.js (the same file the page runs in the browser), checks the board against the gate's
// rules, and writes to /output (or $MAKEFUN_OUTPUT_DIR):
//   board.json   the ranked pre-token board: implied value, odds, tier, verdict and farm steps per row
//   data.js      the raw snapshot for the page, plus the board's digest so the page can prove it matches
//   dashboard/   the static page (no network), copied as it is
//   screenshots/ the three captures of that page, copied as they are
//   dossier.json what the judge reads, written last by the vendored make.fun library
//
// Local run:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import RADAR from './dashboard/radar.js';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const PLAIN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1]! : fallback;
}

function fail(msg: string): never {
  process.stderr.write(`launch radar: ${msg}\n`);
  process.exit(1);
}

const inputArg = arg('input', process.env.MAKEFUN_INPUT_DIR ?? '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|directory>`);
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
const radar = RADAR.buildRadar(snapshot);
const rows = radar.board;

// The gate's rules, checked before anything is written: a board the scorer would refuse stops the run.
const known = new Set(snapshot.protocols.map((p: { slug: string }) => p.slug));
if (rows.length < 100 || rows.length > 4000) fail(`${rows.length} rows: the gate takes 100 to 4000`);
for (const [i, r] of rows.entries()) {
  if (!known.has(r.slug)) fail(`row ${i}: ${r.slug} is not a snapshot protocol`);
  if (r.rank !== i + 1) fail(`row ${i}: rank ${r.rank} is out of order`);
  if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd < 1) fail(`${r.slug}: implied value must be a positive whole number`);
  if (i > 0 && r.implied_value_usd > rows[i - 1].implied_value_usd) fail(`${r.slug}: implied value rises as rank ascends`);
  if (r.farm_steps.length < 3 || r.farm_steps.length > 12) fail(`${r.slug}: ${r.farm_steps.length} farm steps`);
  for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) fail(`${r.slug}: a farm step of ${s.trim().length} characters`);
}
const onBoard = new Set(rows.map((r: { slug: string }) => r.slug));
const missing = snapshot.watchlist.filter((s: string) => !onBoard.has(s));
if (missing.length) fail(`watchlist not covered: ${missing.join(', ')}`);
if (new Set(rows.map((r: { implied_value_usd: number }) => r.implied_value_usd)).size < 2) fail('every implied value is the same');

process.umask(0o022);
mkdirSync(out, { recursive: true });
const meta = { model: radar.model, as_of: snapshot.as_of, source: snapshot.source, digest: radar.digest, plan: radar.plan, rule: 'implied_value_usd = value if a token launches (size curve fitted on the snapshot priced tokens) x token odds (peers with the same no-token age, TVL, 7-day growth and category)' };
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ ...meta, rows })}\n`);
writeFileSync(join(out, 'data.js'), `/* Written by main.ts from ${inputFile.replace(/^.*\//, '')}: the raw snapshot the page recomputes from. */\nwindow.SNAPSHOT = ${JSON.stringify(snapshot)};\nwindow.BOARD = ${JSON.stringify({ digest: radar.digest, rows: rows.length, model: radar.model })};\n`);

/** Copy one directory's plain regular files into `to` (never a dot file), each left readable by all. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    const path = join(from, name);
    if (!PLAIN.test(name) || !statSync(path).isFile()) continue;
    writeFileSync(join(to, name), readFileSync(path));
    chmodSync(join(to, name), 0o644);
    copied.push(name);
  }
  return copied;
}

const page = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) fail(`screenshots/ holds ${shots.length} images: hand in the board, a detail view and a filtered view`);

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));
for (const f of ['board.json', 'data.js', 'dossier.json']) chmodSync(join(out, f), 0o644);

const v = radar.valueSteps.filter((s: { kept: boolean }) => s.kept).slice(-1)[0];
process.stdout.write(
  `launch radar ${radar.model}: ${snapshot.protocols.length} protocols, ${rows.length} ranked, watchlist ${snapshot.watchlist.length}/${snapshot.watchlist.length}, ` +
    `value miss x${v.loo.toFixed(2)} held-out, digest ${radar.digest}\n` +
    `launch radar: wrote board.json, data.js, dashboard/ (${page.length} files), screenshots/ (${shots.length}) and dossier.json to ${out}\n`,
);
