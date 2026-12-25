#!/usr/bin/env bash
# Builds dist/index.html: one self-contained page with the Blood module inlined.
# `./build.sh extra` also builds the side pages into build/.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:$PATH"
# Blood 0.0.19 emits LLVM IR that needs Clang 20 or newer for WebAssembly.
if [[ -z "${BLOOD_CC:-}" ]] && ! command -v clang-20 >/dev/null && command -v brew >/dev/null; then
  BLOOD_CC="$(brew --prefix llvm)/bin/clang"
fi
export BLOOD_CC="${BLOOD_CC:-clang-20}" BLOOD_WASM_LD="${BLOOD_WASM_LD:-$(command -v wasm-ld-20 || command -v wasm-ld)}"
mkdir -p dist build
cp web/icons/* dist/
blood build web --emit cdylib --target wasm32-unknown-unknown -o build/patchbay.wasm
python3 - "$@" <<'PY'
import base64, pathlib, re, sys
wasm = base64.b64encode(pathlib.Path("build/patchbay.wasm").read_bytes()).decode()
js = pathlib.Path("web/host.js").read_text()
page = pathlib.Path("web/page.html").read_text()
face = base64.b64encode(pathlib.Path("web/author.jpg").read_bytes()).decode()
page = page.replace("/*AUTHOR*/", f"data:image/jpeg;base64,{face}")
# The game itself, then pages that need no other file: the same game, and an experiment with a hand of devices.
PAGES = [("dist/index.html", 1, None)]
if "extra" in sys.argv:
    PAGES += [("build/rack.html", 1, "Patch Six: Rack"), ("build/hand.html", 2, "Patch Six: Hand")]
for name, mode, title in PAGES:
    out = page.replace("/*MODE*/", str(mode))
    if title:
        out = re.sub(r"<!--live-->.*?<!--/live-->\n?", "", out, flags=re.S)
        out = out.replace("<title>Patch Six</title>", f"<title>{title}</title>")
    out = out.replace("<!--live-->", "").replace("<!--/live-->", "").replace("/*SCRIPT*/", f'const WASM = "{wasm}", MODE = {mode};\n{js}')
    pathlib.Path(name).write_text(out)
    print(f"{name}  {len(out) / 1024:.0f} KB")
PY
