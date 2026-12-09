# Checking Clash Ref for out-of-date data (instructions for AI agents)

Use this when asked to check the site for changes, verify its data, or bring it up to date with the game. It covers running the checker, deciding what each finding means, what the checker can't see, keeping the event banner accurate, previewing an announced update, and, only when the user asks, fixing the data and publishing it.

The site is https://clashref.github.io, a static GitHub Pages site deployed from `main` of `ClashRef/ClashRef.github.io`. There is no build step. Data lives in `data/*.json`; `app.js` renders it.

## Ground rules

1. **Report first.** The default job is to run the check and report. Edit `data/` only if the user asked you to fix things. Commit and push only if the user asked you to publish or "push live". If the request is ambiguous, report and ask.
2. **Pushing to `main` publishes immediately.** There is no staging site and no review step, so never push unverified values.
3. **Values must be normal, current game values.** Never use event discounts (Hammer Jam, Gold Pass, boosts); `data/` holds normal costs and times, and the site applies discounts only on screen, when a visitor chooses them. Event-only levels belong in `specialLevelTables`, not the normal tables.
4. **Sources, in order of trust:**
   - **Game data** for upgrade costs, times, the Lab/Hero Hall/Pet House/Blacksmith level needed, HP and DPS (ore costs for equipment). These come from exports of the game's own files, pinned in `scripts/game-data-manifest.json` and applied by `scripts/import-game-data.py` (section 0). Use only those two pinned exports; other dumps and JSON repos vary in quality, and some list each cost one level off.
   - **The Clash of Clans Fandom wiki** (through its API; the checker does this) for everything else, and for items the exports don't have: supercharges, crafted defenses, Town Hall weapons, Guardians, Hero Banner and squad abilities.
   - **Supercell's patch notes** at https://supercell.com/en/games/clashofclans/blog/ to cross-check anything significant.
5. **The wiki can be wrong.** It lags game updates by days, has typos, and is occasionally vandalized; a full comparison in Dec 2026 found about 40 wiki errors in upgrade values. A difference is a lead, not proof. Never overwrite a game-data cell with a wiki value. See "Triage" below.
6. **Never run `--accept` on your own.** It hides differences permanently. Only record ones the user has agreed are intentional.

## 0. Bring game data up to date

```
python scripts/import-game-data.py            # compare data/ with the pinned exports; exit code 1 if anything differs
python scripts/import-game-data.py --latest   # compare with the newest export versions instead
python scripts/import-game-data.py --latest --apply   # write them, pin the new versions, rebuild levels.json
```

Run it after every game update, or when the checker reports a new level the site lacks. The exports usually update within a day or two of a game update: if `--latest` finds nothing new right after an update, wait for them rather than taking the wiki's numbers. Treat `--apply` like any other data edit (only when the user asked for fixes). It also rewrites the manifest's list of cells that come from the game data.

The import only writes an item's main upgrade table, and other tables only where they repeat the main table's value; alternate modes (gear-ups, supercharges, a second attack mode, a Hog Glider's rider) keep their own wiki values. It also recomputes equipment ore totals. Columns derived from a game value but not in the exports (for example damage per hit) need a manual update: see "When a value changes, also check" below.

## 1. Run the checker

Requires Python 3.9+ and BeautifulSoup (`pip install beautifulsoup4`). Run from the repo root:

```
python scripts/check-wiki.py              # full check, about a minute
python scripts/check-wiki.py --no-images  # skip the 1,300+ image links (about 30 s)
python scripts/check-wiki.py --offline    # re-run against the last download (fast, for re-checking after edits)
```

Exit code 0 means nothing to report and 1 means findings. Outputs, all in the git-ignored `.wiki-check/` folder:

- `findings.json`, the machine-readable results. Read this one. Keys:
  - `values`: one entry per item, `{cat, item, page, diffs}`. Each diff has a `kind`: `changed` (with `table`, `row`, `column`, `site`, `wiki`), `new row on wiki` (a level the site lacks, often a new max level), or `row only on site` (a level the wiki lacks).
  - `new`: wiki menu items the site doesn't have.
  - `gamedata`: cells the site takes from the game data where the wiki shows something else. For information only: they don't fail the check and need no change. If the wiki's value later turns out right, the game exports will show it after the next import.
  - `tables`: site tables the checker couldn't match to a wiki table, usually because the wiki page's layout changed.
  - `images`: hotlinked image URLs that no longer return 200.
  - `errors`: pages that failed to download.
- `report.html`, the same results for a person, with links to each wiki page and its edit history.
- `pages.json`, the downloaded wiki tables. Useful for looking at the full wiki table behind a finding.

Values in `findings.json` are normalized: commas removed, dashes and "N/A" made empty, footnote marks stripped. Look at `data/` for the site's exact text before editing.

Differences already accepted are listed in `scripts/wiki-check-accepted.json` and hidden. Each one reappears if either value changes.

## 2. Triage each finding

For each difference, decide which of these it is before doing anything:

| What you see | Usually means | Do |
|---|---|---|
| `changed`, and the wiki value appears on the item's page **and** agrees with a related page (the building's own page, the Laboratory, Hero Hall or Blacksmith page, or patch notes) | Real game change, or the site was stale | Fix (step 3) |
| `changed` on one page only, contradicted elsewhere | Wiki mistake or mid-edit | Report; don't fix |
| `new row on wiki` with a number above the site's max | New level released | Fix, including the extra fields in step 3 |
| `new row on wiki` whose level ends in `*` | Usually an event-only level | Belongs in `specialLevelTables` only if confirmed event-only |
| `row only on site` | Level removed, or a wiki typo | Check the wiki table in `pages.json` and patch notes |
| Many differences in one table at once | Wiki restructured the table | Compare by hand before trusting any of them |
| `tables` entry | Wiki page layout changed | Check that item by hand |
| `new` entry | A new troop or building, or a menu entry that isn't an item | See "Adding a new item" |
| `images` entry | Wiki renamed or replaced the file | Find the new URL (step 3, Images) |

Known, already-reviewed cases. Report these as "known" rather than as new problems:

- **Inferno Dragon level 12, "row only on site":** the wiki lists level 11 twice. The site's level 12 is correct per Supercell's TH18 release notes (see `SUPER_TROOPS_VERIFICATION.md`).
- **Grand Warden level 1 upgrade cost (wiki 1,000,000, site none):** no other hero has a level-1 cost on the wiki. This is likely a wiki error and was left for the owner to decide.
- **Barbarian King level 1 Town Hall (site 4, wiki 6):** the wiki has three level-1 rows for different Town Halls. The site's older data format holds one row per level and shows the TH6 stats with the TH4 unlock.

## 3. Fixing data (only when asked)

### Edit rules

- Edit only the specific values that changed. **Don't re-run the bulk importers** (`import-clash-wiki.py`, `refine-clash-wiki.py`, `map-clash-halls.py`, `verify-equipment.py`, `verify-super-troops.py`). They rewrite whole files, reset hand-written notes, and read a wiki cache in the system temp folder (`clash-wiki-review`) that never expires.
- Edit JSON with a script (load, change, dump), never with find-and-replace on raw text, and write it back in the file's **exact existing format**. Otherwise the diff becomes the whole file:

| File | Write with (Python) |
|---|---|
| `heroes.json` | `json.dumps(d, ensure_ascii=True, separators=(",", ":"))`, no trailing newline |
| `elixir.json` | `json.dumps(d, ensure_ascii=False, separators=(",", ":"))`, no trailing newline |
| `categories.json` | `json.dumps(d, ensure_ascii=False, indent=1) + "\n"` |
| `levels.json` | Don't edit; it's generated (see Verify) |
| every other `data/*.json` | `json.dumps(d, ensure_ascii=False, indent=2) + "\n"` |

  Always read and write with `encoding="utf-8"`. After writing, `git diff --stat` should show only the lines you meant to change.
- Copy the site's existing style for the cell: keep commas in numbers ("1,500,000"), time format ("1d 12h"), and "N/A" where neighbours use it.

### The two data formats

**Most categories (`"format": "wiki-review-v1"`).** Each unit has:

- `tables`: `{heading, columns, rows}` copied from the wiki. Rows are lists of strings; the first column is usually `Level`. Fix values here.
- `hallByLevel`: `{"level": TH or BH}`, the minimum hall for each level. **It drives the max-level badges, the TH picker and the "To max" totals, so update it whenever a level is added or its hall requirement changes.** Derive it from the table's "Town Hall Level Required" column, or through the building the table names (Laboratory, Blacksmith, Pet House and so on) using that building's own hall requirements in `army.json` or `bbbuildings.json`.
- Optional extras:
  - `levelImages`: `{"level": {url, file}}`, per-level pictures.
  - `specialLevelTables`: event-only levels.
  - `lowerTownHallStats`: equipment stats capped at lower Town Halls.
  - `quantityByHall`: count of an item per hall, for Hero Banners.
  - `unverified` and `note`: verification notes shown to visitors.

**Elixir Troops (`elixir.json`) and Heroes (`heroes.json`).** These use a compact layout described by `rowLayout` at the top of each file:

- Each unit's `c` is its stat column names. `l` is its rows: `[level, ...one value per c, cost, time, requirement level]`; Heroes add a Town Hall level at the end.
- Numbers are numbers, not strings. A level-1 cost of `0` with an empty time means "unlocked, not upgraded".
- Elixir troops get their TH from the Laboratory level plus `thOffset`.
- Heroes also have `hhmax` (max level per Hero Hall level) and a file-level `hhTH` (Hero Hall to Town Hall). Update both when hero caps change.
- Info-tab fields are not checked by the script:
  - `hs`: housing space
  - `ms`: movement speed
  - `sp`: attack speed
  - `rg`: range
  - `tg`: preferred target
  - `at`: attack type
  - `ex`: extra rows
  - `ch`: last balance change date
  - `u`: unlock TH
  - `b`: unlock building level

### When a value changes, also check

- **New level:**
  - Add the row.
  - Add the `hallByLevel` entry (or, in the compact format, the requirement column).
  - Add a level image if the wiki has one (`levelImages`, or `img` ranges in the compact format).
  - Check the max-level tables on the Town Hall item in `townhall.json` (its four "… Maximum Levels" tables: resource, army, defense and trap buildings) for that building.
- **Hall requirement changed:** update `hallByLevel` and the matching Town Hall "… Maximum Levels" table.
- **Balance change in the compact format:** update `ch`.
- **DPS changed by the game-data import:** update damage per hit to match where it's derived from DPS (DPS × attack speed; equal to DPS for one-second attacks such as Super Hog Rider). The wiki check then flags the old wiki value; ask the user before recording it as reviewed.
- **Item renamed:** update its `n` and the key in `scripts/info-copy.txt`, then rebuild Info (see below). Also update any `SEARCH_ALIASES` key in `app.js`; `scripts/test-search.cjs` fails if an alias names a missing item.
- **New Town Hall level:**
  - Raise `MAX_TH` in `app.js`.
  - Add the TH columns and rows the wiki adds.
  - Update `hhTH` in `heroes.json`.
  - Expect most categories to change. Report scope to the user before starting.
- **New Builder Hall level:** the BH picker is hard-coded to 10 in `reviewHallControl` in `app.js`.
- **Data refresh dates:** after a real data update, bump the "read <date>" and "patch notes through <date>" text in `footer()` in `app.js`, plus the category's `updated` field.

### Images

Find a new URL with the wiki API:

```
https://clashofclans.fandom.com/api.php?action=query&titles=File:<Name>.png&prop=imageinfo&iiprop=url&format=json
```

Check that it returns 200 **without a referrer** (`curl -s -o /dev/null -w "%{http_code}" <url>`). Hotlink from `static.wikia.nocookie.net` like the existing URLs; don't download images into the repo. Use square icons for troops, spells, siege machines, pets and equipment, and building art for buildings.

### Adding a new item

Only do this when the user asks; it's a content decision.

1. Add the unit to the right `data/<category>.json` in that file's format, with every table, `hallByLevel`, `av` (icon) and `source`.
2. Add a line to the matching `[category]` section of `scripts/info-copy.txt` in the form `Name|overview|practical use`.
3. Run `python scripts/build-info.py`. It fetches source revisions using `curl.exe`, so it needs Windows or a `curl.exe` on PATH. `node scripts/test-clash.cjs` fails if an item lacks Info copy.
4. If it's a genuinely new kind of thing (not a new troop in an existing category), stop and ask; it may need a new category in `categories.json`.

## 4. What the checker can't see (check by hand)

Mention in your report which of these you checked, or say you didn't:

- **Tables the site builds from several wiki pages.** They're listed in `SITE_BUILT_TABLES` in `scripts/check-wiki.py`:

  | Table | Item | Built from |
  |---|---|---|
  | "Unlock requirements" | each of the 17 Super Troops | the base troop's page |
  | "Upgrade stats" | Town Hall, Builder Hall, B.O.B Control | their pages |
  | "Hero Banner availability" | Hero Banner | Hero Hall |
  | "Giga Weapon by Town Hall" | Giga Weapon | the Giga Tesla and Giga Inferno pages |
  | "Bomb Rush by ability level" | Battle Copter | its page |
  | "Summoned skeleton…" (two tables) | Skeleton Trap | its page |

- **Compact-format Info fields** (Elixir Troops and Heroes). The list is under "The two data formats" above.
- **Hero equipment lists and pets** in `heroes.json` (`eq`, `pets`). Changes when new equipment launches.
- **Info-tab descriptions** in `data/info.json` (source: `scripts/info-copy.txt`). They describe abilities in words. Re-read them when an ability, not just a number, changes.
- **Things Supercell announces before the wiki catches up.** When the user mentions an update, read the patch notes and compare directly. For an announced update that isn't out yet, see section 6.
- **Events and the event banner.** The checker knows nothing about events. Always do section 5; the schedule in `index.html` handles start and end dates automatically.
- **New images** for new levels. The checker only tests links that already exist.

## 5. Events that change costs or times, and the banner

`data/` always holds **normal** costs and times. Visitors choose discounts themselves, and the site applies them on screen (in green, with the normal value in the tooltip):

- **Gold Pass boost** (settings: None, 10%, 15% or 20%) lowers costs and times everywhere except equipment, including the Builder Base and pets. The choice resets when the month changes. It's handled in `app.js` (`GOLD_PASS_EXCLUDED`), not in the event list.
- **Events** that discount appear in the banner with an "Apply" button and as a checkbox in settings, both off by default. An event's discount only covers the categories listed in its entry.

Discounts multiply: a 20% Gold Pass with Hammer Jam's 50% is 0.8 × 0.5 = 60% off.

Events are **scheduled**, not switched on and off by hand. Each event has a start and end date, and the site shows its banner and discount notes only during that window. An ended event disappears by itself, and an event added ahead of time appears on its start date with no further edit. Do this check on every run, even when the checker reports nothing.

### Find out what's happening

1. Get today's date from the system (`date`), not from memory.
2. Find any event that is running now, or starts within about a day, and changes something the site shows:
   - upgrade or research costs or times for buildings, Laboratory research, heroes, pets or equipment;
   - Super Troop boost costs;
   - event-only levels, or equipment sold in an event shop.

   Ignore cosmetics and loot or reward events. Gold Pass boosts are a visitor setting, not an event; only report it if Supercell changes the boost steps or what the boosts cover.
3. Where to look:
   - Supercell's news and patch notes at https://supercell.com/en/games/clashofclans/blog/
   - The wiki. Search it with `https://clashofclans.fandom.com/api.php?action=query&list=search&srsearch=<event name>&format=json`, then read the event's page through `action=parse` like other pages.
   - The user, who may have seen the in-game event calendar.
4. For each relevant event, record its exact start and end dates (and time zone, if given), what it discounts (which parts of the game), and by how much. If you can't confirm the dates from a source, say so and don't add or remove a banner.

### The event schedule

Everything about events lives in one place: the `<script type="application/json" id="events">` list near the top of `index.html`. **Don't edit `app.js` or the banner markup for events.** The banner text, the "To max" estimate and the source note under each detail page all come from this list.

```json
[
  {"name": "Hammer Jam", "start": "2026-11-01", "end": "2026-11-15", "costMultiplier": 0.5, "timeMultiplier": 0.5,
   "categories": ["elixir", "dark", "super", "espells", "dspells", "siege", "heroes", "pets", "squads", "defenses", "traps", "army", "resource", "walls", "townhall"],
   "banner": "Hammer Jam (Nov 1–15): 50% off upgrade costs & times in the Home Village."}
]
```

| Field | Meaning |
|---|---|
| `name` | Event name, used in the notes ("With Hammer Jam's 50% off…"). |
| `start`, `end` | Inclusive. `YYYY-MM-DD` means that day in the visitor's own time zone. For an exact cut-off, use an ISO time such as `2026-11-15T08:00:00Z`. |
| `banner` | Plain text, not HTML: write `&` and `–` directly. Keep it short; it shows two lines on a phone with a chevron to expand. The site adds the "Apply" button after it. Pattern: `<Event> (<Mon D>–<D>): <N>% off upgrade costs & times in <where>.` |
| `costMultiplier`, `timeMultiplier` | Optional. The share that is paid: `0.5` means 50% off and `0.7` means 30% off. Include only what the event actually discounts. Leave both out for an event that doesn't discount (no Apply button is shown). |
| `categories` | Required with a multiplier. The category ids from `data/categories.json` the discount covers. Hammer Jam, for example, covers the Home Village but not supercharges, crafted defenses or equipment. If different parts of the game get different discounts, add one entry per discount, each with its own categories and short banner. |

If two events overlap, both banners show, each with its own Apply button.

### What to do

- **New event found:** propose the entry to the user (name, dates, discount, banner text) before adding it, since every visitor sees it. Once they agree, add it to the list, even if it starts days later; it switches on by itself.
- **Event dates or discount changed** (extended, or announced differently): update its entry.
- **Event ended:** nothing is required, because it has already disappeared. To keep the list tidy, delete entries that ended more than about a month ago.
- **Unsure about dates or time zone:** say so in your report and don't add the entry. A date-only `end` stays up through the end of that day everywhere, which errs on the safe side.
- **The event changes the data itself.** This is a data change (section 3):
  - Event-only levels go in `specialLevelTables`.
  - Equipment sold in an event shop belongs in that item's "Unlock Requirement" text.
  - **Never write discounted numbers into `data/`.**

After editing the schedule, run `node scripts/test-events.cjs`. It checks the list is valid (dates, multipliers, plain-text banner, length) and prints which events are running, upcoming or ended. Only `index.html` changes, so no `?v=` bump is needed; the schedule is read in the browser, so even a cached copy of the page hides an ended event on time. Publish only if the user asked.

## 6. Preview of an upcoming update

When Supercell has announced an update (sneak peeks) but it isn't out yet, the site can show it **only in preview mode** (`https://clashref.github.io/?preview=true`). The normal site never changes.

How it works:

- Wiki editors stage the update's new rows and changed values inside HTML comments (`<!-- ... -->`) until release day. `scripts/build-update-preview.py` reads each page's source, un-hides those values, has the wiki render the result, and applies only the differences that come from the staged content.
- It writes full copies of the changed categories to `data/next/<id>.json` and adds `"next": "data/next/<id>.json"` to those categories in `data/categories.json`. `app.js` loads them only with `?preview=true` (or `?preview=all`), raises the Town Hall picker to `NEXT_TH`, and shows `PREVIEW_BANNER`.
- Anything announced without numbers gets `TBA`. That covers new troop levels seen only in sneak-peek art, new hero levels from the Hero Hall caps, building levels implied by the Town Hall tables, and buildings known by name only. "To max" totals leave TBA upgrades out and say how many.
- `data/next/info.json` holds hand-written Info-tab descriptions for new items. The script never overwrites it.
- Hand-curated parts live as constants at the top of the script: `NEW_ITEMS`, `MERGE_NOTICES`, `GUARDIANS` (the Guardians get a group tile in Defenses at TH 19, and the Town Hall section shows them as "Moved to Defenses"), `TH_TROOPS` (the Town Hall's defending-troop modes) and `SQUADS` (a new category). A new category is marked `"previewOnly": true` in `categories.json`, so the normal home page never shows it, and the script removes it again if it's no longer built. Squads are read from the wiki's Squads page (names and avatars) and the Squad Barracks page (which level unlocks each squad, and the squad abilities). Individual squad pages don't exist yet, so troop counts, housing space and ability levels come from `SQUAD_VIDEO` (a Supercell creator's video, credited on each squad page; the wiki wins if it names a different ability). When the squad pages appear, read their stats from the wiki and drop `SQUAD_VIDEO`.
- Group tiles: any unit with `"groupOf": [names]` opens a list of those units (`#/c/<category>?group=<name>`), and the members don't appear on the category page itself. `"removedLabel"` and `"movedTo"` change a removed tile's text and link.
- Supercharges: the wiki says charges last "until a new level or a merged version for that Building becomes available", and they go for every player at once, not just those who can build the new level (after the TH 18 launch, TH 17 players lost their Mortar, Hidden Tesla, Inferno and Firespitter charges when those buildings got TH 18 levels in Feb 2026). So the script marks Supercharges as "Removed in the TH 19 update" at every Town Hall for any building that gains a level or merges away (`MERGE_NOTICES`). Buildings without new levels keep their charges at the current Town Hall requirement. New charges for the new Town Hall only appear once the wiki lists them; at the TH 18 launch some came on release day and the rest came in later balance updates.

Run it after each sneak peek (it rebuilds from `data/*.json` every time, so fixes to live data carry over):

```
python scripts/build-update-preview.py            # about a minute; writes data/next/ and categories.json
python scripts/build-update-preview.py --dry-run  # report only
python scripts/build-update-preview.py --offline  # rebuild from the last download (no wiki requests)
node scripts/test-update-preview.cjs
```

After the update comes out, editors un-hide the staged values page by page. Set `"released"` in `UPDATE` to the release time: each page edited after it is then compared with its last revision from before release, so published changes are kept as well as anything still staged. Tables whose wiki section moved or is mid-edit are left alone and listed under "Needs a look".

Every change is listed in `.wiki-check/update-preview.txt`. Read it before publishing. Look for wiki typos (the script fixes known ones in `TYPO_FIXES` and broken staged rows in `PAGE_PATCHES`) and for anything under "Needs a look". Settings for the update (name, Town Hall, release date, new items, extra notes) are constants at the top of the script. The wiki rate-limits quick repeat runs (HTTP 429); the script waits and retries, and `--offline` avoids it entirely.

**When the update ships:**

1. Run `python scripts/check-wiki.py`. The wiki now shows the new values openly, so they appear as normal findings. Fix `data/*.json` for real (section 3), adding the new items properly, and copy any descriptions you want from `data/next/info.json` into `data/info.json` and `scripts/info-copy.txt`.
2. Delete `data/next/`, remove every `"next"` field from `data/categories.json` (turn a `previewOnly` category into a normal one with a `"data"` file, or remove it), and in `app.js` remove the `PREVIEW_UPDATE` block (`NEXT_TH`, `PREVIEW_BANNER`, the `c.next` part of `categoryPath`, and the `data/next/info.json` merge in `loadInfo`). Set `MAX_TH` to the new Town Hall.
   In `data/supercharge.json`, remove the Supercharges the update retired (the preview marks them `removedAtTH`), and add any new ones the wiki's Supercharge page lists.
3. Verify (section 7) and publish only if the user asked.

Town Hall 19 shipped this way on Nov 17, 2026, with `TBA` left where the wiki had no values yet (heroes Minion Prince 96+, Grand Warden 86+, Royal Champion 56+, Dragon Duke 26+, the new Dark troop and Super Troop levels, Flame Flinger 6, Haste 8, Bat 9, X-Bow 14, Air Bomb 14, Skeleton Trap 6, the new collector/drill levels, Wall 20 and squad upgrade costs). `scripts/check-wiki.py` reports each one as the wiki fills it in. On Nov 20, 2026 the wiki had filled in the heroes, buildings, traps, squads and most new troop levels. Still TBA then: Minion 15, Witch 9, Lava Hound 9 cost, Ruin Witch 5, seven Super Troop levels that follow those base troops, Haste 8, Bat 9, Flame Flinger 6, Wall 20 and a few Wall Breaker and Yeti stats. By Nov 25, 2026 the wiki had all of them, and `UPDATE_NOTE` was set to `""`.

Known after the Nov 25 refresh (report as known):

- **Super Troop base research:** the Super Troop pages don't list it, so the checker can't compare it. It's copied from each base troop's row; after a base troop's research changes, update the matching Super Troop's table and `baseResearch`.
- **Town Hall max-level tables (army buildings and traps, TH 16-19):** the wiki's Town Hall page is behind. On Dec 9, 2026 the site was set to match each building's own hall requirements, which the game data confirms: Spell Factory 9 at TH 16 and 10 at TH 17-18, Barracks 19 at TH 17, Blacksmith 10 at TH 17 and 11 at TH 18-19, Giant Bomb 12, Seeking Air Mine 8 and Giga Bomb 4 at TH 18-19, Air Bomb 14 at TH 19. The wiki shows one lower for each. The other Town Hall table differences come from the wiki moving columns and merging rows, not from changed numbers.
- **Couldn't compare, on purpose (Dec 9, 2026):** Bat Spell's bat stats table (the wiki dropped it from the spell page; the site keeps the level 1 bat stats and now has a "Bat Level" column, 2 from spell level 9). Scattershot's Supercharges (its page dropped them, but the Supercharge page and Supercell's TH 19 notes keep them). Town Hall/Inferno Artillery (the wiki shows its single level without a Level column; the values match).
- **Supercharges category vs the Supercharge page:** the overview page still lists the old Mortar, Inferno Tower, Firespitter and Revenge Tower charge costs; each building's own page has the cut ones, which the site uses.
- **Longshot, Logger, Smasher levels 2-5:** the site uses Supercell's release-note costs; the wiki lists different ones.
- **Revenge Tower level 2 build time (one table):** the wiki shows 14d, longer than before the update; left at 11d.

## 7. Verify

After any data edit:

```
node scripts/test-events.cjs        # event schedule in index.html is valid
python scripts/build-levels.py      # regenerate data/levels.json (never hand-edit it)
python scripts/test-levels.py
node scripts/test-clash.cjs
node scripts/test-search.cjs
python scripts/check-wiki.py --offline   # your fixes should disappear from the findings
node scripts/test-update-preview.cjs     # only while data/next/ exists (section 6)
```

All must pass. If you changed `app.js`, `style.css` or `index.html`, also run the browser tests in `scripts/test-*.cjs`. They need Playwright (`npm i playwright`, `npx playwright install webkit`; Chromium tests use the installed Edge). Run them in both engines, and bump the `?v=` query on those files in `index.html`. Data-only changes need no version bump; the service worker (`sw.js`) fetches data network-first.

## 8. Publish (only when the user asked)

1. Make sure you're on `main` with a clean tree apart from your changes (`git status`). Don't commit `.wiki-check/`; it's git-ignored.
2. Commit only the files you changed. Use a message that says what changed and why. For example:

   ```
   Update Army Camp and Workshop caps for TH18 (wiki + Oct 2026 patch notes)
   ```

   End the message with any attribution lines your environment requires.
3. `git push origin main`. Never force-push.
4. Wait for the deploy: `gh run list --repo ClashRef/ClashRef.github.io --workflow pages.yml --limit 1`, then `gh run watch <id> --repo ClashRef/ClashRef.github.io --exit-status`. Make sure you're watching the run for your commit's SHA.
5. Confirm it's live. GitHub's CDN caches for about 10 minutes, so add a throwaway query string:

   ```
   curl -s "https://clashref.github.io/data/<file>.json?x=$RANDOM" | grep "<new value>"
   ```

The deploy publishes only `index.html`, `app.js`, `analytics.js`, `style.css`, `sw.js` and `data/` (see `.github/workflows/pages.yml`). Scripts and these docs are never published. If you add a new top-level site file, add it to that workflow.

## 9. Report back

Tell the user, briefly:

- What was checked: pages, items and images, and the date.
- Each real change found: item, level, old to new, source, and whether you fixed it.
- Each suspected wiki error, with why you think so.
- Event status: which events are running or scheduled (the `test-events.cjs` summary line), anything missing or wrong in the schedule, and what you changed or propose (section 5).
- If an update preview is live (section 6): what changed in it, and whether the update has shipped and the preview should be retired.
- Anything you couldn't check (section 4), and anything needing their decision.
- If you published: the commit SHA and that the live site shows the new values.
