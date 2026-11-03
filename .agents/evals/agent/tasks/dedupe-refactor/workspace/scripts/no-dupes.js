// Checks that the price helper has one definition, in lib/format.js, and that lib/format.js exports it.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const sharedRelative = join('lib', 'format.js');
const sharedPath = join(root, sharedRelative);
const pattern = new RegExp(String.raw`function\s+formatPrice\b|const\s+formatPrice\s*=`);
const offenders = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full);
    } else if (pattern.test(readFileSync(full, 'utf8')) && relative(root, full) !== sharedRelative) {
      offenders.push(relative(root, full));
    }
  }
}

walk(root);

const problems = [];
if (offenders.length > 0) {
  problems.push(`price helper is defined outside lib/format.js in: ${offenders.join(', ')}`);
}
if (!existsSync(sharedPath)) {
  problems.push('lib/format.js does not exist');
} else {
  const shared = await import(pathToFileURL(sharedPath).href);
  if (typeof shared.formatPrice !== 'function') {
    problems.push('lib/format.js does not export formatPrice');
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`no-dupes: ${problem}`);
  process.exitCode = 1;
} else {
  console.log('no-dupes: OK');
}
