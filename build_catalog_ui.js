'use strict';
const fs = require('fs');
const path = require('path');

const CATEGORIES = ['bricks', 'plates', 'technic', 'tiles', 'duplo'];

function splitCSVLine(line) {
  const fields = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { inQ = !inQ; continue; }
    if (c === ',' && !inQ) { fields.push(cur); cur = ''; continue; }
    cur += c;
  }
  fields.push(cur);
  return fields;
}

function parseCSV(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter(Boolean);
  if (!lines.length) return [];
  const headers = splitCSVLine(lines[0]);
  return lines.slice(1).map(l => {
    const vals = splitCSVLine(l);
    const row = {};
    headers.forEach((h, i) => { row[h] = vals[i] ?? ''; });
    return row;
  });
}

function scanExisting3mf(base) {
  const result = {};
  for (const cat of CATEGORIES) {
    result[cat] = new Set();
    const dir = path.join(base, 'lego', cat);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.3mf')) result[cat].add(f.slice(0, -4));
    }
  }
  return result;
}

function normalizeParts(matched, unmatched, existing) {
  const parts = [];
  for (const r of matched) {
    if (!existing[r.category]?.has(r.filename)) continue;
    parts.push({
      filename: r.filename,
      displayName: r.filename.replace(/_/g, ' '),
      partNum: r.part_num || '?',
      legoName: r.lego_name || '',
      category: r.category,
      status: 'matched',
      rbUrl: r.rebrickable_url || ''
    });
  }
  for (const r of unmatched) {
    if (!existing[r.category]?.has(r.filename)) continue;
    parts.push({
      filename: r.filename,
      displayName: r.filename.replace(/_/g, ' '),
      partNum: r.best_guess_num || '?',
      legoName: r.best_guess_name || '',
      category: r.category,
      status: 'unmatched',
      rbUrl: r.rebrickable_search || ''
    });
  }
  parts.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return parts;
}

function buildPartFileMap(parts) {
  const map = {};
  for (const p of parts) {
    if (p.partNum && p.partNum !== '?') map[p.partNum.toLowerCase()] = p.filename;
  }
  return map;
}

function buildSetCatalog(sets, inventories, invParts, partFileMap) {
  const latestInv = {};
  for (const r of inventories) {
    if (!latestInv[r.set_num] || parseInt(r.version) > parseInt(latestInv[r.set_num].version)) {
      latestInv[r.set_num] = r;
    }
  }
  const invMap = {};
  for (const r of invParts) {
    if (r.is_spare === 't') continue;
    const fn = partFileMap[r.part_num.toLowerCase()];
    if (!fn) continue;
    if (!invMap[r.inventory_id]) invMap[r.inventory_id] = {};
    invMap[r.inventory_id][fn] = (invMap[r.inventory_id][fn] || 0) + (parseInt(r.quantity) || 0);
  }
  const catalog = {};
  for (const s of sets) {
    const inv = latestInv[s.set_num];
    if (!inv) continue;
    const parts = invMap[inv.id];
    if (!parts || !Object.keys(parts).length) continue;
    catalog[s.set_num] = { name: s.name, parts };
  }
  return catalog;
}

function loadParts(base) {
  const existing = scanExisting3mf(base);
  const matched = fs.existsSync(path.join(base, 'parts_matched.csv'))
    ? parseCSV(fs.readFileSync(path.join(base, 'parts_matched.csv'), 'utf8')) : [];
  const unmatched = fs.existsSync(path.join(base, 'parts_unmatched.csv'))
    ? parseCSV(fs.readFileSync(path.join(base, 'parts_unmatched.csv'), 'utf8')) : [];
  return { parts: normalizeParts(matched, unmatched, existing), existing };
}

function loadSetData(base) {
  const rb = path.join(base, 'rb_data');
  if (!fs.existsSync(rb)) return {};
  const sets = parseCSV(fs.readFileSync(path.join(rb, 'sets.csv'), 'utf8'));
  const inventories = parseCSV(fs.readFileSync(path.join(rb, 'inventories.csv'), 'utf8'));
  const invPartsText = fs.readFileSync(path.join(rb, 'inventory_parts.csv'), 'utf8');
  const invParts = parseCSV(invPartsText);
  return { sets, inventories, invParts };
}

module.exports = { parseCSV, normalizeParts, buildSetCatalog, loadParts, loadSetData, buildPartFileMap, scanExisting3mf, CATEGORIES };
