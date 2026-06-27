'use strict';
// Re-matches parts_unmatched.csv against parts.csv with improved algorithm:
// 1. Exact normalized match
// 2. Dimension-constrained n-gram similarity
// 3. Type-prefix-only fallback

const fs   = require('fs');
const path = require('path');

const BASE = __dirname;

function parseCsv(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n');
  const headers = lines[0].split(',').map(h => h.replace(/"/g, '').trim());
  return lines.slice(1).map(line => {
    const vals = [];
    let cur = '', inQ = false;
    for (const ch of line) {
      if (ch === '"') { inQ = !inQ; continue; }
      if (ch === ',' && !inQ) { vals.push(cur); cur = ''; continue; }
      cur += ch;
    }
    vals.push(cur);
    const obj = {};
    headers.forEach((h, i) => obj[h] = (vals[i] || '').replace(/"/g, '').trim());
    return obj;
  });
}

function norm(name) {
  return name
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\[.*?\]/g, '')      // strip bracketed sub-type notes
    .replace(/\s+/g, ' ')
    .trim();
}

// Extract all NxM dimension tokens
function extractDims(name) {
  const dims = [];
  for (const m of norm(name).matchAll(/(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)/g)) {
    dims.push(`${parseFloat(m[1])}x${parseFloat(m[2])}`);
  }
  // Also capture trailing length digits like "5l", "10l", "200ldu"
  for (const m of norm(name).matchAll(/\b(\d+)l(?:du)?\b/gi)) {
    dims.push(`L${m[1]}`);
  }
  return dims;
}

const STOPWORDS = new Set(['with','and','the','for','of','a','an','in','on','at','to','from','by','is','or','as','without','special','type']);

function tokenize(name) {
  return norm(name)
    .split(/[\s,\-\/\(\)]+/)
    .map(t => t.replace(/[^a-z0-9.]/g, ''))
    .filter(t => t.length > 1 && !STOPWORDS.has(t));
}

function ngrams(tokens, n) {
  const s = new Set();
  for (let i = 0; i <= tokens.length - n; i++) s.add(tokens.slice(i, i + n).join('|'));
  return s;
}

function score(tokA, tokB) {
  const u1 = ngrams(tokA, 1), v1 = ngrams(tokB, 1);
  const u2 = ngrams(tokA, 2), v2 = ngrams(tokB, 2);
  const i1 = [...u1].filter(t => v1.has(t)).length;
  const i2 = [...u2].filter(t => v2.has(t)).length;
  const s1 = (u1.size + v1.size) > 0 ? (2 * i1) / (u1.size + v1.size) : 0;
  const s2 = (u2.size + v2.size) > 0 ? (2 * i2) / (u2.size + v2.size) : 0;
  return s1 * 0.55 + s2 * 0.45;
}

// Leading type word(s)
function typePrefix(name) {
  const n = norm(name);
  for (const t of ['technic','brick','plate','tile','slope','wedge','hinge','door','window','arch','panel','bar','pin','axle','gear','beam','connector','flex']) {
    if (n.startsWith(t)) return t;
  }
  return null;
}

function main() {
  const unmatched = parseCsv(path.join(BASE, 'parts_unmatched.csv'));
  const allParts  = parseCsv(path.join(BASE, 'parts.csv'));
  console.log(`Unmatched: ${unmatched.length} | Parts DB: ${allParts.length}`);

  // Pre-process parts DB
  const db = allParts.map(p => ({
    part_num: p.part_num,
    name: p.name,
    normName: norm(p.name),
    tokens: tokenize(p.name),
    dims: extractDims(p.name),
    prefix: typePrefix(p.name)
  }));

  // Build a name-lookup map for exact matches
  const byNormName = new Map();
  for (const p of db) {
    if (!byNormName.has(p.normName)) byNormName.set(p.normName, p);
  }

  const results = [];

  for (const u of unmatched) {
    const cleanFilename = u.filename.replace(/_/g, ' ');
    const uNorm   = norm(cleanFilename);
    const uToks   = tokenize(cleanFilename);
    const uDims   = extractDims(cleanFilename);
    const uPrefix = typePrefix(cleanFilename);

    let best = null, bestScore = 0, method = '';

    // Stage 1: exact normalized name match
    const exact = byNormName.get(uNorm);
    if (exact) { best = exact; bestScore = 1.0; method = 'exact'; }

    // Stage 2: prefix + dimension-constrained similarity
    if (!best) {
      const dimCandidates = db.filter(p => {
        if (uPrefix && p.prefix !== uPrefix) return false;
        if (uDims.length > 0 && p.dims.length > 0) {
          return uDims.some(d => p.dims.includes(d));
        }
        return true;
      });

      for (const p of dimCandidates) {
        const s = score(uToks, p.tokens);
        if (s > bestScore) { bestScore = s; best = p; method = 'dim+ngram'; }
      }
    }

    // Stage 3: prefix-only fallback (no dim constraint)
    if (!best || bestScore < 0.35) {
      const prefixCandidates = uPrefix ? db.filter(p => p.prefix === uPrefix) : db;
      for (const p of prefixCandidates) {
        const s = score(uToks, p.tokens);
        if (s > bestScore) { bestScore = s; best = p; method = 'prefix+ngram'; }
      }
    }

    const conf = Math.round(bestScore * 100);
    const oldConf = parseInt(u.confidence_pct) || 0;
    results.push({
      category:     u.category,
      filename:     u.filename,
      part_num:     best ? best.part_num : u.best_guess_num,
      matched_name: best ? best.name     : u.best_guess_name,
      confidence:   conf,
      method,
      old_part_num: u.best_guess_num,
      old_name:     u.best_guess_name,
      old_conf:     oldConf,
      improved:     conf > oldConf + 5 ? 'YES' : 'no'
    });
  }

  results.sort((a, b) => b.confidence - a.confidence);

  const improved   = results.filter(r => r.improved === 'YES').length;
  const high       = results.filter(r => r.confidence >= 70).length;
  const medium     = results.filter(r => r.confidence >= 50 && r.confidence < 70).length;
  const low        = results.filter(r => r.confidence < 50).length;

  console.log(`\nImproved: ${improved}/${results.length}`);
  console.log(`High (>=70%): ${high} | Medium (50-69%): ${medium} | Low (<50%): ${low}`);

  const header = 'category,filename,part_num,matched_name,confidence_pct,method,old_part_num,old_name,old_conf,improved';
  const rows = results.map(r =>
    `"${r.category}","${r.filename}","${r.part_num}","${r.matched_name.replace(/"/g,"'")}","${r.confidence}","${r.method}","${r.old_part_num}","${r.old_name.replace(/"/g,"'")}","${r.old_conf}","${r.improved}"`
  );
  fs.writeFileSync(path.join(BASE, 'parts_rematch.csv'), [header, ...rows].join('\n'), 'utf8');
  console.log('\nWrote parts_rematch.csv');

  console.log('\nTop 30 matches (sorted by confidence):');
  results.slice(0, 30).forEach(r => {
    const flag = r.improved === 'YES' ? '↑' : ' ';
    console.log(`${flag} [${String(r.confidence).padStart(3)}%] ${r.filename}`);
    console.log(`         → ${r.part_num} "${r.matched_name}" [${r.method}]`);
  });
}

main();
