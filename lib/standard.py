"""The shared drawing standard (standard.json), for extractors.

    import sys; sys.path.insert(0, "<this lib folder>")
    import standard
    STD = standard.load()
    GROUP = standard.groups_for("bandra")   # source CAD layer -> group key

Every app embeds STD in its data file (window.DW_DRAWINGS.standard), so the
browser draws and exports with the same groups and layer names.
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))


def load():
    with open(os.path.join(HERE, "standard.json"), encoding="utf-8") as f:
        return json.load(f)


def groups_for(source):
    std = load()
    m = std["sources"][source]
    bad = {g for g in m.values() if g not in std["groups"]}
    if bad:
        raise ValueError("unknown groups in source %s: %s" % (source, sorted(bad)))
    return dict(m)


def areas_for(source):
    return dict(load().get("areaSources", {}).get(source, {}))


def slim():
    """What a browser app needs: groups, draw order, export names, uses."""
    s = load()
    return {k: s[k] for k in ("name", "version", "groups", "drawOrder", "export", "uses")}
