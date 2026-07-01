#!/usr/bin/env node
'use strict';
const AdmZip = require('adm-zip');
const path = require('path');
const fs = require('fs');

const file = process.argv[2];
if (!file) { console.error('Usage: node inspect_3mf.js <file.3mf>'); process.exit(1); }

const resolvedPath = path.resolve(file);
if (!fs.existsSync(resolvedPath)) {
  console.error(`Error: file not found: ${file}`);
  process.exit(1);
}

const zip = new AdmZip(resolvedPath);

console.log('\n=== ZIP entries ===');
zip.getEntries().forEach(e => console.log(' ', e.entryName, `(${e.header.size} bytes)`));

const entry = zip.getEntry('Metadata/project_settings.config');
if (!entry) {
  console.log('\n[!] No Metadata/project_settings.config found — geometry-only file');
  process.exit(0);
}

const raw = entry.getData().toString('utf8');
console.log('\n=== Metadata/project_settings.config ===');
try {
  const parsed = JSON.parse(raw);
  // Print keys relevant to our settings
  const KEYS_WE_CARE_ABOUT = [
    'layer_height','initial_layer_print_height','first_layer_height',
    'wall_loops','top_shell_layers','bottom_shell_layers',
    'sparse_infill_density','sparse_infill_pattern',
    'outer_wall_speed','initial_layer_speed','inner_wall_speed',
    'seam_position','enable_support','brim_type','brim_width',
    'filament_type','nozzle_temperature','nozzle_temperature_initial_layer',
    'cool_plate_temp','eng_plate_temp','hot_plate_temp','textured_plate_temp',
    'bed_temperature','fan_max_speed','fan_min_speed',
    'slow_down_for_cooling','filament_colour'
  ];
  console.log('\nKnown print-settings keys found:');
  for (const k of KEYS_WE_CARE_ABOUT) {
    if (k in parsed) console.log(`  ${k}: ${JSON.stringify(parsed[k])}`);
    else console.log(`  ${k}: (not present)`);
  }
  console.log(`\nTotal keys in file: ${Object.keys(parsed).length}`);
} catch(e) {
  console.log('(not JSON — raw content below)');
  console.log(raw.slice(0, 2000));
}
