"""Bring upgrade values in line with exports of the game's own files.

    python scripts/import-game-data.py               compare only; exit code 1 if anything differs
    python scripts/import-game-data.py --apply       write the differences into data/ and rebuild levels.json
    python scripts/import-game-data.py --latest      use the newest export versions (with --apply, pins them)
    python scripts/import-game-data.py --offline     reuse the last download

Sources, pinned to exact commits in scripts/game-data-manifest.json:
  - clashofclans.js src/util/units.json: troops, spells, heroes, pets, equipment, Builder Base troops and heroes
  - ClashKingAssets assets/static_data: buildings and traps (Home Village and Builder Base)
Both list each level's cost and time as the price to *reach* that level, like the site.
(clashy.py's static_data.json and ClashKing's troop/hero files list the price to upgrade
*out of* a level instead, one row off; don't use those here.)

Fields taken from the game data per category are in game_data.FIELDS: upgrade cost, time,
the Lab/Hero Hall/Pet House/Blacksmith level needed, HP and DPS (ore costs for equipment).
Everything else, and items the exports don't have (supercharges, crafted defenses, Town Hall
weapons, Guardians, Hero Banner, squad abilities), stays with the wiki. --apply also records
the managed cells in the manifest, and check-wiki.py then reports wiki disagreements on those
cells as information instead of as changes to make.
"""
import argparse, datetime, json, re, subprocess, sys, urllib.request
from collections import defaultdict

import game_data
from game_data import FIELDS, MANIFEST, ROOT, field_of, ranges

CACHE = ROOT / ".game-data"
UA = "ClashRefDataImport/1.0 (+https://clashref.github.io)"
DEFAULT_SOURCES = {
    "clashofclans.js": {"repo": "clashperk/clashofclans.js", "ref": "5bbbe062df00c5e172cecf732c6e2358da51f025",
                        "files": ["src/util/units.json"]},
    "ClashKingAssets": {"repo": "ClashKingInc/ClashKingAssets", "ref": "9446c022333c591c4cab4422d745f4e90b1d3b00",
                        "files": ["assets/static_data/buildings.json", "assets/static_data/traps.json"]},
}
UNIT_KIND = {  # site category -> (export list, village)
    "elixir": ("troops", "home"), "dark": ("troops", "home"), "siege": ("troops", "home"), "super": ("troops", "home"),
    "squads": ("troops", "home"), "bbtroops": ("troops", "builder_base"),
    "espells": ("spells", "home"), "dspells": ("spells", "home"),
    "heroes": ("heroes", "home"), "bbheroes": ("heroes", "builder_base"),
    "pets": ("pets", "home"), "equip": ("equipment", "home"),
}
BUILDING_VILLAGE = {"defenses": "home", "traps": "home", "army": "home", "resource": "home", "walls": "home", "townhall": "home",
                    "bbdefenses": "builderBase", "bbtraps": "builderBase", "bbbuildings": "builderBase", "bbwalls": "builderBase"}
REQ_KEYS = ("required_lab_level", "required_hero_tavern_level", "required_pet_house_level", "required_blacksmith_level")
EMPTY = {"", "N/A", "-", "–", "None", "Instant", "Free"}


def fetch_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def latest_ref(src):
    path = src["files"][0].rsplit("/", 1)[0]
    return fetch_json(f"https://api.github.com/repos/{src['repo']}/commits?path={path}&per_page=1")[0]["sha"]


def download(sources, offline):
    out = {}
    for name, src in sources.items():
        for f in src["files"]:
            target = CACHE / name / src["ref"] / f.rsplit("/", 1)[1]
            if not target.exists():
                if offline:
                    sys.exit(f"No saved copy of {name} {f} at {src['ref'][:10]}. Run once without --offline.")
                target.parent.mkdir(parents=True, exist_ok=True)
                with urllib.request.urlopen(urllib.request.Request(f"https://raw.githubusercontent.com/{src['repo']}/{src['ref']}/{f}", headers={"User-Agent": UA}), timeout=60) as r:
                    target.write_bytes(r.read())
            out[f.rsplit("/", 1)[1]] = json.loads(target.read_text(encoding="utf-8"))
    return out


# ---------- game values per item and level ----------
def unit_values(entry, cat_id):
    """level -> {field: value} for a clashofclans.js unit. The lowest level is the starting level, so it has no upgrade."""
    first = min(l["level"] for l in entry["levels"])
    out = {}
    for l in entry["levels"]:
        v = {}
        if l["level"] > first:
            if cat_id == "equip":
                v.update({k: l["upgrade_cost"].get(k, 0) for k in ("shiny_ore", "glowy_ore", "starry_ore")})
            else:
                v["cost"], v["time"] = l.get("upgrade_cost"), l.get("upgrade_time")
            req = next((l[k] for k in REQ_KEYS if l.get(k) is not None), None)
            if req is not None:
                v["req"] = req
        if l.get("hitpoints"):
            v["hp"] = l["hitpoints"]
        if l.get("dps"):
            v["dps"] = l["dps"]
        out[l["level"]] = {k: x for k, x in v.items() if x is not None}
    return out


def building_values(entry):
    first = min(l["level"] for l in entry["levels"])
    out = {}
    for l in entry["levels"]:
        v = {"cost": l.get("build_cost"), "time": l.get("build_time")} if l["level"] > first else {}
        if l.get("hitpoints"):
            v["hp"] = l["hitpoints"]
        out[l["level"]] = {k: x for k, x in v.items() if x is not None}
    return out


def pick_unit(units, name, village, site_max):
    """Event copies share a name (YEETer, Meteor Golem): prefer the one with the site's level count and real costs."""
    cands = [u for u in units if u["name"] == name and u.get("village_type", village) == village]
    cands.sort(key=lambda u: (max(l["level"] for l in u["levels"]) != site_max,
                              not any(l.get("upgrade_cost") for l in u["levels"]), len(u["levels"])))
    return cands[0] if cands else None


def norm(name):
    name = re.sub(r"/(?:Builder Base|Home Village)$", "", name)
    return {"walls": "wall"}.get(name.lower(), name.lower()).replace("’", "'")


# ---------- cells ----------
def number(v):
    s = str(v).strip().rstrip("*")
    if s in EMPTY:
        return 0
    return float(s.replace(",", "")) if re.fullmatch(r"-?\d[\d,]*(?:\.\d+)?", s) else None


def seconds(v):
    s = str(v).strip().rstrip("*")
    if s in EMPTY:
        return 0
    if not re.fullmatch(r"(?:\d+\s*[dhms]\s*)+", s):
        return None
    return sum(int(n) * {"d": 86400, "h": 3600, "m": 60, "s": 1}[u] for n, u in re.findall(r"(\d+)\s*([dhms])", s))


def duration(sec):
    parts = []
    for n, unit in ((86400, "d"), (3600, "h"), (60, "m"), (1, "s")):
        if sec >= n:
            parts.append(f"{sec // n}{unit}")
            sec %= n
    return " ".join(parts) or "Instant"


def differs(field, site, game):
    """None if the site cell can't be compared (text, TBA), else whether it needs the game value."""
    if field == "time":
        s = seconds(site)
        return None if s is None else s != game
    s = number(site)
    if s is None:
        return None
    return abs(s - game) > 0.51 if field in ("hp", "dps") else s != game


def written(field, game, compact):
    if field == "time":
        return duration(int(game))
    if compact:
        return int(game) if float(game).is_integer() else game
    return f"{int(game):,}" if float(game).is_integer() else str(game)


def ore_totals(table):
    """Equipment's stored total: each ore column summed over every level, zero totals left out."""
    totals = {}
    for i, c in enumerate(table["columns"]):
        ore = re.search(r"(?:Shiny|Glowy|Starry) Ore", c)
        if ore:
            totals[ore.group(0)] = sum(int(r[i].replace(",", "")) for r in table["rows"] if re.fullmatch(r"[\d,]+", str(r[i])))
    return {k: v for k, v in totals.items() if v}


# ---------- compare / apply ----------
def compare(data, exports, cat_id, report, managed, apply, primary):
    fields = FIELDS[cat_id]
    for u in data["units"]:
        name = u["n"]
        if cat_id in UNIT_KIND:
            kind, village = UNIT_KIND[cat_id]
            site_levels = [int(r[0]) for r in u["l"]] if "l" in u else [int(r[0]) for t in u.get("tables", []) for r in t["rows"] if re.fullmatch(r"\d+", str(r[0]))]
            entry = pick_unit(exports["units.json"][kind], re.sub(r"/Builder Base$", "", name), village, max(site_levels, default=0))
            values = unit_values(entry, cat_id) if entry else None
        else:
            village = BUILDING_VILLAGE[cat_id]
            entry = next((b for b in exports["buildings.json"]["items"] + exports["traps.json"]["items"]
                          if b.get("village") == village and norm(b["name"]) == norm(name)), None)
            values = building_values(entry) if entry and len(entry["levels"]) > 1 else None
        if not values:
            report["not_in_export"].append(f"{cat_id}/{name}")
            continue
        seen = defaultdict(set)
        if "l" in u:  # compact rows: level, stats..., cost, time, req[, TH]
            k = len(u["c"])
            cols = {**{1 + i: c for i, c in enumerate(u["c"])}, 1 + k: "Cost", 2 + k: "Time", 3 + k: data.get("req") or "Lab"}
            tables = [(None, u["l"], cols)]
        else:
            # The item's main upgrade table (the one levels.json uses) takes the game values. Other
            # tables are alternate modes (gear-ups, supercharges, a second attack mode, a rider),
            # whose stats differ; they only get a value where they repeat the main table's cell.
            ups = [(i, t) for i, t in enumerate(u.get("tables", [])) if re.fullmatch(r"(?:(?:TH|BH) )?Level", t["columns"][0], re.I)]
            main = primary.get(name, ups[0][0] if ups else None)
            ups.sort(key=lambda it: it[0] != main)
            tables = [(t, t["rows"], dict(enumerate(t["columns"]))) for i, t in ups if i == main or main is None] \
                + [(t, t["rows"], dict(enumerate(t["columns"]))) for i, t in ups if i != main and main is not None]
        main_cells = {}  # (level, field) -> original main-table value
        for n, (t, rows, cols) in enumerate(tables):
            for row in rows:
                lvl = str(row[0]).rstrip("*")
                if not re.fullmatch(r"\d+", lvl) or int(lvl) not in values:
                    continue
                game = values[int(lvl)]
                for i, col in cols.items():
                    f = field_of(col)
                    if f not in fields or f not in game or i >= len(row):
                        continue
                    if n == 0:
                        main_cells[(lvl, f)] = row[i]
                    elif row[i] != main_cells.get((lvl, f)) and differs(f, row[i], game[f]) is not False:
                        continue  # an alternate mode's own value, not a copy of the main table
                    d = differs(f, row[i], game[f])
                    if d is None:
                        continue
                    seen[f].add(int(lvl))
                    if d:
                        new = written(f, game[f], t is None)
                        report["changes"].append(f"{cat_id}/{name} level {lvl} {col}: {row[i]} -> {new}")
                        if apply:
                            row[i] = new
        if apply and "totalUpgradeCost" in u and tables:
            u["totalUpgradeCost"] = ore_totals(tables[0][0])
        if seen:
            managed[cat_id][name] = {f: ranges(v) for f, v in sorted(seen.items())}


def file_format(raw):
    """Re-serialise a data file exactly the way it was written."""
    text = raw.decode("utf-8")
    nl = "\r\n" if "\r\n" in text else "\n"
    body = text.replace("\r\n", "\n")
    data = json.loads(body)
    for kw in ({"ensure_ascii": True, "separators": (",", ":")}, {"ensure_ascii": False, "separators": (",", ":")},
               {"ensure_ascii": False, "indent": 2}, {"ensure_ascii": True, "indent": 2}):
        for end in ("", "\n"):
            if json.dumps(data, **kw) + end == body:
                return lambda d, kw=kw, end=end: (json.dumps(d, **kw) + end).replace("\n", nl).encode("utf-8")
    sys.exit("Can't tell how a data file is formatted; refusing to rewrite it.")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--apply", action="store_true", help="write the game values into data/ and rebuild levels.json")
    ap.add_argument("--latest", action="store_true", help="use the newest export commits")
    ap.add_argument("--offline", action="store_true", help="reuse the last download")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")

    manifest = game_data.load_manifest()
    sources = json.loads(json.dumps(manifest.get("sources", DEFAULT_SOURCES)))
    if args.latest:
        for name, src in sources.items():
            ref = latest_ref(src)
            if ref != src["ref"]:
                print(f"{name}: {src['ref'][:10]} -> {ref[:10]}")
                src["ref"] = ref
    exports = download(sources, args.offline)

    categories = json.loads((ROOT / "data/categories.json").read_text(encoding="utf-8"))
    report = {"changes": [], "not_in_export": []}
    # Each item's main upgrade table: the one most of its levels.json rows come from.
    primary = defaultdict(dict)
    for cat in json.loads((ROOT / "data/levels.json").read_text(encoding="utf-8"))["categories"]:
        for item in cat["items"]:
            tabs = [r["table"] for r in item["levels"] if r.get("table", -1) >= 0 and r.get("levelKind") in ("Level", "TH Level", "BH Level")]
            if tabs:
                primary[cat["id"]][item["name"]] = max(set(tabs), key=tabs.count)
    managed = defaultdict(dict)
    for meta in (c for g in categories["groups"] for c in g["cats"]):
        if meta["id"] not in FIELDS:
            continue
        path = ROOT / (meta.get("data") or f"data/{meta['id']}.json")
        raw = path.read_bytes()
        data = json.loads(raw.decode("utf-8"))
        before = len(report["changes"])
        compare(data, exports, meta["id"], report, managed, args.apply, primary.get(meta["id"], {}))
        if args.apply and len(report["changes"]) > before:
            path.write_bytes(file_format(raw)(data))

    for line in report["changes"]:
        print(line)
    checked = sum(len(game_data.expand(s)) for items in managed.values() for fields in items.values() for s in fields.values())
    print(f"\n{len(report['changes'])} value(s) differ from the game data ({checked:,} cells compared).")
    print(f"Not in the game data (kept from the wiki): {len(report['not_in_export'])}")
    for x in report["not_in_export"]:
        print("  " + x)
    fingerprint = exports["units.json"].get("fingerprint")
    if args.apply:
        MANIFEST.write_text(json.dumps({
            "note": "Written by scripts/import-game-data.py --apply. Cells listed under managed come from the game data; check-wiki.py reports wiki disagreements on them as information only.",
            "imported": datetime.date.today().isoformat(), "fingerprint": fingerprint, "sources": sources,
            "managed": {c: dict(sorted(items.items())) for c, items in sorted(managed.items())},
        }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        if report["changes"]:
            subprocess.run([sys.executable, str(ROOT / "scripts/build-levels.py")], check=True)
        print(f"Recorded {MANIFEST.relative_to(ROOT)} (game fingerprint {fingerprint}).")
        return 0
    return 1 if report["changes"] else 0


if __name__ == "__main__":
    sys.exit(main())
