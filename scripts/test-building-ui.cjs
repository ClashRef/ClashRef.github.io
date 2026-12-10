const {chromium, webkit} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const ids = ['defenses', 'traps', 'army', 'resource', 'walls', 'townhall', 'crafted', 'supercharge', 'bbdefenses', 'bbtraps', 'bbbuildings', 'bbwalls'];
// ?preview=all also loads any update-preview copies (data/next/), so read what the page reads.
const nextFile = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root, 'data/categories.json'))).groups.flatMap(g => g.cats).filter(c => c.next).map(c => [c.id, c.next]));
// Units shown inside a group tile ("groupOf"; Town Hall's Guardians predate the field) aren't on the category page.
const grouped = (cat) => new Set(cat.units.some(u => u.groupOf) ? cat.units.flatMap(u => u.groupOf || []) : cat.id === 'townhall' ? ['Longshot', 'Smasher', 'Logger'] : []);
const cats = Object.fromEntries(ids.map(id => [id, JSON.parse(fs.readFileSync(path.join(root, nextFile[id] || `data/${id}.json`)))]));
function expectedImage(u, level, hall) {
  return (level === 1 && u.townHallImages?.[hall]?.url) || u.levelImages?.[level * (u.imageLevelMultiplier || 1)]?.url || u.staticImage?.url || u.av;
}
(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({...engine === chromium ? {channel: 'msedge'} : {}, headless: true});
    try {
      for (const width of [320, 390, 760]) {
        const page = await browser.newPage({viewport: {width, height: 900}});
        await page.addInitScript(() => localStorage.setItem('cr.th', '18'));
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.hostname === 'static.wikia.nocookie.net') return route.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="300"><rect width="120" height="300" fill="#aaa"/></svg>'});
          if (url.hostname !== 'clash.test') return route.abort();
          const file = path.join(root, decodeURIComponent(url.pathname).slice(1) || 'index.html');
          const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : 'text/html';
          return route.fulfill({body: fs.readFileSync(file), contentType});
        });
        await page.goto('https://clash.test/?preview=all');
        for (const id of ids) {
          const cat = cats[id];
          const displayed = [...(id === "defenses" ? cats.walls.units : id === "bbdefenses" ? cats.bbwalls.units : []), ...cat.units.filter(u=>!grouped(cat).has(u.n))];
          await page.evaluate(id => {location.hash = `#/c/${id}`;}, id);
          // Walls have no page of their own: they lead the Defenses pages (checked there), so their link opens those.
          const host = {walls: 'defenses', bbwalls: 'bbdefenses'}[id];
          await page.waitForFunction(({label, host}) => document.querySelector('#title').textContent === label && (!host || location.hash === `#/c/${host}`), {label: host ? cats[host].label : cat.label, host});
          for (const hall of host ? [] : id.startsWith('bb') ? [3, 10] : [3, 18]) {
            await page.evaluate(({id, hall}) => {
              if (id.startsWith('bb')) {
                const select = document.querySelector('#reviewHall'); select.value = hall; select.dispatchEvent(new Event('change'));
              } else {
                const select = document.querySelector('#thSel'); select.value = hall; select.dispatchEvent(new Event('change'));
              }
            }, {id, hall});
            await page.waitForFunction(count => document.querySelectorAll('.tile.building').length === count, displayed.length);
            for (const u of displayed) {
              const index = displayed.indexOf(u);
              const tile = page.locator('.tile.building').nth(index);
              const max = u.hallByLevel ? Math.max(0, ...Object.entries(u.hallByLevel).filter(([, h]) => h <= hall).map(([l]) => +l)) : null;
              const level = max || Math.min(...Object.keys(u.hallByLevel || {1: 1}).map(Number));
              assert.equal(await tile.locator('img').getAttribute('src'), expectedImage(u, level, hall), `${id}/${u.n} hall ${hall}`);
              const unlock = u.hallByLevel ? Math.min(...Object.values(u.hallByLevel)) : u.unlockHall;
              const removed = u.removedAtTH && hall >= u.removedAtTH;
              if (removed) assert((await tile.innerText()).includes(u.removedLabel || `Removed at TH ${u.removedAtTH}`), `${id}/${u.n} removed at hall ${hall}`);
              else if (unlock > hall) assert((await tile.innerText()).includes(`Unlock at ${id.startsWith('bb') ? 'BH' : 'TH'} ${unlock}`));
              if (u.quantityByHall && hall >= unlock) assert((await tile.innerText()).includes(`Qty ${Math.max(0,...Object.entries(u.quantityByHall).filter(([h])=>+h<=hall).map(([,q])=>q))}`));
              const quantity = u.quantityByHall ? Math.max(0,...Object.entries(u.quantityByHall).filter(([h])=>+h<=hall).map(([,q])=>q)) : null;
              const full = quantity !== null ? quantity > 0 && quantity === Math.max(...Object.values(u.quantityByHall)) : max > 0 && max === Math.max(...Object.keys(u.hallByLevel).map(Number)) && !(u.removedAtTH && hall >= u.removedAtTH) && !u.placeholderOnly;
              assert.equal(await tile.locator('.sub:not(.qty).full-max').count(), full ? 1 : 0);
              // Walls also show their piece count on the left, below the level pill when both won't fit on one line.
              const pieces = u.countByHall && hall >= unlock ? Math.max(0,...Object.entries(u.countByHall).filter(([h])=>+h<=hall).map(([,q])=>q)) : 0;
              assert.equal(await tile.locator('.sub.qty').count(), pieces ? 1 : 0, `${id}/${u.n} qty pill at hall ${hall}`);
              if (pieces) {
                assert.equal(await tile.locator('.sub.qty').innerText(), `Qty ${pieces}`);
                const [q, l, t] = await Promise.all(['.sub.qty', '.sub:not(.qty)', ''].map(s => (s ? tile.locator(s) : tile).boundingBox()));
                assert(q.x - t.x < 8 && (q.x + q.width <= l.x || q.y >= l.y + l.height), `${engine.name()} ${width}px ${id}/${u.n} pills don't overlap`);
              }
            }
            const failures = await page.locator('.tile.building').evaluateAll(cards => cards.flatMap(card => {
              const b = card.getBoundingClientRect(), label = card.querySelector('.lbl').getBoundingClientRect(), art = card.querySelector('.tile-art').getBoundingClientRect();
              const im = card.querySelector('img'), image = im.getBoundingClientRect();
              const range = document.createRange(); range.selectNodeContents(card.querySelector('.lbl'));
              return Math.abs(label.left - b.left - 2) > 1 || Math.abs(label.right - b.right + 2) > 1 || Math.abs(label.top - art.bottom) > 1 || getComputedStyle(im).objectFit !== 'contain' || image.bottom > label.top || [...range.getClientRects()].some(r => r.bottom > b.bottom - 2 || r.left < label.left || r.right > label.right) ? [card.textContent] : [];
            }));
            assert.deepEqual(failures, [], `${engine.name()} ${width}px ${id} aligned labels and contained images`);
          }
          const u = cat.units.find(u => u.hallByLevel);
          await page.evaluate(({id, name}) => {location.hash = `#/c/${id}/${encodeURIComponent(name)}`;}, {id, name: u.n});
          await page.locator('.hero .imgs.single').waitFor();
          assert.equal(await page.locator('.hero .imgs img').count(), 1);
          assert.equal(await page.locator('.hero .av').count(), 0);
          const before = await page.locator('.hero .imgs').boundingBox();
          if (await page.locator('#lvDown').isEnabled()) await page.locator('#lvDown').click();
          const after = await page.locator('.hero .imgs').boundingBox();
          assert.equal(after.x, before.x); assert.equal(after.width, before.width); assert.equal(after.height, before.height);
          if (id.startsWith('bb')) assert((await page.locator('.lvnum small').innerText()).includes('BH10'));
          await page.locator('[data-tab="images"]').click();
          const captions = await page.locator('figcaption').allTextContents();
          assert(captions.every(text => !/\.(?:png|webp|jpg)/i.test(text)));
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
        await page.evaluate(()=>{S.tab='stats';location.hash='#/c/bbbuildings/B.O.B%20Control';});
        await page.locator('.wrap-table').waitFor();
        assert.equal(await page.locator('.wrap-table tbody tr').count(),5);
        assert((await page.locator('.wrap-table').innerText()).includes('combined level of 45'));
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        for(const [id,name,display] of [['bbbuildings','Gold Mine/Builder Base','Gold Mine'],['townhall','Town Hall/Giga Weapon','Giga Weapon']]) {
          await page.evaluate(({id,name})=>location.hash=`#/c/${id}/${encodeURIComponent(name)}`,{id,name});
          await page.waitForFunction(display=>document.querySelector('#title').textContent===display,display);
          assert(await page.locator('#title').evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1),`Entire title fits without clipping: ${engine.name()} ${width}px ${display} ${JSON.stringify(await page.locator('#title').evaluate(el=>({sw:el.scrollWidth,cw:el.clientWidth,sh:el.scrollHeight,ch:el.clientHeight,css:getComputedStyle(el).cssText})))}`);
        }
        await page.evaluate(()=>location.hash='#/c/townhall');
        await page.waitForFunction(()=>document.querySelectorAll('.equipment-group').length===1);
        assert.deepEqual(await page.locator('.equipment-group').allTextContents(),['Town Hall weapons']);
        assert((await page.locator('.grid.units > a').first().getAttribute('href')).endsWith('/Town%20Hall'));
        await page.locator('a[href="#/c/townhall?group=guardians"]').click();
        await page.waitForFunction(()=>document.querySelector('#title').textContent==='Guardians');
        assert.equal(await page.locator('.tile.unit').count(),3);
        await page.locator('.tile.unit').first().click();
        await page.waitForFunction(()=>document.querySelector('#title').textContent==='Longshot');
        await page.locator('#back').click();
        await page.waitForFunction(()=>document.querySelector('#title').textContent==='Guardians');
        assert.equal(await page.locator('.tile.unit').count(),3);
        await page.locator('#back').click();
        await page.waitForFunction(()=>document.querySelector('#title').textContent==='Town Hall');
        await page.locator('a[href="#/c/townhall/Town%20Hall%2FGiga%20Weapon"]').click();
        await page.locator('.hero').waitFor();
        await page.evaluate(()=>{const select=document.querySelector('#thSel');select.value='15';select.dispatchEvent(new Event('change'));});
        await page.waitForFunction(()=>document.querySelector('.lvnum').firstChild.textContent.trim()==='TH15 - Giga Inferno');
        assert((await page.locator('.hero .lv').getAttribute('src')).includes('Giga_Inferno15.png'));
        await page.locator('#lvUp').click();
        assert.equal(await page.locator('.level-unlock').textContent(),'Unlocks at TH 16');
        assert((await page.locator('.hero .lv').getAttribute('src')).includes('Giga_Inferno16.png'));
        await page.evaluate(()=>{const select=document.querySelector('#thSel');select.value='12';select.dispatchEvent(new Event('change'));});
        await page.waitForFunction(()=>document.querySelector('.lvnum').firstChild.textContent.trim()==='TH12 - Giga Tesla');
        const giga=cats.townhall.units.find(u=>u.n==='Town Hall/Giga Weapon');
        assert.equal(await page.locator('.hero .lv').getAttribute('src'),giga.levelImages['12'].url);
        assert.deepEqual((await page.locator('.tblwrap').first().locator('tbody tr').first().locator('td').allTextContents()).slice(0,5),['12','Giga Tesla','140','70','0.5s']);
        await page.locator('#lvUp').click();
        assert.equal(await page.locator('.level-unlock').textContent(),'Unlocks at TH 13');
        await page.locator('#back').click();
        await page.locator('.grid.units').waitFor();
        await page.locator('.grid.units > a').first().click();
        await page.locator('.hero').waitFor();
        assert.deepEqual((await page.locator('h3.sec').allTextContents()).slice(0,3),['Upgrade stats','Loot Modifications','Town Hall and Event Loot']);
        const hallTable=page.locator('.tblwrap').first();
        assert.equal(await hallTable.locator('th[aria-label="Gold/Elixir capacity (each)"] img').count(),2);
        assert.equal(await hallTable.locator('th[aria-label="Dark Elixir capacity"] img').count(),1);
        assert.equal(await hallTable.locator('th[aria-label="Total Gold/Elixir storage (each)"] img').count(),2);
        assert.deepEqual((await hallTable.locator('th').evaluateAll(cells=>cells.map(c=>c.getAttribute('aria-label')))).slice(-2),['Maximum Number of Buildings Available*','Maximum Number of Traps Available']);
        assert.deepEqual(errors, []);
        await page.close();
      }
      console.log(`${engine.name()}: all 12 building sections at 320/390/760px, low/max halls, single detail images, captions, and gold max badges passed`);
    } finally {await browser.close();}
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
