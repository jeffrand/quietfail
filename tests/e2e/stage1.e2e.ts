import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import { openDatabase } from '../../src/server/db/database.js';
import { createApp } from '../../src/server/app.js';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`E2E Assertion Failed: ${message}`);
  }
}

async function startSubpathProxy(targetPort: number): Promise<{ server: http.Server; port: number }> {
  // Simulates Mission Control reverse proxy mounted at /preview/quietfail/
  // Explicitly strips Cookie and Authorization headers to verify X-Session-Token fallback!
  const proxyServer = http.createServer((req, res) => {
    const incomingUrl = req.url ?? '/';
    if (!incomingUrl.startsWith('/preview/quietfail')) {
      res.writeHead(404);
      res.end('Not mounted');
      return;
    }

    const strippedPath = incomingUrl.slice('/preview/quietfail'.length) || '/';
    const forwardHeaders: Record<string, string | string[] | undefined> = { ...req.headers };
    delete forwardHeaders.cookie;
    delete forwardHeaders.authorization;
    forwardHeaders.host = `127.0.0.1:${targetPort}`;

    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: targetPort,
        path: strippedPath,
        method: req.method,
        headers: forwardHeaders
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', (err) => {
      res.writeHead(502);
      res.end(`Proxy error: ${err.message}`);
    });

    req.pipe(proxyReq);
  });

  await new Promise<void>((resolve) => {
    proxyServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = proxyServer.address() as AddressInfo;
  return { server: proxyServer, port: addr.port };
}

async function launchBrowser() {
  const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const executablePath = fs.existsSync(macChrome) ? macChrome : undefined;
  return chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-gpu']
  });
}

async function run() {
  const clientDistDir = path.resolve(process.cwd(), 'dist', 'client');
  assert(
    fs.existsSync(path.join(clientDistDir, 'index.html')),
    'dist/client/index.html missing — run `npm run build` before E2E tests'
  );

  const db = openDatabase({ dbPath: ':memory:', seed: true });
  const app = createApp({ db, clientDistDir });
  const appServer = http.createServer(app);
  await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', () => resolve()));
  const appPort = (appServer.address() as AddressInfo).port;
  const directUrl = `http://127.0.0.1:${appPort}/`;

  const proxy = await startSubpathProxy(appPort);
  const subpathUrl = `http://127.0.0.1:${proxy.port}/preview/quietfail/`;

  const browser = await launchBrowser();

  try {
    // =========================================================================
    // 1. Desktop (1440x900) on Direct Localhost
    // =========================================================================
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      const pageErrors: string[] = [];
      const failedRequests: string[] = [];

      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('response', (res) => {
        if (res.status() >= 400 && !res.url().includes('/api/auth/me')) {
          failedRequests.push(`${res.status()} ${res.url()}`);
        }
      });

      await page.goto(directUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('.monitors-table tbody tr');

      const rowCount = await page.locator('.monitors-table tbody tr').count();
      assert(rowCount === 9, `Expected 9 seeded monitors on desktop, got ${rowCount}`);

      // Verify zero horizontal overflow
      const overflowDesktop = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      assert(!overflowDesktop, 'Desktop (1440x900) has horizontal overflow');

      // Verify seeded runaway & silent banners visible
      await page.getByText('Runaway loop on Lead Enrichment & Scoring Webhook').waitFor();
      await page.getByText('Silent failure on Order Fulfillment -> ShipStation Sync').waitFor();

      // Test folder filtering
      await page.getByRole('button', { name: /Acme RevOps/i }).click();
      const acmeRows = await page.locator('.monitors-table tbody tr').count();
      assert(acmeRows === 3, `Expected 3 monitors in Acme RevOps, got ${acmeRows}`);
      await page.getByRole('button', { name: 'All Folders' }).click();

      // Test Quick Ping button on first healthy monitor
      const hubspotRow = page.locator('tr', { hasText: 'HubSpot -> Stripe Invoice Sync' });
      await hubspotRow.getByRole('button', { name: 'Test Ping' }).click();
      await page.getByText(/Pinged HubSpot -> Stripe Invoice Sync/i).waitFor();

      // Open Snippets Drawer & verify copy-paste snippets
      await hubspotRow.getByRole('button', { name: 'Snippets' }).click();
      await page.getByText('Webhook / Heartbeat URL').waitFor();
      const pingUrlText = await page.locator('.url-box code').innerText();
      assert(
        pingUrlText.includes('/api/ping/qf_live_acme_hubspot_stripe'),
        `Unexpected ping URL in drawer: ${pingUrlText}`
      );
      await page.getByRole('tab', { name: 'curl' }).click();
      const curlCode = await page.locator('.code-block code').innerText();
      assert(curlCode.includes('curl -fsS'), 'Expected curl snippet');
      await page.getByRole('button', { name: 'Close drawer' }).click();

      // Create a new monitor via modal and test-ping it
      await page.getByRole('button', { name: 'New Monitor' }).click();
      await page.getByLabel('Workflow name').fill('Billing Reconciliation Cron');
      await page.getByLabel('Platform').selectOption('cron');
      await page.getByRole('button', { name: /Create monitor/i }).click();
      await page.getByText('Billing Reconciliation Cron').first().waitFor();
      await page.getByRole('button', { name: 'Send Test Ping' }).click();
      await page.getByText(/Ping recorded/i).waitFor();
      await page.getByRole('button', { name: 'Close drawer' }).click();

      // Check Folders & Team tab
      await page.getByRole('button', { name: /Folders & Team/i }).click();
      await page.getByText('Unlimited Responder Directory (4)').waitFor();
      await page.getByText('Maya Chen').first().waitFor();

      // Test Sign Out -> Create Agency Account -> Session Persistence across Reload
      await page.getByRole('button', { name: 'Sign out' }).click();
      await page.getByRole('tab', { name: 'Create agency account' }).click();
      await page.getByLabel('Agency or ops workspace name').fill('PulseGuard Ops');
      await page.getByLabel('Your full name').fill('Samira Patel');
      await page.getByLabel('Work email').fill('samira@pulseguard.test');
      await page.getByLabel('Password').fill('PulseGuard123!');
      await page.getByRole('button', { name: 'Create agency account' }).click();
      await page.getByText(/PulseGuard Ops/).waitFor();

      // Reload & verify session persists
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByText(/PulseGuard Ops/).waitFor();

      assert(pageErrors.length === 0, `Desktop page errors: ${pageErrors.join('; ')}`);
      assert(failedRequests.length === 0, `Desktop failed requests: ${failedRequests.join('; ')}`);
      await context.close();
      console.log('✓ Desktop (1440x900) direct localhost E2E passed');
    }

    // =========================================================================
    // 2. Subpath Proxy (/preview/quietfail/ with Cookie+Auth stripped) + Mobile (390x844)
    // =========================================================================
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const pageErrors: string[] = [];
      const failedRequests: string[] = [];

      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('response', (res) => {
        if (res.status() >= 400 && !res.url().includes('/api/auth/me')) {
          failedRequests.push(`${res.status()} ${res.url()}`);
        }
      });

      await page.goto(subpathUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('.monitors-table tbody tr');

      // Verify X-Session-Token was saved in localStorage and survives reload even with Cookies stripped!
      const token = await page.evaluate(() => window.localStorage.getItem('qf_session_token'));
      assert(Boolean(token), 'Expected qf_session_token in localStorage under subpath proxy');

      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('.monitors-table tbody tr');

      const rowCount = await page.locator('.monitors-table tbody tr').count();
      assert(rowCount >= 9, `Expected >=9 monitors under subpath proxy, got ${rowCount}`);

      // Verify zero horizontal overflow on mobile 390x844
      const overflowMobile = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      assert(!overflowMobile, 'Mobile (390x844) has horizontal overflow');

      // Verify snippet URL preserves /preview/quietfail/ subpath
      const firstRow = page.locator('.monitors-table tbody tr').first();
      await firstRow.getByRole('button', { name: 'Snippets' }).click();
      const subpathPingUrl = await page.locator('.url-box code').innerText();
      assert(
        subpathPingUrl.includes('/preview/quietfail/api/ping/'),
        `Expected subpath ping URL to contain /preview/quietfail/api/ping/, got ${subpathPingUrl}`
      );

      // Send test ping over subpath proxy
      await page.getByRole('button', { name: 'Send Test Ping' }).click();
      await page.getByText(/Ping recorded/i).waitFor();

      assert(pageErrors.length === 0, `Subpath/mobile page errors: ${pageErrors.join('; ')}`);
      assert(
        failedRequests.length === 0,
        `Subpath/mobile failed requests: ${failedRequests.join('; ')}`
      );
      await context.close();
      console.log('✓ Mobile (390x844) + /preview/quietfail/ cookie-stripped proxy E2E passed');
    }
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => proxy.server.close(() => resolve()));
    await new Promise<void>((resolve) => appServer.close(() => resolve()));
    db.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
