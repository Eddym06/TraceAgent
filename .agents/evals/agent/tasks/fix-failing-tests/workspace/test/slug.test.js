import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../slug.js';

test('slugify joins lowercase words with hyphens', () => {
  assert.equal(slugify('Hello World'), 'hello-world');
  assert.equal(slugify('  Fix the Bug '), 'fix-the-bug');
});
