"""End-to-end test of the whole skill on synthetic drawing sets with known answers.

    python -P tests/run_all.py [work_dir] [--keep] [--only tower_m]

For every fixture (tests/make_fixtures.py): inspect -> draft -> apply the
fixture's answers (as the user would give them) -> validate -> extract ->
scaffold -> verify_app, then checks the result against the fixture's truth:
levels at the right RLs, every plan aligned onto the reference (same typical
outline), views on the right axis with RL 0 in the right place, units placed,
the approval set valid. Prints a table and exits 1 on any failure.
"""
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SKILL = os.path.dirname(HERE)
S = lambda n: os.path.join(SKILL, "scripts", n)  # noqa: E731
PY = [sys.executable, "-P"]


def sh(cmd, ok=(0,)):
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    out = (r.stdout or "") + (r.stderr or "")
    if r.returncode not in ok:
        raise RuntimeError("%s -> exit %d\n%s" % (" ".join(os.path.basename(c) for c in cmd[:3]), r.returncode, out[-2500:]))
    return r.returncode, out


def load(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def save(p, o):
    with open(p, "w", encoding="utf-8") as f:
        json.dump(o, f, indent=1)


def answer(P, A):
    """Apply the fixture's answers the way the agent would after asking."""
    P["name"] = A["name"]
    P["slug"] = A["name"].lower().replace(" ", "-")
    P["use"] = A["use"]
    P["unitUse"], P["unitWord"] = {"office": ("office", "Office"), "resi": ("flat", "Flat"), "retail": ("shop", "Shop")}[A["use"]]
    P["units"] = A["units"]
    for L in P["levels"]:
        if "rl" in A and L["id"] in A["rl"]:
            L["rl"], L["rlFrom"] = A["rl"][L["id"]], "user"
        elif L.get("rlFrom") == "assumed":
            L["rlFrom"] = "user"  # the user confirmed the guess
    if "rl" in A and "roof" in A["rl"]:
        for L in P["levels"]:
            if L["id"] == "roof":
                L["rl"] = A["rl"]["roof"]
    P["levels"].sort(key=lambda L: L["rl"])
    P["questions"] = []
    return P


def check_truth(name, work, app, T):
    bad = []
    P = load(os.path.join(work, "project.json"))
    rl = {L["id"]: L["rl"] for L in P["levels"]}
    for lid, v in T["rl"].items():
        if lid == "lmr" and lid not in rl:
            continue
        if lid not in rl:
            bad.append("level %s missing" % lid)
        elif abs(rl[lid] - v) > 0.011:
            bad.append("level %s RL %.3f, want %.3f" % (lid, rl[lid], v))
    R = load(os.path.join(work, "extract_report.json"))
    typ = [L for L in P["levels"] if L["zone"] in ("typical",)]
    for pid, r in R["plans"].items():
        if pid in ("typ", "l9", "terrace") or pid.startswith("typ"):
            want = T["typicalOutline"]
            if abs(r["outlineArea"] - want) > 0.04 * want:
                bad.append("plan %s outline %.1f m2, want ~%.1f" % (pid, r["outlineArea"], want))
    # every plan lands on the reference: the typical outline's corners coincide
    s = open(os.path.join(app, "data", "drawings.js"), encoding="utf-8").read()
    DR = json.loads(s[s.index("= ") + 2:].rstrip().rstrip(";"))
    def box(o):
        return (min(p[0] for p in o), min(p[1] for p in o), max(p[0] for p in o), max(p[1] for p in o))
    ref = box(DR["plans"][P["levels"][[L["id"] for L in P["levels"]].index(P["ref"])]["plan"]]["outline"])
    for pid in ("l9", "terrace"):
        if pid in DR["plans"] and DR["plans"][pid]["outline"]:
            b = box(DR["plans"][pid]["outline"])
            if max(abs(b[i] - ref[i]) for i in range(4)) > 0.15:
                bad.append("plan %s not aligned: box %s vs ref %s" % (pid, [round(v, 2) for v in b], [round(v, 2) for v in ref]))
    for vid, axis in T["views"].items():
        v = R["views"].get(vid)
        if not v:
            bad.append("view %s missing (have %s)" % (vid, list(R["views"])))
            continue
        if v["axis"] != axis:
            bad.append("view %s axis %s, want %s" % (vid, v["axis"], axis))
        # slab lines must sit at the drawn RLs: the ground slab line at z = 0
        V = DR["views"][vid]
        zs = []
        for g, a in V["groups"].items():
            zs += [a[i + 1] for i in range(0, len(a), 4) if abs(a[i + 1] - a[i + 3]) < 1e-6]
        if not any(abs(z) < 0.02 for z in zs):
            bad.append("view %s: no horizontal line at RL 0 (z0 %.2f, %s)" % (vid, v["z0"], v["z0how"]))
        if not any(abs(z - T["rl"]["l5"]) < 0.02 for z in zs):
            bad.append("view %s: no line at the 5th floor RL" % vid)
    return bad


def main():
    argv = sys.argv[1:]
    args = [a for i, a in enumerate(argv) if not a.startswith("--") and not (i and argv[i - 1] == "--only")]
    work0 = os.path.abspath(args[0]) if args else os.path.join(HERE, "_run")
    only = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else None
    if os.path.isdir(work0) and "--keep" not in sys.argv:
        shutil.rmtree(work0, ignore_errors=True)
    fx = os.path.join(work0, "fixtures")
    sh(PY + [os.path.join(HERE, "make_fixtures.py"), fx])
    results = []
    for name in sorted(os.listdir(fx)):
        if only and name != only:
            continue
        F = load(os.path.join(fx, name, "fixture.json"))
        work, app = os.path.join(work0, name, "work"), os.path.join(work0, name, "app")
        steps, bad = [], []
        try:
            sh(PY + [S("inspect_dxf.py"), work] + F["files"]); steps.append("inspect")
            sh(PY + [S("draft_project.py"), work]); steps.append("draft")
            P = load(os.path.join(work, "project.json"))
            for f in P["files"]:
                if abs(f["scale"] - F["scale"]) > 1e-9:
                    bad.append("scale %g, want %g" % (f["scale"], F["scale"]))
            save(os.path.join(work, "project.json"), answer(P, F["answers"]))
            code, out = sh(PY + [S("validate_project.py"), os.path.join(work, "project.json")], ok=(0, 2)); steps.append("validate")
            code, out = sh(PY + [S("extract.py"), os.path.join(work, "project.json"), app], ok=(0, 2)); steps.append("extract")
            sh(PY + [S("scaffold.py"), os.path.join(work, "project.json"), app]); steps.append("scaffold")
            code, out = sh(PY + [S("verify_app.py"), app], ok=(0, 1)); steps.append("verify")
            if code:
                bad.append("verify_app failed:\n" + "\n".join(l for l in out.splitlines() if "FAIL" in l or "ERROR" in l)[:2000])
            bad += check_truth(name, work, app, F["truth"])
        except Exception as e:  # noqa: BLE001
            bad.append(str(e))
        results.append((name, steps, bad))
        print("%-12s %-50s %s" % (name, " > ".join(steps), "PASS" if not bad else "FAIL"))
        for b in bad:
            print("      - " + b.replace("\n", "\n        "))
    nf = sum(1 for r in results if r[2])
    print("\n%d fixture(s), %d failed" % (len(results), nf))
    sys.exit(1 if nf else 0)


if __name__ == "__main__":
    main()
