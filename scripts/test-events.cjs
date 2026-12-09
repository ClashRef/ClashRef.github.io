// Event schedule checks. No browser needed: node scripts/test-events.cjs
// Validates the <script id="events"> list in index.html and the start/end logic in app.js.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// 1. The schedule in index.html is valid.
const match = read('index.html').match(/<script type="application\/json" id="events">([\s\S]*?)<\/script>/);
assert(match, 'index.html has <script type="application/json" id="events">');
let events;
try { events = JSON.parse(match[1]); } catch (e) { assert.fail(`Event schedule is not valid JSON: ${e.message}`); }
assert(Array.isArray(events), 'Event schedule is a list');

const make = () => ({innerHTML:'',textContent:'',value:'',hidden:false,style:{},dataset:{},classList:{contains:()=>false,toggle:()=>false},querySelectorAll:()=>[],setAttribute(){},insertAdjacentHTML(){},focus(){},setSelectionRange(){}});
const elements = new Map();
const document = {querySelector(s) { if (!elements.has(s)) elements.set(s, make()); return elements.get(s); }};
const ctx = vm.createContext({document, location:{search:'', hash:'#/', hostname:'clash.test'}, localStorage:{getItem:()=>null, setItem(){}}, URLSearchParams, console, Date, window:{addEventListener(){}, scrollTo(){}}, fetch: async () => ({ok:false})});
vm.runInContext(read('app.js').replace(/render\(\);\s*$/, ''), ctx);
const time = (value, end) => vm.runInContext(`eventTime(${JSON.stringify(value)}, ${end})`, ctx);
const active = (list, now) => vm.runInContext(`activeEvents(${JSON.stringify(list)}, ${now}).map((e) => e.name)`, ctx).join(',');

const categoryIds = JSON.parse(read('data/categories.json')).groups.flatMap((g) => g.cats.map((c) => c.id));
for (const e of events) {
  const label = `Event "${e.name}"`;
  assert(typeof e.name === 'string' && e.name.trim(), 'Every event has a name');
  for (const key of ['start', 'end']) assert(Number.isFinite(time(e[key], key === 'end')), `${label}: ${key} "${e[key]}" must be YYYY-MM-DD or an ISO date-time`);
  assert(time(e.end, true) >= time(e.start, false), `${label}: end is before start`);
  assert(typeof e.banner === 'string' && e.banner.trim(), `${label}: needs banner text`);
  assert(e.banner.length <= 160, `${label}: banner text is long (${e.banner.length} chars); keep it to about two lines on a phone`);
  assert(!/[<>]|&\w+;/.test(e.banner), `${label}: banner is plain text, not HTML (write & and –, not &amp; or &#8211;)`);
  for (const key of ['costMultiplier', 'timeMultiplier']) {
    if (key in e) assert(typeof e[key] === 'number' && e[key] > 0 && e[key] <= 1, `${label}: ${key} must be a number above 0 and at most 1 (0.5 = 50% off)`);
  }
  const discounts = 'costMultiplier' in e || 'timeMultiplier' in e;
  if (discounts || 'categories' in e) {
    assert(discounts, `${label}: categories only make sense with costMultiplier or timeMultiplier`);
    assert(Array.isArray(e.categories) && e.categories.length, `${label}: list the category ids the discount covers in "categories"`);
    const bad = e.categories.filter((id) => !categoryIds.includes(id));
    assert.deepEqual(bad, [], `${label}: unknown category id(s) ${bad} (see data/categories.json)`);
  }
  const unknown = Object.keys(e).filter((k) => !['name', 'start', 'end', 'banner', 'costMultiplier', 'timeMultiplier', 'categories'].includes(k));
  assert.deepEqual(unknown, [], `${label}: unknown field(s) ${unknown}`);
}

// 2. Start and end are inclusive, in the visitor's local day for date-only values.
const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const jam = {name: 'Jam', start: '2026-11-01', end: '2026-11-15', banner: 'x', costMultiplier: 0.5, timeMultiplier: 0.5};
assert.equal(active([jam], at(2026, 10, 31, 23, 59)), '', 'Not shown before the start day');
assert.equal(active([jam], at(2026, 11, 1, 0, 0)), 'Jam', 'Shown from the start of the start day');
assert.equal(active([jam], at(2026, 11, 15, 23, 59)), 'Jam', 'Shown through the end day');
assert.equal(active([jam], at(2026, 11, 16, 0, 0)), '', 'Gone the day after it ends');
const exact = {...jam, end: '2026-11-15T08:00:00Z'};
assert.equal(active([exact], Date.parse('2026-11-15T07:59:00Z')), 'Jam', 'Exact end time: still shown just before');
assert.equal(active([exact], Date.parse('2026-11-15T08:01:00Z')), '', 'Exact end time: gone just after');
assert.equal(active([{...jam, end: 'soon'}], at(2026, 11, 5)), '', 'Bad dates never show');
assert.equal(active([jam, {...jam, name: 'Later', start: '2026-12-01', end: '2026-12-07'}], at(2026, 12, 3)), 'Later', 'Scheduled events start on their own');

// 3. Discounts: Gold Pass from settings, events only when switched on and only in their categories.
const run = (code) => vm.runInContext(code, ctx);
const jamOn = JSON.stringify({...jam, categories: ['elixir', 'defenses']});
const discounts = (catId, gp, on) => JSON.parse(run(`JSON.stringify((() => { DISCOUNT_EVENTS.length = 0; DISCOUNT_EVENTS.push(${jamOn}); S.gp = ${gp}; S.events = new Set(${on ? '["Jam"]' : '[]'}); const d = discountsFor(${JSON.stringify(catId)}); return [d.cost, d.time, d.list.map((x) => x.label).join(" + ")]; })())`));
assert.deepEqual(discounts('elixir', 0, false), [1, 1, ''], 'No discount by default');
assert.deepEqual(discounts('elixir', 20, false), [0.8, 0.8, 'Gold Pass 20%'], 'Gold Pass alone');
assert.deepEqual(discounts('elixir', 20, true).map((v) => typeof v === 'number' ? +v.toFixed(6) : v), [0.4, 0.4, 'Gold Pass 20% + Jam 50% off'], 'Gold Pass and event multiply: 60% off');
assert.deepEqual(discounts('bbtroops', 20, true), [0.8, 0.8, 'Gold Pass 20%'], 'Events only cover their categories');
assert.deepEqual(discounts('equip', 20, true), [1, 1, ''], 'Gold Pass never covers equipment');
const value = (v, kind, m) => run(`discountValue(${JSON.stringify(v)}, ${JSON.stringify(kind)}, {cost: ${m}, time: ${m}})`);
assert.equal(value('1,000,000', 'cost', 0.8), '800,000');
assert.equal(value(215000, 'cost', 0.85), '182,750');
assert.equal(value('5d 12h', 'time', 0.8), '4d 9h 36m');
assert.equal(value('30s', 'time', 0.5), '15s');
for (const keep of ['N/A', 'TBA', 'Instant', '-', '1,000 (x2)']) assert.equal(value(keep, 'cost', 0.5), null, `${keep} is left as is`);
assert.equal(value('1,000', 'cost', 1), null, 'Nothing changes without a discount');
const kind = (c) => run(`discountKind(${JSON.stringify(c)})`);
for (const c of ['Cost (Gold)', 'Build Cost (Elixir) / Build Cost', 'Research Cost (Dark Elixir)', 'Base Research Cost (Elixir)', 'Upgrade Cost (Dark Elixir)', 'Gear Up Cost (Gold)', 'Cumulative Cost (Gold / Elixir)', 'Cost']) assert.equal(kind(c), 'cost', c);
for (const c of ['Build Time', 'Research Time', 'Upgrade Time', 'Base Research Time', 'Gear Up Time']) assert.equal(kind(c), 'time', c);
for (const c of ['Cost (Wall Ring)', 'Boost Cost (Dark Elixir)', 'Boost Time', 'Freeze Time', 'Time to Fill', 'Hitpoints']) assert.equal(kind(c), '', c);
run('DISCOUNT_EVENTS.length = 0; S.gp = 0; S.events = new Set();');
assert.equal(run('discountSummary("elixir")'), 'Normal values. Set your Gold Pass boost in settings (TH button).');

const now = Date.now();
const running = events.filter((e) => time(e.start, false) <= now && now <= time(e.end, true)).map((e) => e.name);
const upcoming = events.filter((e) => time(e.start, false) > now).map((e) => e.name);
const ended = events.filter((e) => time(e.end, true) < now).map((e) => e.name);
console.log(`Event schedule OK: ${events.length} event(s). Running now: ${running.join(', ') || 'none'}. Upcoming: ${upcoming.join(', ') || 'none'}. Ended: ${ended.join(', ') || 'none'}.`);
