#!/usr/bin/env node
import { average } from './math.js';

const numbers = process.argv.slice(2).map(Number);
console.log(`average: ${average(numbers)}`);
