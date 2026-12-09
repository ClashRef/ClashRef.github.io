"""Shared helpers for game-data imports (import-game-data.py) and the wiki check (check-wiki.py).

Upgrade values come from exports of the game's own files, which are more reliable than the
wiki. scripts/game-data-manifest.json records the pinned export versions and which cells
(category, item, field, levels) the import manages, so the wiki check can tell a wiki
mistake from a real change.
"""
import json, pathlib, re

ROOT = pathlib.Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "scripts" / "game-data-manifest.json"

# Which fields each category takes from the game data. "req" is the building level a row
# needs (Laboratory, Hero Hall, Pet House, Blacksmith, Star Laboratory). Town Hall and
# Builder Hall requirements stay with the wiki: the exports derive them, so they add nothing.
FIELDS = {
    **{c: ("cost", "time", "req", "hp", "dps") for c in ("elixir", "dark", "siege", "squads", "bbtroops", "heroes", "pets")},
    **{c: ("cost", "time", "req") for c in ("espells", "dspells")},
    "bbheroes": ("cost", "time", "hp", "dps"),
    "super": ("hp", "dps"),  # Super Troop research costs are the base troop's; those are checked there
    "equip": ("shiny_ore", "glowy_ore", "starry_ore", "req", "hp"),
    **{c: ("cost", "time", "hp") for c in ("defenses", "traps", "army", "resource", "walls", "townhall",
                                         "bbdefenses", "bbtraps", "bbbuildings", "bbwalls")},
}


def field_of(column):
    """The game-data field a table column holds, or None. Works for site and wiki column names."""
    c = column.strip().rstrip("*")
    if re.fullmatch(r"(?:(?:Base )?Research|Build|Upgrade) Time|Time", c, re.I):
        return "time"
    if re.search(r"cost", c, re.I):
        if re.search(r"cumulative|boost|gear up|wall ring", c, re.I):
            return None
        ore = re.search(r"(Shiny|Glowy|Starry) Ore", c)
        if ore:
            return ore.group(1).lower() + "_ore"
        return "cost" if re.match(r"(?:(?:Base )?Research |Build |Upgrade )?Cost\b", c, re.I) else None
    if re.fullmatch(r"(?:(?:Star )?Laboratory|Hero Hall|Pet House|Blacksmith) Level Required|Lab|HH", c):
        return "req"
    if re.fullmatch(r"Hitpoints|HP|Hero Boosts / Hitpoint Increase", c):
        return "hp"
    if re.fullmatch(r"Damage per Second|DPS", c):
        return "dps"
    return None


def ranges(levels):
    """[1, 2, 3, 7] -> ["1-3", "7"]"""
    out, levels = [], sorted(set(levels))
    for n in levels:
        if out and out[-1][1] == n - 1:
            out[-1][1] = n
        else:
            out.append([n, n])
    return [f"{a}-{b}" if a != b else str(a) for a, b in out]


def expand(spans):
    levels = set()
    for s in spans:
        a, _, b = s.partition("-")
        levels.update(range(int(a), int(b or a) + 1))
    return levels


def load_manifest():
    return json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {}


def managed_lookup(manifest=None):
    """Return is_managed(category_id, item, column, row) for cells the game data owns."""
    managed = (manifest if manifest is not None else load_manifest()).get("managed", {})
    cache = {}

    def is_managed(cat_id, item, column, row):
        field = field_of(column)
        if not field or field not in FIELDS.get(cat_id, ()) or not re.fullmatch(r"\d+", str(row).rstrip("*")):
            return False
        key = (cat_id, item, field)
        if key not in cache:
            cache[key] = expand(managed.get(cat_id, {}).get(item, {}).get(field, []))
        return int(str(row).rstrip("*")) in cache[key]

    return is_managed
