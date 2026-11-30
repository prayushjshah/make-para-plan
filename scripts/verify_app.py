"""Step 6 - prove the app works before handing it over.

    python -P scripts/verify_app.py <app_dir>

1. node tests/engine.test.js   the engine on this drawing set (generic invariants)
2. node tests/export.test.js   every export, written to tests/out/
3. the exported DXFs open in ezdxf, carry the standard layers
4. the approval set passes the PreDCR checker (tools/approval/check.py)
5. the app's files are all there and index.html loads every script
Exit 0 only when everything passes. Then open the app in a browser (SKILL.md, step 7).
"""
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ppcore as pp  # noqa: E402


def run(cmd, cwd):
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    return r.returncode, (r.stdout or "") + (r.stderr or "")


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    app = os.path.abspath(sys.argv[1])
    bad = []
    need = ["index.html", "css/app.css", "data/drawings.js", "js/building.js", "js/engine.js", "js/segments.js", "js/sheets.js", "js/view3d.js",
            "js/numbers.js", "js/approval_template.js", "js/approval.js", "js/approval_adapter.js", "js/export.js", "js/app.js",
            "tools/serve.py", "tests/engine.test.js", "tests/export.test.js", "tools/approval/check.py"]
    for f in need:
        if not os.path.isfile(os.path.join(app, f)):
            bad.append("missing " + f)
    html = open(os.path.join(app, "index.html"), encoding="utf-8").read()
    for f in need:
        if f.startswith("js/") or f.startswith("data/"):
            if not re.search(r'src="%s(\?[^"]*)?"' % re.escape(f), html):
                bad.append("index.html does not load " + f)
    print("1. engine tests")
    code, out = run(["node", "tests/engine.test.js"], app)
    print("\n".join("   " + l for l in out.strip().splitlines()))
    if code:
        bad.append("engine tests failed")
    print("2. exports")
    outdir = os.path.join(app, "tests", "out")
    code, out = run(["node", "tests/export.test.js", outdir], app)
    print("\n".join("   " + l for l in out.strip().splitlines()))
    if code:
        bad.append("export tests failed")
    print("3. exported DXFs")
    std = pp.standard()
    for f in ("drawing-set.dxf", "approval.dxf", "edited-approval.dxf"):
        p = os.path.join(outdir, f)
        if not os.path.isfile(p):
            bad.append("no " + f)
            continue
        try:
            doc = pp.ezdxf.readfile(p)
            n = len(doc.modelspace())
            layers = {e.dxf.layer for e in doc.modelspace()}
            print("   %-20s opens: %d entities, %d layers" % (f, n, len(layers)))
            if f == "drawing-set.dxf":
                missing = [std["groups"][g]["dxf"] for g in ("wall",) if std["groups"][g]["dxf"] not in layers]
                if missing:
                    bad.append("drawing set has no %s layer" % missing)
            if n < 10:
                bad.append(f + " is (nearly) empty")
        except Exception as e:  # noqa: BLE001
            bad.append("%s does not open: %s" % (f, e))
    print("4. approval checker")
    for f in ("approval.dxf", "edited-approval.dxf"):
        p = os.path.join(outdir, f)
        if os.path.isfile(p):
            code, out = run([sys.executable, "-P", os.path.join(app, "tools", "approval", "check.py"), p], app)
            last = out.strip().splitlines()[-6:]
            print("\n".join("   " + l for l in last))
            if code:
                bad.append("approval check failed on " + f)
    print()
    if bad:
        for b in bad:
            print("FAIL", b)
        sys.exit(1)
    print("ALL CHECKS PASSED - now open it: python tools/serve.py, then the browser checks in SKILL.md step 7")


if __name__ == "__main__":
    main()
