/**
 * Coverage gate: fails the build if line coverage of the product contracts drops below
 * the threshold. Hardhat reports coverage but cannot enforce a minimum on its own.
 *
 * Reads coverage/lcov.info (written by `hardhat test --coverage`).
 * Run: node scripts/check-coverage.ts
 */
import { readFileSync } from 'node:fs';

const THRESHOLD = 95;

let found = 0;
let hit = 0;
for (const line of readFileSync('coverage/lcov.info', 'utf8').split(/\r?\n/)) {
  if (!line.startsWith('DA:')) continue;
  found += 1;
  if (!line.endsWith(',0')) hit += 1;
}

const percent = found === 0 ? 0 : (hit * 100) / found;
console.log(`Line coverage: ${percent.toFixed(2)}% (${String(hit)}/${String(found)} lines)`);

if (found === 0 || percent < THRESHOLD) {
  console.error(`Below the ${String(THRESHOLD)}% minimum.`);
  process.exit(1);
}
