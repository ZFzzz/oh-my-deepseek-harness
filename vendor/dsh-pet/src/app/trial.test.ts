/** Display updates return a configuration on success and a failure object on error. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { displayUpdateSucceeded } from './trial.ts';

test('accepts a successful display configuration and rejects HTTP or business failures', () => {
  assert.equal(displayUpdateSucceeded(true, {}), true);
  assert.equal(displayUpdateSucceeded(true, { ok: false }), false);
  assert.equal(displayUpdateSucceeded(false, {}), false);
});
