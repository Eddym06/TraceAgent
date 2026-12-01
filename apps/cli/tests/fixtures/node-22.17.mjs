/**
 * Pretends the process runs on Node.js 22.17.0, the version Windows ships and this release refuses.
 *
 * The runtime floor is read from `process.versions.node`, so the only way to prove the rejection without
 * installing an old Node.js is to load a module with `--import` that rewrites it before the entry runs.
 */

Object.defineProperty(process.versions, 'node', { value: '22.17.0', configurable: true })
