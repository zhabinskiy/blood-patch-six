// Exercise the built game without a GPU. Host callbacks only record the game state.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("dist/index.html", "utf8");
const module = new WebAssembly.Module(Buffer.from(html.match(/const WASM = "([^"]+)"/)[1], "base64"));
function exercise(width, height) {
  let seated, won;
  const env = Object.fromEntries(WebAssembly.Module.imports(module).map(({ name }) => [name, () => 0]));
  env.host_status = (count, complete) => { seated = count; won = complete; };
  const game = new WebAssembly.Instance(module, { env }).exports;
  game.__wasm_call_ctors?.();
  const h = game.pb_open(12345, 0, 1, 1);
  const advance = n => {
    for (let k = 0; k < n; k++) game.pb_frame(h, 1 / 60, 0);
  };
  const point = (kind, i) => [0, 1].map(axis => game.pb_probe(h, kind, i, axis));
  const press = i => {
    game.pb_pointer(h, 1, ...point(5, i), 0.9);
    assert.equal(game.pb_target(h, 0), i, "mixer pickup");
  };
  const drag = (i, [x, y], frames) => {
    const start = point(5, i);
    press(i);
    for (let step = 1; step <= frames; step++) {
      const t = step / frames;
      game.pb_pointer(h, 0, start[0] + (x - start[0]) * t, start[1] + (y - start[1]) * t, 0.9);
      advance(1);
    }
  };
  game.pb_resize(h, width, height, width, height);
  game.pb_phone(h, height, 1);
  advance(30);
  const pitch = () => (point(3, 1)[0] - point(3, 0)[0]) * width / 2;
  const rest = pitch();
  press(0);
  advance(40);
  const zoom = pitch();
  assert.ok(zoom > rest);
  game.pb_pointer(h, 3, 0, 0, 0.9);
  assert.equal(game.pb_target(h, 0), -1);
  advance(40);
  for (let i = 0; i < 6; i++) {
    press(i);
    advance(i < 4 ? 35 : 4);
    const [x, y] = point(1, i);
    const [dx, dy] = [[0, 0], [0, 30], [0, -30], [18, 0], [0, 0], [0, 0]][i];
    const tx = x + dx * 2 / width;
    const ty = y + dy * 2 / height;
    game.pb_pointer(h, 0, tx, ty, 0.9);
    // Release immediately, before the next animation frame.
    game.pb_pointer(h, 2, tx, ty, 0.9);
    advance(45);
    assert.equal(seated, i + 1, `${width} × ${height}, cable ${i}, offset ${dx}, ${dy}`);
  }
  assert.equal(won, 1);
  if (width === 390 || height === 390 || width === 375 || height === 375) {
    if (width === 390 || height === 390) {
      for (let stage = 1; stage < 4; stage++) {
        game.pb_deal(h);
        advance(270);
        for (let i = 0; i < 6; i++) {
          const dest = point(1, i);
          drag(i, dest, 28);
          advance(10);
          assert.equal(game.pb_target(h, 2), 1, `stage ${stage}, cable ${i}`);
          game.pb_pointer(h, 2, ...dest, 0.9);
          advance(45);
          assert.equal(seated, i + 1);
        }
        assert.equal(won, 1);
      }
      game.pb_deal(h);
      game.pb_deal(h);
    } else {
      game.pb_unlock(h);
    }
    advance(240);
    assert.equal(seated, 0);
    const rackPitch = pitch();
    for (const slot of [6, 10, 7, 8, 12, 0, 13, 9, 11, 5, 1, 2, 3, 4]) {
      const [x, y] = point(3, slot);
      assert.ok(Math.abs(x) < 0.96 && Math.abs(y) < 0.96, "socket visible");
      drag(2, [x, y], slot % 2 ? 12 : 32);
      advance(slot % 2 ? 1 : 18);
      assert.equal(game.pb_target(h, 1), slot, `track socket ${slot} at ${width} × ${height}`);
      assert.ok(pitch() > rackPitch * 1.2, "rack zooms in");
      game.pb_pointer(h, 2, x, y, 0.9);
      advance(50);
      assert.equal(seated, 1);
    }
    console.log(`${width} × ${height}: all 14 rack sockets reached`);
  }
  console.log(`${width} × ${height}: all six connected, socket pitch ${rest.toFixed(1)} → ${zoom.toFixed(1)} px`);
}

for (const [w, h] of [[390, 844], [375, 667], [393, 690], [430, 932]]) {
  exercise(w, h);
  exercise(h, w);
}
