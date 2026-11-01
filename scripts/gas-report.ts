/**
 * Turns Hardhat's gas statistics (reports/raw/gas.json, from `--gas-stats-json`) into
 * reports/gas/index.html. Only product contracts are listed; the test helpers under
 * contracts/test are left out.
 *
 * Run: node scripts/gas-report.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

interface Stats {
  min: number;
  max: number;
  avg: number;
  median: number;
  count: number;
}

interface GasJson {
  contracts: Record<
    string,
    {
      sourceName: string;
      contractName: string;
      deployment?: Stats & { runtimeSize: number };
      functions: Record<string, Stats>;
    }
  >;
}

const gas = JSON.parse(readFileSync('reports/raw/gas.json', 'utf8')) as GasJson;
const contracts = Object.values(gas.contracts).filter(
  (c) => !c.sourceName.startsWith('contracts/test/'),
);

const escape = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);
const n = (value: number): string => Math.round(value).toLocaleString('en-US');

const sections = contracts
  .map((c) => {
    const rows = Object.entries(c.functions)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([name, s]) =>
          `<tr><td>${escape(name)}</td><td>${n(s.min)}</td><td>${n(s.avg)}</td><td>${n(s.median)}</td><td>${n(s.max)}</td><td>${String(s.count)}</td></tr>`,
      )
      .join('\n');
    const deploy = c.deployment
      ? `<p>Deployment: ${n(c.deployment.avg)} gas · runtime bytecode ${n(c.deployment.runtimeSize)} bytes (limit 24,576)</p>`
      : '';
    return `<h2>${escape(c.contractName)}</h2>
<p class="src">${escape(c.sourceName)}</p>
${deploy}
<table>
<thead><tr><th>Function</th><th>Min</th><th>Avg</th><th>Median</th><th>Max</th><th>Calls</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`;
  })
  .join('\n');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gas report · stakehouse-contracts</title>
<style>
  body { margin: 0; padding: 40px 16px; background: #f3f2ee; color: #121418;
         font: 14px/1.6 ui-monospace, 'JetBrains Mono', monospace; }
  main { max-width: 860px; margin: 0 auto; }
  h1 { font-size: 28px; margin: 0 0 4px; }
  .src, p { color: #5a5d64; margin: 0 0 12px; }
  table { width: 100%; border-collapse: collapse; background: #fff; margin-bottom: 32px; }
  th, td { text-align: right; padding: 8px 12px; border-bottom: 1px solid #d3d0c6; }
  th:first-child, td:first-child { text-align: left; }
  th { color: #5a5d64; font-weight: 500; }
  .wrap { overflow-x: auto; }
</style>
</head>
<body>
<main>
<h1>Gas report</h1>
<p>Gas used per call during the test run (Hardhat --gas-stats). Generated ${new Date().toISOString()}.</p>
<div class="wrap">
${sections}
</div>
</main>
</body>
</html>
`;

mkdirSync('reports/gas', { recursive: true });
writeFileSync('reports/gas/index.html', html);
console.log(`reports/gas/index.html → ${String(contracts.length)} contract(s)`);
