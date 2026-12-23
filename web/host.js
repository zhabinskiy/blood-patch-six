// Everything the browser must do itself: WebGL calls, Web Audio playback, pointer events.
// Game logic, physics, modelling, rendering order and sound synthesis all live in the Blood module.
const $ = (id) => document.getElementById(id);
const canvas = $("view");
const bytes = Uint8Array.from(atob(WASM), (c) => c.charCodeAt(0));
let X, H = 0n;
const mem = {
  u8: (p, n) => new Uint8Array(X.memory.buffer, p >>> 0, Number(n)),
  f32: (p, n) => new Float32Array(X.memory.buffer, p >>> 0, Number(n)),
  u32: (p, n) => new Uint32Array(X.memory.buffer, p >>> 0, Number(n)),
};
const utf8 = new TextDecoder();
const text = (p, n) => utf8.decode(mem.u8(p, n));

// ---- WebGL -----------------------------------------------------------------
const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, powerPreference: "high-performance" });
if (gl) { gl.getExtension("EXT_color_buffer_float"); gl.getExtension("EXT_color_buffer_half_float"); gl.getExtension("OES_texture_float_linear"); }
const table = [null];
const keep = (o) => table.push(o) - 1;
let prog = null, dots = null;
const where = (p, n) => {
  const name = text(p, n);
  return (prog.at[name] ??= { l: gl.getUniformLocation(prog.p, name) }).l;
};
function texture(filter, wrap) {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return t;
}
const env = {
  gl_program(vp, vn, fp, fn) {
    const p = gl.createProgram(), parts = [[gl.VERTEX_SHADER, text(vp, vn)], [gl.FRAGMENT_SHADER, text(fp, fn)]].map(([k, src]) => {
      const s = gl.createShader(k);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
      return s;
    });
    gl.linkProgram(p);
    return keep({ p, parts, at: {} });
  },
  gl_use(i) {
    prog = table[i];
    if (prog.parts) {
      if (!gl.getProgramParameter(prog.p, gl.LINK_STATUS))
        throw new Error(prog.parts.map((s) => gl.getShaderInfoLog(s)).join("\n") + gl.getProgramInfoLog(prog.p));
      prog.parts = null;
    }
    gl.useProgram(prog.p);
  },
  gl_floats(np, nn, kind, xp, xn) {
    const l = where(np, nn), x = mem.f32(xp, xn);
    if (!l) return;
    if (kind === 16) gl.uniformMatrix4fv(l, false, x);
    else gl[`uniform${kind}fv`](l, x);
  },
  gl_bind(np, nn, unit, t) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, table[t].t);
    gl.uniform1i(where(np, nn), unit);
  },
  gl_mesh(vp, vn, ip, inn, layout) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, mem.f32(vp, vn), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mem.u32(ip, inn), gl.STATIC_DRAW);
    const sizes = [[3, 3, 2, 3, 3], [2], [3]][layout], stride = sizes.reduce((a, b) => a + b) * 4;
    let at = 0;
    sizes.forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, at); at += n * 4; });
    gl.bindVertexArray(null);
    return keep({ vao, n: Number(inn) });
  },
  gl_draw(m, copies) {
    gl.bindVertexArray(table[m].vao);
    gl.drawElementsInstanced(gl.TRIANGLES, table[m].n, gl.UNSIGNED_INT, 0, copies);
  },
  gl_points(p, n) {
    if (!dots) {
      dots = { vao: gl.createVertexArray(), b: gl.createBuffer() };
      gl.bindVertexArray(dots.vao); gl.bindBuffer(gl.ARRAY_BUFFER, dots.b);
      for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16); }
    }
    gl.bindVertexArray(dots.vao); gl.bindBuffer(gl.ARRAY_BUFFER, dots.b);
    gl.bufferData(gl.ARRAY_BUFFER, mem.f32(p, n), gl.STREAM_DRAW);
    gl.drawArrays(gl.POINTS, 0, Number(n) / 8);
  },
  gl_image(w, h, kind, p, n) {
    const t = texture(gl.LINEAR, kind ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (kind) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, mem.u8(p, n));
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, mem.u8(p, n));
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const a = gl.getExtension("EXT_texture_filter_anisotropic");
    if (a) gl.texParameterf(gl.TEXTURE_2D, a.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return keep({ t });
  },
  gl_table(i, w, h, p, n) {
    if (!i) i = keep({ t: texture(gl.NEAREST, gl.CLAMP_TO_EDGE) });
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, table[i].t);
    if (table[i].h !== h) { table[i].h = h; gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, w, h); }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, mem.f32(p, n));
    return i;
  },
  gl_target(w, h, kind) {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    if (kind === 3) {
      const n = Math.min(4, gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)[0] ?? 0);
      const bufs = [[gl.RGBA16F, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].map(([fmt, at]) => {
        const r = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, r);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, fmt, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, r);
        return r;
      });
      return keep({ f, w, h, bufs });
    }
    const t = texture(kind ? gl.LINEAR : gl.NEAREST, gl.CLAMP_TO_EDGE);
    const [int, fmt, ty] = [[gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT], [gl.RG8, gl.RG, gl.UNSIGNED_BYTE], [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT], null, [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE]][kind];
    gl.texImage2D(gl.TEXTURE_2D, 0, int, w, h, 0, fmt, ty, null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, kind ? gl.COLOR_ATTACHMENT0 : gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0);
    return keep({ f, w, h, t });
  },
  gl_free(i) {
    const o = table[i];
    gl.deleteFramebuffer(o.f);
    if (o.t) gl.deleteTexture(o.t);
    o.bufs?.forEach((b) => gl.deleteRenderbuffer(b));
    table[i] = null;
  },
  gl_into(i, clear) {
    const o = i ? table[i] : { f: null, w: canvas.width, h: canvas.height };
    gl.bindFramebuffer(gl.FRAMEBUFFER, o.f);
    gl.viewport(0, 0, o.w, o.h);
    if (clear) { gl.clearColor(0.03, 0.022, 0.016, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); }
  },
  gl_resolve(a, b) {
    const { f, w, h } = table[a];
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, f);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, table[b].f);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    // The multisampled copy is finished with: never write it back to memory.
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
  },
  gl_state(depth, add) {
    depth ? gl.enable(gl.DEPTH_TEST) : gl.disable(gl.DEPTH_TEST);
    gl.depthMask(!add);
    add ? gl.enable(gl.BLEND) : gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
  },
  gl_full() { gl.bindVertexArray(null); gl.drawArrays(gl.TRIANGLES, 0, 3); },
  host_sfx: (id, gain, pan, rate) => sfx(id, gain, pan, rate),
  host_layer: (id, level) => { levels[id] = level; mix(id); },
  host_status: (...a) => status(...a),
  host_pcm: (id, p, n) => take(id, mem.f32(p, n).slice()),
};

// ---- sound -----------------------------------------------------------------
const RATE = 48000, SFX = 16;
const pcm = [], sounds = [], levels = [0, 0, 0, 0, 0, 0], layers = [];
let ac = null, out = null, music = null, ear = null, muted = false, loopAt = 0, lastT = -1, lastAt = 0;
const TOTAL = SFX + 6;
let worker = null, spare = false;
function take(id, s) {
  if (pcm[id]) return;
  pcm[id] = s;
  if (ac) load(id);
  if (pcm.filter(Boolean).length === TOTAL) worker?.terminate();
}
// Sounds are rendered off the main thread. If a browser refuses the worker, the page renders them
// itself, one per pause, so the game is never silent.
function render() {
  try {
    worker = new Worker(URL.createObjectURL(new Blob([`onmessage = async ({ data }) => {
      let X;
      const env = {};
      const m = await WebAssembly.compile(data);
      for (const i of WebAssembly.Module.imports(m)) env[i.name] = () => 0;
      env.host_pcm = (id, p, n) => {
        const s = new Float32Array(X.memory.buffer, p >>> 0, Number(n)).slice();
        postMessage({ id, s }, [s.buffer]);
      };
      X = (await WebAssembly.instantiate(m, { env })).exports;
      X.__wasm_call_ctors?.();
      for (let i = 0; i < ${TOTAL}; i++) X.pb_sound(i);
    }; onunhandledrejection = (e) => { throw e.reason; };`], { type: "text/javascript" })));
    worker.onmessage = ({ data }) => take(data.id, data.s);
    worker.onerror = fallback;
    worker.postMessage(bytes);
    let had = 0;
    const watch = setInterval(() => {
      const n = pcm.filter(Boolean).length;
      if (n === TOTAL || spare) return clearInterval(watch);
      if (n === had) fallback();
      had = n;
    }, 5000);
  } catch { fallback(); }
}
function fallback() {
  if (spare) return;
  spare = true;
  worker?.terminate();
  let i = 0;
  const next = () => {
    while (i < TOTAL && pcm[i]) i++;
    if (i === TOTAL) return;
    X.pb_sound(i);
    setTimeout(next, 60);
  };
  next();
}
function load(id) {
  const s = pcm[id];
  if (!s || sounds[id]) return;
  const b = ac.createBuffer(2, s.length / 2, RATE), l = b.getChannelData(0), r = b.getChannelData(1);
  for (let i = 0; i < l.length; i++) { l[i] = s[2 * i]; r[i] = s[2 * i + 1]; }
  sounds[id] = b;
  if (id >= SFX) layer(id - SFX);
}
// A context can claim to run while its clock stands still. Seen on two presses, it is replaced.
function stalled() {
  if (!ac || ac.state !== "running") return false;
  const now = performance.now(), stuck = lastT === ac.currentTime && now - lastAt > 500;
  if (lastT !== ac.currentTime) { lastT = ac.currentTime; lastAt = now; }
  return stuck;
}
function wake() {
  if (stalled()) { ac.close().catch(() => {}); ac = null; sounds.length = 0; layers.length = 0; lastT = -1; }
  if (!ac) {
    ac = new (window.AudioContext ?? window.webkitAudioContext)({ latencyHint: "interactive" });
    out = ac.createGain();
    out.gain.value = muted ? 0 : 1;
    const limit = ac.createDynamicsCompressor();
    limit.threshold.value = -5; limit.knee.value = 6; limit.ratio.value = 8; limit.attack.value = 0.002; limit.release.value = 0.12;
    ear = ac.createAnalyser(); ear.fftSize = 2048;
    out.connect(limit).connect(ear).connect(ac.destination);
    ac.onstatechange = icon;
    music = ac.createGain(); music.gain.value = 0.8; music.connect(out);
    loopAt = ac.currentTime + 0.05;
    for (let i = 0; i < SFX + 6; i++) load(i);
  }
  if (ac.state !== "running") ac.resume().then(icon, icon);
}
// Browsers differ on which event may start audio, so every kind of press tries until one works.
for (const e of ["pointerdown", "mousedown", "pointerup", "touchend", "click", "keydown"])
  addEventListener(e, () => { if (!muted && (ac?.state !== "running" || stalled())) wake(); }, true);
let loudest = 0;
function heard() {
  const ready = `${pcm.filter(Boolean).length} of ${TOTAL} sounds ready${spare ? " (made on page)" : ""}`;
  if (!ac) return `${ready}\naudio starts on your first click`;
  const x = new Float32Array(ear.fftSize);
  ear.getFloatTimeDomainData(x);
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  loudest = Math.max(loudest, peak);
  return `${ready}\naudio ${ac.state}, clock ${ac.currentTime.toFixed(1)} s, ${ac.sampleRate / 1000} kHz\noutput level ${peak.toFixed(2)}, loudest ${loudest.toFixed(2)}`;
}
// The same plug sound through an ordinary media element, bypassing Web Audio.
function plain() {
  const s = pcm[4];
  if (!s) return;
  const v = new DataView(new ArrayBuffer(44 + s.length * 2)), put = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  put(0, "RIFF"); v.setUint32(4, 36 + s.length * 2, true); put(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); put(36, "data"); v.setUint32(40, s.length * 2, true);
  s.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  const el = new Audio(URL.createObjectURL(new Blob([v], { type: "audio/wav" })));
  const say = (t) => { $("tested").textContent = t; };
  el.play().then(() => say("test playing"), (e) => say(`test refused: ${e.name}`));
}
function icon() {
  $("sound").dataset.off = muted;
  $("sound").setAttribute("aria-pressed", String(!muted));
  $("sound").title = muted ? "Turn sound on" : "Turn sound off";
}
// Layers all start at the same loop origin and run silently, so any order of patching is in time.
function layer(i) {
  const src = ac.createBufferSource(), g = ac.createGain(), len = sounds[SFX + i].duration;
  src.buffer = sounds[SFX + i]; src.loop = true; g.gain.value = 0;
  src.connect(g).connect(music);
  const t = Math.max(loopAt, ac.currentTime + 0.02);
  src.start(t, (t - loopAt) % len);
  layers[i] = g; mix(i);
}
function mix(i) {
  if (layers[i]) layers[i].gain.setTargetAtTime(levels[i], ac.currentTime + (levels[i] ? 0.12 : 0), levels[i] ? 0.18 : 0.06);
}
function sfx(id, gain, pan, rate) {
  if (!ac || !sounds[id]) return;
  const s = ac.createBufferSource(), g = ac.createGain(), p = ac.createStereoPanner();
  s.buffer = sounds[id]; s.playbackRate.value = rate; g.gain.value = gain; p.pan.value = pan;
  s.connect(g).connect(p).connect(out); s.start();
  if (id >= 4 && id < 10) {
    music.gain.cancelScheduledValues(ac.currentTime);
    music.gain.setTargetAtTime(0.45, ac.currentTime, 0.008);
    music.gain.setTargetAtTime(0.8, ac.currentTime + 0.12, 0.16);
    navigator.vibrate?.(18);
  } else if (id === 10) navigator.vibrate?.([12, 30, 12]);
}

// ---- page ------------------------------------------------------------------
const NAMES = ["Red", "Orange", "Yellow", "Green", "Blue", "Purple"];
let shown = "";
function status(seated, won, clock, round, focus, cursor) {
  canvas.style.cursor = ["default", "grab", "grabbing"][cursor];
  const secs = Math.floor(clock), key = [seated, won, won ? secs : 0, focus, round, cursor].join();
  if (key === shown) return;
  shown = key;
  $("count").textContent = `${seated} of 6 connected`;
  $("hint").textContent = won ? "" : focus >= 0 ? (cursor === 2 ? `${NAMES[focus]}: click the ${NAMES[focus].toLowerCase()} hole` : `${NAMES[focus]} cable`)
    : seated === 0 ? (round ? "The holes have moved. Match the colours again." : "Pick up a cable and match its colour on the box") : "";
  $("done").hidden = !won;
  if (won) $("time").textContent = `All six patched in ${secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`}`;
}
// The canvas always matches the screen's pixels; the scene is rendered at `scale` times that and
// rebuilt at full size over successive frames. The scale steps down when 60 fps slips (to half native
// at the lowest) and climbs back while it holds, waiting longer before each retry that failed.
const GOAL = 60, LEAST = 0.5;
let scale = 0, wait = 3, climbed = false, steady = 0, sized = "", inner = "";
function fit() {
  const d = Math.min(devicePixelRatio || 1, 3);
  const w = Math.max(2, Math.round(canvas.clientWidth * d)), h = Math.max(2, Math.round(canvas.clientHeight * d));
  scale ||= Math.max(LEAST, Math.min(d < 1.75 ? 1 : 0.7, Math.sqrt(3e6 / (w * h))));
  const key = [w, h, scale].join();
  if (key === sized) return false;
  sized = key;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const a = Math.round(w * scale), b = Math.round(h * scale);
  inner = `${a} × ${b} (${Math.round(scale * 100)}% of native)`;
  X.pb_resize(H, a, b, w, h);
  return true;
}
function pace(mid) {
  if (mid > 1.2 / GOAL) {
    if (climbed) wait = Math.min(wait * 2, 40);
    climbed = false; steady = 0;
    if (scale > LEAST) { scale = Math.max(LEAST, scale * Math.min(0.88, Math.sqrt(1 / GOAL / mid))); fit(); }
  } else if (++steady >= wait && scale < 1) { steady = 0; climbed = true; scale = Math.min(1, scale + 0.15); fit(); }
}

// ---- meter -----------------------------------------------------------------
let gaps = [], cpu = 0, resting = 0;
function meter() {
  const f = $("fps"), n = gaps.length;
  if (n) {
    const mean = gaps.reduce((a, b) => a + b) / n, worst = Math.max(...gaps);
    const fps = Math.round(1 / mean);
    f.dataset.level = fps >= GOAL * 0.95 ? "good" : fps >= GOAL * 0.6 ? "fair" : "poor";
    $("rate").textContent = `${fps} fps`;
    $("detail").textContent = `goal ${GOAL}, slowest frame ${Math.round(worst * 1000)} ms\nscript ${(cpu / n).toFixed(1)} ms per frame\nrendering ${inner}`;
  }
  $("rest").textContent = resting > 20 ? "resting" : "";
  gaps = []; cpu = 0; resting = 0;
  $("audio").textContent = heard();
}
// Fingers cover what they hold, so touch aims a little above the fingertip.
const send = (kind) => (e) => {
  const r = canvas.getBoundingClientRect(), touch = e.pointerType === "touch";
  const lift = touch && kind !== 1 ? 34 : 0;
  X.pb_pointer(H, kind, ((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - lift - r.top) / r.height) * 2, touch ? 0.9 : 0.25);
};
function fail(m) { $("load").hidden = false; $("load").textContent = m; }

async function main() {
  if (!gl) return fail("This game needs WebGL 2, which this browser has turned off.");
  const m = await WebAssembly.instantiate(bytes, { env });
  X = m.instance.exports; X.__wasm_call_ctors?.();
  render();
  const pause = () => new Promise((r) => setTimeout(r));
  await pause();
  H = X.pb_open((Date.now() & 0x7fffffff) | 1, matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 0);
  for (let i = 0; i < 3; i++) { await pause(); X.pb_bake(H, i); }
  fit();
  // Resizing clears a canvas, so repaint before the browser shows it.
  new ResizeObserver(() => { if (fit()) X.pb_frame(H, 0, 1); }).observe(canvas);
  // Safari runs animation frames at half rate or less in an embedded page until the first click, but
  // still delivers mouse movement in full, so until then movement draws too. Speeds seen before the
  // click describe that limit, not this machine, and must not lower the quality.
  let last = performance.now(), seen = 0, times = [], flowing = false;
  let awake = window.top === window;
  for (const e of ["pointerup", "keydown"]) addEventListener(e, () => { awake = true; }, true);
  canvas.addEventListener("pointermove", (e) => { send(0)(e); if (!awake && !window.pbTest && seen && performance.now() - last > 11) step(performance.now()); });
  canvas.addEventListener("pointerdown", (e) => { if (e.button) return; canvas.setPointerCapture(e.pointerId); send(1)(e); });
  canvas.addEventListener("pointerup", (e) => { if (!e.button) { if (e.pointerType !== "touch") send(0)(e); send(2)(e); } });
  canvas.addEventListener("pointercancel", send(3));
  $("again").addEventListener("click", () => X.pb_deal(H));
  $("sound").addEventListener("click", () => {
    muted = !muted;
    wake();
    out.gain.setTargetAtTime(muted ? 0 : 1, ac.currentTime, 0.02);
    if (!muted) sfx(1, 0.8, 0, 1);
    icon();
  });
  icon();
  $("test").addEventListener("click", plain);
  document.addEventListener("visibilitychange", () => { if (ac) document.hidden ? ac.suspend() : ac.resume(); });
  const step = (now) => {
    const dt = Math.max(0, (now - last) / 1000); last = Math.max(last, now);
    const t0 = performance.now(), drew = X.pb_frame(H, dt, 1);
    if (seen++ === 0) { $("load").hidden = true; setInterval(meter, 1000); }
    // Only gaps between two drawn frames say anything about speed; a still picture is not redrawn.
    if (drew && flowing && dt < 1) { gaps.push(dt); cpu += performance.now() - t0; if (seen > 30 && awake) times.push(dt); }
    if (!drew) resting++;
    flowing = !!drew;
    if (times.length >= 24 || (times.length >= 6 && times.at(-1) > 0.08)) {
      const mid = times.sort((a, b) => a - b)[times.length >> 1];
      times = [];
      if (!window.pbTest) pace(mid);
    }
  };
  const tick = (now) => {
    if (awake || !seen || now - last > 6) step(now);
    if (!window.pbTest) requestAnimationFrame(tick);
  };
  $("fps").addEventListener("click", () => { const d = $("more"); d.hidden = !d.hidden; $("fps").setAttribute("aria-expanded", String(!d.hidden)); });
  if (window.pbTest) window.pb = { pace, get scale() { return scale; }, X, H, tick, env, pcm, sounds, levels, get ac() { return ac; }, get out() { return out; }, fallback };
  requestAnimationFrame(tick);
}
main().catch((e) => { console.error(e); fail("The game could not start on this graphics driver."); });
