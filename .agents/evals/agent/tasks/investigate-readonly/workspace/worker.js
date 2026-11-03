import { JobQueue } from './queue.js';

/**
 * Processes pending jobs with a handler. A job whose handler throws is failed through the queue.
 * @param {JobQueue} queue
 * @param {(payload: unknown) => void} handler
 * @returns {{done: number, retried: number, dead: number}}
 */
export function drain(queue, handler) {
  const stats = { done: 0, retried: 0, dead: 0 };
  for (let job = queue.next(); job; job = queue.next()) {
    try {
      handler(job.payload);
      stats.done += 1;
    } catch {
      const outcome = queue.fail(job);
      stats[outcome] += 1;
    }
  }
  return stats;
}
