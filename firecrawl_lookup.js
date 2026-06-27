/**
 * firecrawl_lookup.js
 * Three-phase lookup for unmatched 3MF files:
 *   Phase 1 — Local fast-match: clear naming patterns resolved without any API calls
 *   Phase 2 — Verify best_guess: search rebrickable.com/parts/{num} (2 credits each)
 *   Phase 3 — Name search: search site:rebrickable.com/parts <name> (2 credits each)
 *
 * Usage:
 *   set FIRECRAWL_API_KEY=fc-xxxxxxxxxxxx   (Windows CMD)
 *   $env:FIRECRAWL_API_KEY="fc-xxx"          (PowerShell)
 *   node firecrawl_lookup.js
 *
 * Outputs:
 *   parts_firecrawl_results.csv   — confirmed matches
 *   .firecrawl_checkpoint.json    — auto-resumes on restart
 */

const fs   = require('fs');
const path = require('path');

const OUT_DIR       = __dirname;
const UNMATCHED_CSV = path.join(OUT_DIR, 'parts_unmatched.csv');
const RESULTS_CSV   = path.join(OUT_DIR, 'parts_firecrawl_results.csv');
const CHECKPOINT    = path.join(OUT_DIR, '.firecrawl_checkpoint.json');
const DELAY_MS      = 400;  // between API calls

const API_KEY = process.env.FIRECRAWL_API_KEY;
if (!API_KEY) {
  console.error('\n❌  FIRECRAWL_API_KEY not set.\n');
  console.error('Windows CMD:  set FIRECRAWL_API_KEY=fc-xxxxxxxxxx');
  console.error('PowerShell:   $env:FIRECRAWL_API_KEY="fc-xxxxxxxxxx"\n');
  process.exit(1);
}

// ── CSV helpers ───────────────────────────────────────────────────────────────
function parseCsv(text) {
  const lines = text.trim().split('\n');
  const headers = lines[0].split(',').map(h => h.replace(/"/g, '').trim());
  return lines.slice(1).map(line => {
    const cols = []; let cur = '', inQ = false;
    for (const ch of line) {
      if (ch === '"') { inQ = !inQ; continue; }
      if (ch === ',' && !inQ) { cols.push(cur); cur = ''; continue; }
      cur += ch;
    }
    cols.push(cur);
    const obj = {};
    headers.forEach((h, i) => obj[h] = (cols[i] || '').trim());
    return obj;
  });
}

function csvRow(values) {
  return values.map(v => `"${(v || '').toString().replace(/"/g, '""')}"`).join(',');
}

// ── Text normalization ────────────────────────────────────────────────────────
const STOP = new Set(['with','and','the','for','of','on','in','at','a','an',
  'to','by','or','from','into','out','up','as','is','it']);

function normalize(s) {
  return s.toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b0(\d{3})\b/g, '0.$1') // LDraw fraction: 0667 → 0.667
    .replace(/[^a-z0-9. ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function kw(s) {
  return normalize(s).split(' ').filter(w => w.length > 1 && !STOP.has(w));
}

function jaccard(a, b) {
  const sa = new Set(a), sb = new Set(b);
  if (!sa.size || !sb.size) return 0;
  const inter = [...sa].filter(w => sb.has(w)).length;
  return inter / new Set([...sa, ...sb]).size;
}

// Extract part_num from a Rebrickable URL slug
// e.g. /parts/flex08c10/technic-flex-cable-10l/ → { num:'flex08c10', slug:'technic-flex-cable-10l' }
function parseRbUrl(url) {
  const m = url.match(/\/parts\/([^/]+)\/([^/]*)\/?/);
  if (!m) return null;
  return { num: m[1], slug: m[2] };
}

// Score a search result against our query keywords
function scoreResult(result, queryKw) {
  const p = parseRbUrl(result.url);
  if (!p) return 0;
  const slugKw  = kw(p.slug.replace(/-/g, ' '));
  const titleKw = kw(result.title || '');
  return jaccard(queryKw, slugKw) * 0.55 + jaccard(queryKw, titleKw) * 0.45;
}

// ── Phase 1: Local fast-match patterns ────────────────────────────────────────
// Returns { part_num, part_name, confidence } or null
function localMatch(filename) {
  // FlexSystem hoses: Technic_FlexSystem_Hose_10L_200LDU → flex08c10
  const flexHose = filename.match(/^Technic_FlexSystem_Hose_(\d+)L_\d+LDU$/i);
  if (flexHose) {
    const n = flexHose[1];
    return { part_num: `flex08c${n}`, part_name: `Technic Flex Cable ${n}L`, confidence: 90 };
  }

  // FlexSystem cable end
  if (/Technic_FlexSystem_Cable_End$/i.test(filename)) {
    return { part_num: '6643', part_name: 'Technic Flex Cable End with Pin Connection', confidence: 88 };
  }

  // Shock absorber assemblies: Brick_1_x_2_x_2333_Shock_Absorber_Complete
  const shock = filename.match(/Shock_Absorber_(\d+(?:_\d+)?)L?_?Complete$/i);
  if (shock) {
    // 11.5L complete = 48912c01
    return null; // too variable, let Firecrawl handle
  }

  return null;
}

// ── Phase 2/3: Firecrawl search ───────────────────────────────────────────────
let creditsUsed = 0;

async function firecrawlSearch(query, opts = {}) {
  const body = {
    query,
    limit: opts.limit || 5,
  };

  const res = await fetch('https://api.firecrawl.dev/v1/search', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (res.status === 429) {
    // Rate limited — wait and retry once
    await new Promise(r => setTimeout(r, 5000));
    return firecrawlSearch(query, opts);
  }

  if (!res.ok) throw new Error(`Firecrawl ${res.status}: ${await res.text()}`);
  const data = await res.json();
  creditsUsed += data.creditsUsed || 2;
  return data.data?.web || data.data || [];
}

// Verify a specific best_guess part number against Rebrickable
async function verifyBestGuess(partNum, filenameKw) {
  const results = await firecrawlSearch(`site:rebrickable.com/parts ${partNum}`, { limit: 2 });
  if (!results.length) return null;

  const top = results[0];
  const p = parseRbUrl(top.url);
  if (!p || p.num.toLowerCase() !== partNum.toLowerCase()) return null;

  const score = scoreResult(top, filenameKw);
  if (score < 0.10) return null; // completely unrelated

  const name = (top.title || '').replace(/^LEGO PART \S+ /, '').replace(/ [-|].*$/, '');
  return { part_num: p.num, part_name: name, confidence: Math.round(60 + score * 40) };
}

// Search by filename keywords to find the part
async function searchByName(filename, filenameKw) {
  // Build a focused 5-word query
  const words = filenameKw.slice(0, 7).join(' ');
  const results = await firecrawlSearch(`site:rebrickable.com/parts ${words}`, { limit: 5 });
  if (!results.length) return null;

  let bestScore = 0, bestResult = null;
  for (const r of results) {
    const s = scoreResult(r, filenameKw);
    if (s > bestScore) { bestScore = s; bestResult = r; }
  }

  if (bestScore < 0.18 || !bestResult) return null;

  const p = parseRbUrl(bestResult.url);
  if (!p) return null;

  const name = (bestResult.title || '').replace(/^LEGO PART \S+ /, '').replace(/ [-|].*$/, '');
  return { part_num: p.num, part_name: name, confidence: Math.round(bestScore * 100) };
}

// Detect obviously wrong best_guesses (e.g., Control Centre parts → "User Guide")
function isBadBestGuess(part) {
  const fnKw = new Set(kw(part.filename));
  const gnKw = kw(part.best_guess_name);
  const overlap = gnKw.filter(w => fnKw.has(w)).length;
  // If name shares < 2 words with filename and confidence is low, it's probably wrong
  if (overlap < 2 && Number(part.confidence_pct) < 40) return true;
  return false;
}

// ── Main ──────────────────────────────────────────────────────────────────────
const FIELDS = ['category','filename','part_num','part_name','confidence_pct',
                 'rebrickable_url','bricklink_url','phase'];

async function main() {
  console.log('=== Firecrawl Part Lookup ===\n');

  const parts = parseCsv(fs.readFileSync(UNMATCHED_CSV, 'utf8'));
  console.log(`Loaded ${parts.length} unmatched parts\n`);

  // Load checkpoint
  let done = {};
  let savedCredits = 0;
  if (fs.existsSync(CHECKPOINT)) {
    const cp = JSON.parse(fs.readFileSync(CHECKPOINT, 'utf8'));
    done = cp.done || {};
    savedCredits = cp.creditsUsed || 0;
    const doneCount = Object.keys(done).length;
    if (doneCount > 0) console.log(`Resuming: ${doneCount} done, ${parts.length - doneCount} remaining\n`);
  }
  creditsUsed = savedCredits;

  // CSV header (only write if fresh start)
  const isResume = Object.keys(done).length > 0 && fs.existsSync(RESULTS_CSV);
  if (!isResume) {
    fs.writeFileSync(RESULTS_CSV, FIELDS.join(',') + '\n');
  }

  const appendStream = fs.createWriteStream(RESULTS_CSV, { flags: 'a' });

  let found = 0, notFound = 0, phase1 = 0, phase2 = 0, phase3 = 0;

  const saveCheckpoint = () => {
    fs.writeFileSync(CHECKPOINT, JSON.stringify({ done, creditsUsed }, null, 2));
  };

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (done[p.filename]) continue;

    const idx    = `[${i + 1}/${parts.length}]`;
    const label  = p.filename.slice(0, 48).padEnd(48);
    const fnKw   = kw(p.filename);

    let match = null;
    let phaseLabel = '';

    // ── Phase 1: local fast-match ─────────────────────────────────────────
    match = localMatch(p.filename);
    if (match) {
      phaseLabel = 'local';
      phase1++;
    }

    // ── Phase 2: verify best_guess ────────────────────────────────────────
    if (!match && p.best_guess_num && !isBadBestGuess(p)) {
      try {
        match = await verifyBestGuess(p.best_guess_num, fnKw);
        if (match) { phaseLabel = `verify:${p.best_guess_num}`; phase2++; }
        await new Promise(r => setTimeout(r, DELAY_MS));
      } catch (e) {
        console.error(`  ${idx} verify error: ${e.message}`);
      }
    }

    // ── Phase 3: name search ──────────────────────────────────────────────
    if (!match) {
      try {
        match = await searchByName(p.filename, fnKw);
        if (match) { phaseLabel = 'search'; phase3++; }
        await new Promise(r => setTimeout(r, DELAY_MS));
      } catch (e) {
        console.error(`  ${idx} search error: ${e.message}`);
      }
    }

    // ── Record result ─────────────────────────────────────────────────────
    if (match) {
      const row = csvRow([
        p.category, p.filename, match.part_num, match.part_name, match.confidence,
        `https://rebrickable.com/parts/${match.part_num}/`,
        `https://www.bricklink.com/v2/catalog/catalogitem.page?P=${match.part_num}`,
        phaseLabel,
      ]);
      appendStream.write(row + '\n');
      process.stdout.write(`${idx} ${label} → ${match.part_num} (${match.confidence}%) [${phaseLabel}]\n`);
      found++;
    } else {
      appendStream.write(csvRow([p.category, p.filename, '', 'NO MATCH', 0, '', '', 'none']) + '\n');
      process.stdout.write(`${idx} ${label} → no match\n`);
      notFound++;
    }

    done[p.filename] = true;
    if (i % 10 === 0) saveCheckpoint();
  }

  saveCheckpoint();
  appendStream.end();

  console.log('\n=== SUMMARY ===');
  console.log(`Found:      ${found} / ${parts.length}`);
  console.log(`  Phase 1 (local):  ${phase1}`);
  console.log(`  Phase 2 (verify): ${phase2}`);
  console.log(`  Phase 3 (search): ${phase3}`);
  console.log(`Not found:  ${notFound}`);
  console.log(`Credits:    ~${creditsUsed}`);
  console.log(`\nOutput: ${RESULTS_CSV}`);
  console.log('Next:   node apply_firecrawl.js');
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
