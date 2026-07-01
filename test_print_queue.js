const { build3mfFromStl } = require('./ldraw_utils');
const AdmZip = require('adm-zip');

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
