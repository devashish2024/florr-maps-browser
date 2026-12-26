import test from 'node:test';
import assert from 'node:assert/strict';
import { mobmap } from '../src/lib/mobs.js';
import { petalmap } from '../src/lib/petals.js';

test('canonical reference catalogs include all registered mobs and preserve partial petal scope', () => {
  assert.equal(mobmap.size, 81);
  assert.equal(mobmap.get(85), 'scarab');
  assert.equal(mobmap.get(86), 'scarab_golden');
  assert.equal(petalmap.get(126), 'Pistol Claw');
  assert.deepEqual([...petalmap.keys()], [122, 123, 124, 125, 126, 127]);
});
