// Browser tests on another port, so several checkouts can be tested side by side:
// E2E_PORT=8081 node node_modules/playwright/cli.js test -c scripts/offline/playwright-port.config.js e2e/x.spec.js --project=…
import { fileURLToPath } from 'node:url';
import base from '../../playwright.config.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const config = JSON.parse(JSON.stringify(base).replaceAll('8080', process.env.E2E_PORT ?? '8080'));
config.testDir = `${root}e2e`;
config.outputDir = `${root}test-results/port-${process.env.E2E_PORT ?? 8080}`; // a parallel run must not delete it
config.webServer.cwd = root;
export default config;
