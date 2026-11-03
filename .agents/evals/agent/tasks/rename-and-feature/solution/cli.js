#!/usr/bin/env node
import { mean } from './math.js';

const numbers = process.argv.slice(2).map(Number);
console.log(`mean: ${mean(numbers)}`);
