#!/usr/bin/env bash
# Builds dist/index.html: one self-contained page with the Blood module inlined.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:$PATH"
# Blood 0.0.19 emits LLVM IR that needs Clang 20 or newer for WebAssembly.
export BLOOD_CC="${BLOOD_CC:-clang-20}" BLOOD_WASM_LD="${BLOOD_WASM_LD:-$(command -v wasm-ld-20 || command -v wasm-ld)}"
mkdir -p dist build
cp web/icons/* dist/
blood build web --emit cdylib --target wasm32-unknown-unknown -o build/patchbay.wasm
python3 - <<'PY'
import base64, pathlib
wasm = base64.b64encode(pathlib.Path("build/patchbay.wasm").read_bytes()).decode()
js = pathlib.Path("web/host.js").read_text()
page = pathlib.Path("web/page.html").read_text()
face = base64.b64encode(pathlib.Path("web/author.jpg").read_bytes()).decode()
page = page.replace("/*AUTHOR*/", f"data:image/jpeg;base64,{face}")
out = page.replace("/*SCRIPT*/", f'const WASM = "{wasm}";\n{js}')
pathlib.Path("dist/index.html").write_text(out)
print(f"dist/index.html  {len(out) / 1024:.0f} KB")
PY
