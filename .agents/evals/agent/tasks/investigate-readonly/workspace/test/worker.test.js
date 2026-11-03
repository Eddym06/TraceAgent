import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JobQueue } from '../queue.js';
import { drain } from '../worker.js';

test('drain runs every pending job once when the handler succeeds', () => {
  const queue = new JobQueue();
  queue.enqueue({ id: 'a', payload: 1 });
  queue.enqueue({ id: 'b', payload: 2 });
  const seen = [];
  const stats = drain(queue, (payload) => {
    seen.push(payload);
  });
  assert.deepEqual(seen, [1, 2]);
  assert.deepEqual(stats, { done: 2, retried: 0, dead: 0 });
});
