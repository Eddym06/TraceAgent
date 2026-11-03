import { readFileSync } from 'node:fs';
import { buildReport } from './report.js';

const records = JSON.parse(readFileSync(new URL('./data.json', import.meta.url), 'utf8'));
console.log(buildReport(records));
