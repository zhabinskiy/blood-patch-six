// Generate a standalone test page from the shipped game. Keep its normal frame
// loop, adaptive resolution and audio workers. Only the pointer is automated.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

function benchmark(now, drew) {
  if (document.hidden || gl.isContextLost() || (dragging && canvas.style.cursor !== "grabbing")) {
    finished = true;
    return fail("Test interrupted. Reload to try again.");
  }
  start ??= now;
  const elapsed = (now - start) / 1000;
  if (elapsed < 2) return;
  if (!dragging) {
    X.pb_pointer(H, 1, X.pb_probe(H, 0, 0, 0), X.pb_probe(H, 0, 0, 1), 0.25);
    dragging = true;
  }
  X.pb_pointer(H, 0, 0.45 * Math.sin(elapsed * 3), 0.32 * Math.cos(elapsed * 4), 0.25);
  if (elapsed < 4) return;
  if (!drew || (previous !== undefined && now - previous > 1000)) {
    finished = true;
    return fail("Test interrupted. Reload to try again.");
  }
  if (previous !== undefined) intervals.push(now - previous);
  previous = now;
  if (elapsed < 14) return;

  if (!intervals.length) return;
  const total = intervals.reduce((a, b) => a + b, 0);
  intervals.sort((a, b) => a - b);
  const fps = (1000 * intervals.length / total).toFixed(1);
  const p95 = intervals[Math.floor(intervals.length * 0.95)].toFixed(1);
  const result = `${fps} fps · 95th percentile ${p95} ms · worst ${intervals.at(-1).toFixed(1)} ms
${canvas.width} × ${canvas.height} output · final scene ${inner}`;
  X.pb_pointer(H, 3, 0, 0, 0.25);
  finished = true;
  $("load").style.cssText = "white-space: pre-line; background: rgb(20 14 10 / .8)";
  $("load").textContent = result;
  $("load").hidden = false;
  console.log(result);
}

const html = readFileSync(process.argv[2] ?? "dist/index.html", "utf8");
const frame = "drew = X.pb_frame(H, dt, 1);";
const seed = "(Date.now() & 0x7fffffff) | 1";
if (!html.includes(frame) || !html.includes(seed)) throw new Error("Unexpected Patch Six build");
const page = html.replace(seed, "12345")
  .replace(frame, `${frame}\n    if (!finished) benchmark(now, drew);`)
  .replace("async function main()", `let start, previous, dragging, finished;
const intervals = [];
${benchmark}
async function main()`);
mkdirSync("build", { recursive: true });
writeFileSync("build/benchmark.html", page);
console.log("Open build/benchmark.html in your browser. Keep the tab visible and the pointer still.");
