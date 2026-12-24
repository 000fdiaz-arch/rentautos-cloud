import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const owner = '11111111-1111-4111-8111-111111111111';
const item = { clientId: 'abdiel', unitId: 'D99', clientName: 'ABDIEL', routeAssignment: 'PTY',
  assignedDelta: 'delta1', zone: 'Tocumen', releaseAmount: 204, pendingAmount: 204,
  overdueBalance: 204, rentAmount: 204, daysLate: 0, publishedAt: '2026-12-24T02:08:01Z',
  routeStartedAt: '2026-12-24T02:08:02Z' };
const receipt = { id: 'REC-55424', clientId: 'abdiel', clientUnit: 'D99', clientName: 'ABDIEL',
  dateApplied: '2026-12-23', createdAt: '2026-12-24T04:16:52Z', amountReceived: 204.99,
  appliedToRent: 204, paymentMethod: 'ACH Express' };
const browser = await chromium.launch({ headless: true });
try {
  for (const version of ['RouteSearchPage', 'RouteSearchLegacyPage', 'RouteSearchV2Page']) {
    const contents = `import React from 'react';import {createRoot} from 'react-dom/client';
      import Page from './src/pages/${version}';import './src/styles.css';
      createRoot(document.getElementById('root')).render(<Page dataOwnerUserId='${owner}'
        currentUserId='${owner}' currentUserEmail='admin@example.test' isAdmin={true}
        clients={[]} payments={${JSON.stringify([receipt])}} readOnly={false} canRemoveFromRoute={true} />);`;
    const built = await build({ stdin: { contents, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true,
      write: false, outdir: 'virtual', format: 'iife', jsx: 'automatic', loader: { '.png': 'dataurl', '.svg': 'dataurl' },
      define: { 'import.meta.env': JSON.stringify({ DEV: true, PROD: false, VITE_PERSISTENCE_MODE: 'SUPABASE_ONLY',
        VITE_SUPABASE_URL: 'https://route-tests.invalid', VITE_SUPABASE_ANON_KEY: 'synthetic-test-key' }) } });
    const js = built.outputFiles.find(f => f.path.endsWith('.js')).text;
    const css = built.outputFiles.find(f => f.path.endsWith('.css')).text;
    for (const time of ['2026-12-24T04:30:00Z', '2026-12-24T15:00:00Z']) {
      const page = await browser.newPage();
      await page.clock.install({ time: new Date(time) });
      const errors = [], writes = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.pathname === '/test') return route.fulfill({ contentType: 'text/html',
          body: `<style>${css}</style><div id="root"></div><script>${js.replaceAll('</script', '<\\/script')}</script>` });
        if (url.hostname !== 'route-tests.invalid') return route.abort();
        if (url.pathname.endsWith('/rpc/cxc_v2_refresh_payment_observations')) return route.fulfill({ status: 204 });
        if (url.pathname.endsWith('/rpc/refresh_daily_route_minimums')) return route.fulfill({json: 0});
      if (request.method() !== 'GET') { writes.push(url.pathname); return route.abort(); }
        if (url.pathname.endsWith('/active_route_items_cloud')) return route.fulfill({ json: [{ client_id: 'abdiel', data: item, in_custody: false }] });
        return route.fulfill({ json: [] });
      });
      await page.goto('http://127.0.0.1:5174/test');
      await page.getByRole('button', { name: 'Trabajo (0)', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Pagos por revisar (0)', exact: true }).waitFor();
      assert.equal(await page.locator('.route-collection-card').count(), 0);
      await page.reload();
      await page.getByRole('button', { name: 'Trabajo (0)', exact: true }).waitFor();
      assert.deepEqual(errors, []); assert.deepEqual(writes, []);
      await page.close();
    }
    console.log(`PASS ${version}: D99 stays outside route before/after Panama midnight and reload.`);
  }
} finally { await browser.close(); }
