// The in-app Back button returns to the page a link was tapped on: from every tile on every
// category and group page, and from the cross-links on detail pages (Super Troop <-> base troop,
// hero -> equipment, Town Hall -> Guardians). Walls open from Defenses and must not land on a
// standalone "Walls" page.
const {chromium, webkit} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({...engine === chromium ? {channel: 'msedge'} : {}, headless: true});
    try {
      const page = await browser.newPage({viewport: {width: 390, height: 800}});
      await page.addInitScript(() => localStorage.setItem('cr.th', '19'));
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.hostname === 'static.wikia.nocookie.net') return route.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'});
        if (url.hostname !== 'clash.test') return route.abort();
        const file = path.join(root, decodeURIComponent(url.pathname).slice(1) || 'index.html');
        const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : 'text/html';
        return route.fulfill({body: fs.readFileSync(file), contentType});
      });
      await page.goto('https://clash.test/');
      await page.waitForSelector('#app a.tile');
      const hash = () => page.evaluate(() => location.hash);
      // Pages draw from cached data, so a short pause after each hash change is enough.
      const go = async (h) => { await page.evaluate(h => { location.hash = h; }, h); await page.waitForTimeout(120); };
      const back = async () => { await page.click('#back'); await page.waitForTimeout(120); return hash(); };
      const links = () => page.evaluate(() => [...document.querySelectorAll('#app a[href^="#/c/"]')].map(a => a.getAttribute('href')));
      const queue = (await links()).filter(h => !/^#\/c\/[^/?]+\//.test(h)), seen = new Set(), failures = [];
      let checked = 0, crossChecked = 0;
      while (queue.length) {
        const start = queue.shift();
        if (seen.has(start)) continue;
        seen.add(start);
        await go(start);
        const origin = await hash();
        for (const href of await links()) {
          if (href.includes('group=')) queue.push(href);
          await go(origin); await go(href);
          const landed = await hash();
          if (/^#\/c\/[^/?]+\/[^?]/.test(landed)) for (const cross of await links()) {
            await go(landed); await go(cross);
            const returned = await back(); crossChecked++;
            if (returned !== landed) failures.push(`${landed} -> ${cross} -> Back -> ${returned}`);
          }
          await go(landed);
          const returned = await back(); checked++;
          if (returned !== origin) failures.push(`${origin} -> ${href} -> Back -> ${returned}`);
        }
      }
      await go('#/c/walls');
      assert.equal(await hash(), '#/c/defenses', 'the bare Walls link opens Defenses');
      await go('#/c/bbwalls');
      assert.equal(await hash(), '#/c/bbdefenses', 'the bare Builder Walls link opens Builder Base Defenses');
      assert.deepEqual(failures, [], `${engine.name()}: Back returns to the page the link was on`);
      assert.deepEqual(errors, []);
      console.log(`${engine.name()}: Back returned correctly from ${checked} tiles on ${seen.size} pages and ${crossChecked} detail-page links`);
    } finally {
      await browser.close();
    }
  }
})().catch(error => { console.error(error); process.exit(1); });
