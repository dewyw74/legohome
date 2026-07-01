const { build3mfFromStl } = require('./ldraw_utils');
const AdmZip = require('adm-zip');
const { execSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Minimal valid mesh
const mesh = { verts: [[0,0,0],[1,0,0],[0,1,0]], tris: [[0,1,2]] };

function readZipEntry(buf, entryName) {
  const zip = new AdmZip(buf);
  const entry = zip.getEntry(entryName);
  if (!entry) return null;
  return entry.getData().toString('utf8');
}

// Test 1: no settings → no Metadata file
const buf1 = build3mfFromStl('test', mesh);
const meta1 = readZipEntry(buf1, 'Metadata/project_settings.config');
console.assert(meta1 === null, 'FAIL: no-settings 3MF should not have Metadata/project_settings.config');
console.log('Test 1 passed: no settings → no metadata file');

// Test 2: with settings → Metadata file present and valid JSON
const settings = { layer_height: 0.1, wall_loops: 4 };
const buf2 = build3mfFromStl('test', mesh, settings);
const meta2 = readZipEntry(buf2, 'Metadata/project_settings.config');
console.assert(meta2 !== null, 'FAIL: settings 3MF should have Metadata/project_settings.config');
const parsed = JSON.parse(meta2);
console.assert(parsed.layer_height === 0.1, 'FAIL: layer_height should be 0.1');
console.assert(parsed.wall_loops === 4, 'FAIL: wall_loops should be 4');
console.log('Test 2 passed: settings embedded and round-trip correctly');

// Test 3: inspect_3mf tool works on generated 3MF files
const testDir = path.join(__dirname, '.test_3mf_tmp');
if (!fs.existsSync(testDir)) fs.mkdirSync(testDir);

// Write geometry-only file for testing
const geomOnlyPath = path.join(testDir, 'geom_only.3mf');
fs.writeFileSync(geomOnlyPath, buf1);

// Write settings file for testing
const withSettingsPath = path.join(testDir, 'with_settings.3mf');
fs.writeFileSync(withSettingsPath, buf2);

// Test 3a: inspect_3mf on geometry-only file should indicate no metadata
try {
  const output1 = execSync(`node inspect_3mf.js "${geomOnlyPath}"`, { encoding: 'utf8' });
  console.assert(output1.includes('No Metadata/project_settings.config found'),
    'FAIL: should indicate no metadata for geometry-only file');
  console.log('Test 3a passed: inspect_3mf handles geometry-only files');
} catch(e) {
  console.error('FAIL Test 3a: inspect_3mf error on geometry-only file:', e.message);
  process.exit(1);
}

// Test 3b: inspect_3mf on settings file should show metadata
try {
  const output2 = execSync(`node inspect_3mf.js "${withSettingsPath}"`, { encoding: 'utf8' });
  console.assert(output2.includes('layer_height'), 'FAIL: should show layer_height key');
  console.assert(output2.includes('0.1'), 'FAIL: should show layer_height value');
  console.assert(output2.includes('wall_loops'), 'FAIL: should show wall_loops key');
  console.assert(output2.includes('4'), 'FAIL: should show wall_loops value');
  console.log('Test 3b passed: inspect_3mf extracts and displays metadata correctly');
} catch(e) {
  console.error('FAIL Test 3b: inspect_3mf error on settings file:', e.message);
  process.exit(1);
}

// Test 3c: inspect_3mf with no args should show usage error
const result = spawnSync('node', ['inspect_3mf.js'], { encoding: 'utf8' });
if (result.status === 0) {
  console.error('FAIL Test 3c: should have exited with non-zero status');
  process.exit(1);
}
const output = result.stderr + result.stdout;
console.assert(output.includes('Usage: node inspect_3mf.js'), 'FAIL: should show usage message');
console.log('Test 3c passed: inspect_3mf shows usage error when no file argument');

// Clean up test files
fs.rmSync(testDir, { recursive: true });

// Test 3: all three materials present
const { PROFILES, MATERIALS } = require('./lego_profiles');

for (const mat of ['ABS', 'PETG', 'PLA']) {
  console.assert(PROFILES[mat], `FAIL: PROFILES.${mat} missing`);
}
console.log('Test 3 passed: ABS/PETG/PLA profiles exist');

// Test 4: required keys present in each profile
const REQUIRED_KEYS = [
  'layer_height', 'wall_loops', 'top_shell_layers', 'bottom_shell_layers',
  'sparse_infill_density', 'outer_wall_speed', 'initial_layer_speed',
  'nozzle_temperature', 'fan_max_speed', 'seam_position', 'enable_support'
];
for (const mat of ['ABS', 'PETG', 'PLA']) {
  for (const k of REQUIRED_KEYS) {
    console.assert(k in PROFILES[mat], `FAIL: PROFILES.${mat} missing key "${k}"`);
  }
}
console.log('Test 4 passed: all required keys present in all profiles');

// Test 5: spot-check critical values from LEGO_Print_Guide_AD5X.md
console.assert(PROFILES.ABS.layer_height === 0.1, 'FAIL: ABS layer_height should be 0.1');
console.assert(PROFILES.ABS.wall_loops === 4, 'FAIL: ABS wall_loops should be 4');
console.assert(PROFILES.ABS.nozzle_temperature[0] === 245, 'FAIL: ABS nozzle should be 245');
console.assert(PROFILES.ABS.fan_max_speed[0] === 0, 'FAIL: ABS fan should be OFF (0)');
console.assert(PROFILES.PETG.nozzle_temperature[0] === 235, 'FAIL: PETG nozzle should be 235');
console.assert(PROFILES.PLA.fan_max_speed[0] === 100, 'FAIL: PLA fan should be 100%');
console.log('Test 5 passed: critical LEGO profile values correct');

// Test 6: buildPartFileMap finds .3mf files
const { buildPartFileMap } = require('./export_print_queue');
const partMap = buildPartFileMap();
console.assert(partMap instanceof Map, 'FAIL: buildPartFileMap should return a Map');
console.assert(partMap.size > 0, 'FAIL: partMap should have entries (lego/ folder must exist)');
console.log(`Test 6 passed: buildPartFileMap found ${partMap.size} parts`);

// Test 7: parseCSV handles quoted fields
const { parseCSV } = require('./export_print_queue');
const csv = 'a,b,c\n"1,2",3,4\n5,6,7';
const rows = parseCSV(csv);
console.assert(rows.length === 2, 'FAIL: should parse 2 data rows');
console.assert(rows[0].a === '1,2', 'FAIL: quoted field should include comma');
console.log('Test 7 passed: parseCSV handles quoted fields');

console.log('All tests passed!');
