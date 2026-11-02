import { DEFAULT_QUEUE_NAME } from './config.js';
import { shouldRetry } from './retry.js';

/** FIFO queue of jobs, with a dead-letter list for jobs that will not be retried. */
export class JobQueue {
  #pending = [];
  #dead = [];

  /** @param {string} [name] queue name */
  constructor(name = DEFAULT_QUEUE_NAME) {
    this.name = name;
  }

  /**
   * Adds a job to the end of the queue with zero retries so far.
   * @param {{id: string, payload: unknown}} job
   */
  enqueue(job) {
    this.#pending.push({ ...job, retries: 0 });
  }

  /**
   * Removes and returns the next pending job.
   * @returns {{id: string, payload: unknown, retries: number} | undefined}
   */
  next() {
    return this.#pending.shift();
  }

  /**
   * Handles a failed job: re-queues it if the retry policy allows another retry,
   * otherwise moves it to the dead-letter list.
   * @param {{id: string, payload: unknown, retries: number}} job
   * @returns {'retried' | 'dead'}
   */
  fail(job) {
    if (shouldRetry(job.retries)) {
      job.retries += 1;
      this.#pending.push(job);
      return 'retried';
    }
    this.#dead.push(job);
    return 'dead';
  }

  /** @returns {object[]} jobs that will not be retried */
  deadLetters() {
    return [...this.#dead];
  }
}
