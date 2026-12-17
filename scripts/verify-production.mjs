import { readdirSync } from 'node:fs';
import { join } from 'node:path';
const forbidden = new Set(['playwright', 'playwright-core', 'puppeteer', 'puppeteer-core']);
let modules = 0;
function inspect(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (forbidden.has(entry.name) && directory.endsWith('/node_modules'))
      throw new Error('Production dependency found: ' + join(directory, entry.name));
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') modules++;
      inspect(join(directory, entry.name));
    }
  }
}
inspect(process.argv[2] ?? '/app');
if (!modules) throw new Error('No production dependency tree found');
console.log('Verified production installation without Playwright and Puppeteer');
