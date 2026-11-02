// Fails when a project file outside node_modules/ and scripts/ contains "average" (case-insensitive).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const skippedAtRoot = new Set(['node_modules', 'scripts']);
const hits = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (dir === root && skippedAtRoot.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full);
    } else if (/average/i.test(readFileSync(full, 'utf8'))) {
      hits.push(relative(root, full));
    }
  }
}

walk(root);

if (hits.length > 0) {
  console.error(`no-average: found "average" in: ${hits.join(', ')}`);
  process.exitCode = 1;
} else {
  console.log('no-average: OK');
}
