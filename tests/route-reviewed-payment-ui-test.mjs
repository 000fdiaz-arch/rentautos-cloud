import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
const owner = '11111111-1111-4111-8111-111111111111';
const item = { clientId: 'd19', unitId: 'D19', clientName: 'ISRAEL', routeAssignment: 'PTY',
  assignedDelta: 'delta1', zone: 'Radial', releaseAmount: 84, pendingAmount: 119,
  overdueBalance: 84, rentAmount: 35, daysLate: 4, publishedAt: '2026-12-21T16:34:24Z',
  routeStartedAt: '2026-12-21T16:34:24Z', partialDecisionAt: '2026-12-21T17:26:01Z', partialDecisionRentAmount: 35 };
const report = { id: 'report-d19', user_id: owner, client_id: 'd19', published_at: item.publishedAt,
  snapshot: item, amount: 35.19, method: 'bank', status: 'confirmed', cash_amount: 0, bank_amount: 35.19,
  confirmed_cash_amount: 0, confirmed_bank_amount: 35.19, confirmed_bank_received_amount: 35.19,
  confirmed_bank_savings_amount: 0, bank_confirmed_visually_at: '2026-12-21T17:22:48Z',
  reported_at: '2026-12-21T17:16:32Z', confirmed_at: '2026-12-21T17:22:48Z', reporter_name: 'admin',
  bank_settled_payment_id: null, confirmed_payment_id: null };
const browser = await chromium.launch({headless: true});
try {
  for (const version of ['RouteSearchPage', 'RouteSearchLegacyPage', 'RouteSearchV2Page']) {
    const contents = `import React from 'react';import {createRoot} from 'react-dom/client';
      import Page from './src/pages/${version}';import './src/styles.css';
      createRoot(document.getElementById('root')).render(<Page dataOwnerUserId='${owner}'
        currentUserId='${owner}' currentUserEmail='admin@example.test' isAdmin={true}
        clients={[]} payments={[]} readOnly={false} canRemoveFromRoute={true} />);`;
    const built = await build({stdin: {contents, resolveDir: process.cwd(), loader: 'tsx'}, bundle: true,
      write: false, outdir: 'virtual', format: 'iife', jsx: 'automatic', loader: {'.png': 'dataurl', '.svg': 'dataurl'},
      define: {'import.meta.env': JSON.stringify({DEV: true, PROD: false, VITE_PERSISTENCE_MODE: 'SUPABASE_ONLY',
        VITE_SUPABASE_URL: 'https://route-tests.invalid', VITE_SUPABASE_ANON_KEY: 'synthetic-test-key'})}});
    const js = built.outputFiles.find(f => f.path.endsWith('.js')).text;
    const css = built.outputFiles.find(f => f.path.endsWith('.css')).text;
    const page = await browser.newPage({viewport: {width: 1280, height: 900}});
    await page.clock.install({time: new Date('2026-12-21T17:39:00Z')});
    const errors = [], writes = [];
    let reports = [report];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.pathname === '/test') return route.fulfill({contentType: 'text/html',
        body: `<style>${css}</style><div id="root"></div><script>${js.replaceAll('</script', '<\\/script')}</script>`});
      if (url.hostname !== 'route-tests.invalid') return route.abort();
      if (url.pathname.endsWith('/rpc/cxc_v2_refresh_payment_observations')) return route.fulfill({status: 204});
      if (url.pathname.endsWith('/rpc/refresh_daily_route_minimums')) return route.fulfill({json: 0});
      if (request.method() !== 'GET') { writes.push(url.pathname); return route.abort(); }
      if (url.pathname.endsWith('/active_route_items_cloud')) return route.fulfill({json: [{client_id: 'd19', data: item, in_custody: false}]});
      if (url.pathname.endsWith('/route_payment_reports') || url.pathname.endsWith('/cxc_v2_route_payment_reports')) return route.fulfill({json:
        url.searchParams.get('status') === 'eq.review' ? [] : reports});
      return route.fulfill({json: []});
    });
    await page.goto('http://127.0.0.1:5174/test');
    const work = page.getByRole('button', {name: 'Trabajo (1)', exact: true});
    await work.waitFor();
    await page.getByRole('button', {name: 'Pagos por revisar (0)', exact: true}).waitFor();
    await work.click();
    await page.getByText('Pendiente para liberar · Debe pagar más', {exact: true}).waitFor();
    assert.equal(await page.locator('.route-collection-tag').filter({hasText: 'Decisión pendiente'}).count(), 0);
    await page.reload();
    await work.waitFor();
    await page.getByText('Pendiente para liberar · Debe pagar más', {exact: true}).waitFor();
    reports = [report, {...report, id: 'new-report', amount: 10, bank_amount: 10, confirmed_bank_amount: 10,
      confirmed_bank_received_amount: 10, reported_at: '2026-12-21T17:30:00Z',
      confirmed_at: '2026-12-21T17:31:00Z', bank_confirmed_visually_at: '2026-12-21T17:31:00Z'}];
    await page.getByRole('button', {name: 'Actualizar', exact: true}).click();
    const review = page.getByRole('button', {name: 'Pagos por revisar (1)', exact: true});
    await review.waitFor();
    await review.click();
    await page.locator('.route-collection-tag').filter({hasText: 'Decisión pendiente'}).waitFor();
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    console.log('PASS ' + version + ': D19 stays reviewed after reload; a new bank payment requires a new decision.');
    await page.close();
  }
} finally { await browser.close(); }
