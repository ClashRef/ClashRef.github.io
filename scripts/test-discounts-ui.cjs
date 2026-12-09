// Gold Pass and event discounts in a real browser. Needs Playwright: node scripts/test-discounts-ui.cjs
// Serves the site with a test event running today, covering only heroes and defenses.
const {chromium, webkit} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const testEvent = [{name: 'Test Jam', start: '2000-01-01', end: '2099-12-31', costMultiplier: 0.5, timeMultiplier: 0.5,
  categories: ['heroes', 'defenses'], banner: 'Test Jam: 50% off upgrade costs & times.'}];
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
  .replace(/(<script type="application\/json" id="events">)[\s\S]*?(<\/script>)/, `$1${JSON.stringify(testEvent)}$2`);

(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch(engine === chromium ? {channel: 'msedge', headless: true} : {headless: true});
    try {
      for (const width of [320, 390]) {
        const page = await browser.newPage({viewport: {width, height: 800}});
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addInitScript(() => { if (!localStorage.getItem('cr.th')) localStorage.setItem('cr.th', '19'); });
        await page.route('**/*', (route) => {
          const url = new URL(route.request().url());
          if (url.hostname !== 'clash.test') return route.abort();
          if (url.pathname === '/') return route.fulfill({body: index, contentType: 'text/html'});
          const file = path.join(root, decodeURIComponent(url.pathname).slice(1));
          const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : 'text/html';
          return route.fulfill({body: fs.readFileSync(file), contentType});
        });
        // Hash-only navigations keep the old page around, so also wait for the new title.
        const open = async (hash, title, ready = '.tblwrap') => {
          await page.goto('https://clash.test/' + hash);
          await page.waitForFunction((t) => document.querySelector('#title').textContent === t, title);
          await page.locator(ready).first().waitFor();
        };
        const king86 = () => page.locator('tr[data-l="86"] td.cost').innerText();
        const setGoldPass = async (pct) => {
          if (await page.locator('#settings').isHidden()) await page.locator('#settingsBtn').click();
          await page.locator('#gpSel').selectOption(pct);
        };

        // Normal values until something is switched on.
        await open('#/c/heroes/Barbarian%20King', 'Barbarian King');
        assert.equal(await king86(), '215,000');
        assert.equal(await page.locator('.disc').count(), 0);
        assert.equal(await page.locator('.hja-btn').innerText(), 'Apply');

        // Gold Pass 20%.
        await setGoldPass('20');
        assert.equal(await king86(), '172,000');
        assert.equal(await page.locator('tr[data-l="86"] td.cost .disc').getAttribute('title'), 'Normal: 215,000');
        assert.equal(await page.locator('tr[data-l="86"] td:nth-child(3)').innerText(), '4d 19h 12m', '6d at 80%');

        // Event from the banner stacks: 0.8 x 0.5.
        await page.locator('.hja-btn').click();
        assert.equal(await king86(), '86,000');
        assert.equal(await page.locator('.hja-btn').getAttribute('aria-pressed'), 'true');
        assert(await page.locator('#eventToggles input').isChecked(), 'Settings checkbox follows the banner');
        assert.equal(await page.locator('.note', {hasText: 'Green values include Gold Pass 20% + Test Jam 50% off'}).count(), 1);

        // Wiki-table pages: defenses get both, Builder Base only the Gold Pass, equipment neither.
        await open('#/c/defenses/Cannon', 'Cannon', 'tr[data-review-level="2"]');
        assert.equal(await page.locator('tr[data-review-level="2"] td.cost').first().innerText(), '400');
        await open('#/c/bbtroops/Raged%20Barbarian', 'Raged Barbarian', 'tr[data-review-level="3"]');
        assert.equal(await page.locator('tr[data-review-level="3"] td.cost').first().innerText(), '5,600');
        await open('#/c/equip/Barbarian%20Puppet', 'Barbarian Puppet', 'tr[data-review-level="2"]');
        assert.equal(await page.locator('.disc').count(), 0, 'Equipment is never discounted');
        assert.equal(await page.locator('.note', {hasText: "Gold Pass boosts don't apply to equipment"}).count(), 1);

        // Choices survive a reload; a Gold Pass choice from an earlier season doesn't.
        await open('#/c/heroes/Barbarian%20King', 'Barbarian King');
        assert.equal(await king86(), '86,000');
        if (await page.locator('#settings').isHidden()) await page.locator('#settingsBtn').click();
        await page.locator('#eventToggles input').click();
        assert.equal(await king86(), '172,000');
        await page.evaluate(() => localStorage.setItem('cr.gp', JSON.stringify({pct: 20, season: '2000-1'})));
        await page.reload(); await page.locator('.tblwrap').first().waitFor();
        assert.equal(await king86(), '215,000');
        assert.equal(await page.locator('#gpSel').inputValue(), '0');

        // The banner button fits on a phone.
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal scroll');
        assert(await page.locator('.hja-btn').evaluate((b) => b.getBoundingClientRect().right <= innerWidth));
        assert.deepEqual(errors, []);
        await page.close();
      }
      console.log(`${engine.name()}: Gold Pass, event stacking, category scope, persistence and phone banner passed`);
    } finally { await browser.close(); }
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
