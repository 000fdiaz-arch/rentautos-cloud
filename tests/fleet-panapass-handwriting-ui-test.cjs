const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const url = process.env.FLEET_TEST_URL || 'http://127.0.0.1:5197';
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
    await page.goto(url + '/tests/fixtures/fleet-workspace.html');
    const results = await page.evaluate(async () => {
      const { readPanapassHandwriting } = await import('/src/pages/controlUnits/fleetPanapassHandwriting.ts');
      const makePage = (text = 'No. de Panapass') => ({ blocks: [{ paragraphs: [{ lines: [{ text,
        bbox: { x0: 40, x1: 250, y0: 140, y1: 160 }, words: [
          { text: 'No.', bbox: { x0: 40, x1: 80, y0: 140, y1: 160 } },
          { text: 'de', bbox: { x0: 90, x1: 110, y0: 140, y1: 160 } },
          { text: text.includes('Panapass') ? 'Panapass' : 'contraseña', bbox: { x0: 120, x1: 250, y0: 140, y1: 160 } }
        ] }] }] }] });
      function sample(numbers, color = '#202080', options = {}) {
        const canvas = document.createElement('canvas'); canvas.width = 1400; canvas.height = 1000;
        const ctx = canvas.getContext('2d'); ctx.fillStyle = options.background || 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        const draw = (number, x, y, height = 50) => { ctx.strokeStyle = color; ctx.lineWidth = 5; ctx.lineCap = 'round';
          for (const digit of number) { ctx.beginPath(); if (digit === '0') ctx.ellipse(x + 18, y + height / 2, 14, height / 2, 0, 0, Math.PI * 2);
            else { ctx.moveTo(x + 7, y + height); ctx.lineTo(x + 29, y); } ctx.stroke(); x += 42; }
        };
        draw('11111111', 300, 15); // Phone/sticker outside the account row.
        draw('11111111', 300, 270); // Password outside the account row.
        if (options.nearbyPassword) draw('00111111', 300, 185, 30);
        numbers.forEach((number, index) => draw(number, 300 + index * 570, options.y ?? 115, options.height ?? 50));
        return canvas.toDataURL();
      }
      const results = {};
      results.blue = await readPanapassHandwriting(sample(['1111111']), makePage());
      results.black = await readPanapassHandwriting(sample(['1111111'], '#202020'), makePage());
      results.leadingZeros = await readPanapassHandwriting(sample(['00111111']), makePage());
      results.blank = await readPanapassHandwriting(sample([]), makePage());
      results.short = await readPanapassHandwriting(sample(['111111']), makePage());
      results.unrelatedLabel = await readPanapassHandwriting(sample(['1111111']), makePage('No. de contraseña'));
      results.ambiguous = await readPanapassHandwriting(sample(['1111111', '00111111']), makePage());
      // Reproduce oversized writing on carbon-copy forms: the old crop ended
      // at y=180, cutting off digits that continue into the second box row.
      results.overflow = await readPanapassHandwriting(sample(['0011111'], '#202080', { y: 105, height: 100, background: '#efabc9' }), makePage());
      results.nearbyPassword = await readPanapassHandwriting(sample(['1111111'], '#202080', { nearbyPassword: true }), makePage());
      results.passwordOnly = await readPanapassHandwriting(sample([], '#202080', { nearbyPassword: true }), makePage());
      results.stillClipped = await readPanapassHandwriting(sample(['0011111'], '#202080', { y: 105, height: 150 }), makePage());
      return results;
    });
    assert.equal(results.blue, '1111111'); assert.equal(results.black, '1111111');
    assert.equal(results.leadingZeros, '00111111');
    assert.equal(results.overflow, '0011111', 'Keep complete oversized digits on a pink form.');
    assert.equal(results.nearbyPassword, '1111111', 'Keep the account when another number is in the password row.');
    for (const key of ['blank', 'short', 'unrelatedLabel', 'ambiguous', 'passwordOnly', 'stillClipped']) assert.equal(results[key], undefined, key);
    assert.deepEqual(errors, []);
    console.log('PASS handwriting: blue/black strokes, oversized digits on pink forms, leading zeros; ignore phone/password, clipped numbers and ambiguous accounts.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
