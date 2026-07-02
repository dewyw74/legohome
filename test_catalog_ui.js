'use strict';
const assert = require('assert');
const { parseCSV, normalizeParts, buildSetCatalog } = require('./build_catalog_ui');

// Test parseCSV
{
  const rows = parseCSV('a,b,c\n1,2,3\n"x,y",z,w');
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].a, '1');
  assert.strictEqual(rows[1].a, 'x,y');
  console.log('parseCSV: PASS');
}

// Test normalizeParts — matched row
{
  const matched = [{ category: 'bricks', filename: 'Brick_1_x_2', part_num: '3004',
    lego_name: 'Brick 1 x 2', rb_category: 'Brick', confidence_pct: '95',
    rebrickable_url: 'https://rb.com/3004', bricklink_url: '' }];
  const existing = { bricks: new Set(['Brick_1_x_2']) };
  const parts = normalizeParts(matched, [], existing);
  assert.strictEqual(parts.length, 1);
  assert.strictEqual(parts[0].partNum, '3004');
  assert.strictEqual(parts[0].status, 'matched');
  assert.strictEqual(parts[0].category, 'bricks');
  console.log('normalizeParts matched: PASS');
}

// Test normalizeParts — skips parts with no .3mf file
{
  const matched = [{ category: 'bricks', filename: 'Missing_Part', part_num: '9999',
    lego_name: 'Missing', rb_category: '', confidence_pct: '90',
    rebrickable_url: '', bricklink_url: '' }];
  const existing = { bricks: new Set(['Brick_1_x_2']) };
  const parts = normalizeParts(matched, [], existing);
  assert.strictEqual(parts.length, 0);
  console.log('normalizeParts skip missing: PASS');
}

// Test buildSetCatalog
{
  const sets = [{ set_num: '42083-1', name: 'Bugatti Chiron', year: '2018', num_parts: '3599' }];
  const inventories = [{ set_num: '42083-1', id: '77', version: '1' }];
  const invParts = [
    { inventory_id: '77', part_num: '3004', quantity: '4', color_id: '0', is_spare: 'f' },
    { inventory_id: '77', part_num: '9999', quantity: '2', color_id: '0', is_spare: 'f' }
  ];
  const partFileMap = { '3004': 'Brick_1_x_2' };
  const result = buildSetCatalog(sets, inventories, invParts, partFileMap);
  assert.ok(result['42083-1']);
  assert.strictEqual(result['42083-1'].name, 'Bugatti Chiron');
  assert.strictEqual(result['42083-1'].parts['Brick_1_x_2'], 4);
  assert.strictEqual(result['42083-1'].parts['Missing'], undefined);
  console.log('buildSetCatalog: PASS');
}

console.log('\nAll tests PASS');
