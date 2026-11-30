"""Check that everything the pipeline needs is installed. Installs nothing.

    python -P scripts/check_env.py
"""
import shutil
import subprocess
import sys

ok = True
if sys.version_info < (3, 9):
    print("Python 3.9+ needed, this is", sys.version.split()[0])
    ok = False
missing = []
for mod, pipname in (("ezdxf", "ezdxf"), ("numpy", "numpy"), ("cv2", "opencv-python-headless"), ("shapely", "shapely")):
    try:
        m = __import__(mod)
        print("  %-8s %s" % (mod, getattr(m, "__version__", "ok")))
    except ImportError:
        missing.append(pipname)
if missing:
    ok = False
    print("Missing Python packages. Ask the user before installing:\n  python -m pip install " + " ".join(missing))
node = shutil.which("node")
if not node:
    ok = False
    print("Node.js not found (needed for the app's tests). Install from https://nodejs.org (LTS).")
else:
    v = subprocess.run([node, "--version"], capture_output=True, text=True).stdout.strip()
    print("  node     " + v)
    if int(v.lstrip("v").split(".")[0]) < 16:
        ok = False
        print("Node 16+ needed.")
print("environment ok" if ok else "environment NOT ready")
sys.exit(0 if ok else 1)
