// Everything the browser must do itself: WebGL calls, Web Audio playback, pointer events.
// Game logic, physics, modelling, rendering order and sound synthesis all live in the Blood module.
const $ = (id) => document.getElementById(id);
const canvas = $("view");
const HAND = matchMedia("(pointer: coarse)").matches;
const MOBILE = MODE === 1 && HAND;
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
const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, powerPreference: MOBILE ? "default" : "high-performance" });
if (gl) { gl.getExtension("EXT_color_buffer_float"); gl.getExtension("EXT_color_buffer_half_float"); gl.getExtension("OES_texture_float_linear"); }
const table = [null], unused = [];
function keep(o) {
  const i = unused.pop() ?? table.length;
  table[i] = o;
  return i;
}
let prog = null, dots = null;
const where = (p, n) => {
  const name = text(p, n);
  return (prog.at[name] ??= { l: gl.getUniformLocation(prog.p, name) }).l;
};
function texture(filter, wrap, unit = 0) {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return t;
}
// The scene and its resolved image share a texture. Allocate storage only for targets
// that are actually drawn into, or sampled before their first draw (the history).
function targetTexture(o, unit) {
  const t = texture(o.kind ? gl.LINEAR : gl.NEAREST, gl.CLAMP_TO_EDGE, unit);
  const format = [gl.DEPTH_COMPONENT24, gl.RG8, gl.RGBA16F, gl.RGBA16F, gl.RGBA8][o.kind];
  gl.texStorage2D(gl.TEXTURE_2D, 1, format, o.w, o.h);
  o.t = t;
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
  gl_number(np, nn, x) { const l = where(np, nn); if (l) gl.uniform1i(l, x); },
  gl_bind(np, nn, unit, t) {
    const o = table[t];
    const image = o.t ?? targetTexture(o, unit);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, image);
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
  gl_target(w, h, kind) { return keep({ w, h, kind }); },
  gl_free(i) {
    const o = table[i];
    if (o.f) gl.deleteFramebuffer(o.f);
    if (o.t && !o.shared) gl.deleteTexture(o.t);
    if (o.depth) gl.deleteRenderbuffer(o.depth);
    table[i] = null;
    unused.push(i);
  },
  gl_into(i, clear) {
    const o = i ? table[i] : { f: null, w: canvas.width, h: canvas.height };
    if (i && !o.f) {
      o.f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, o.f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, o.kind ? gl.COLOR_ATTACHMENT0 : gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, o.t ?? targetTexture(o), 0);
      if (o.kind === 3) {
        o.depth = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, o.depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, o.w, o.h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, o.depth);
      }
    } else gl.bindFramebuffer(gl.FRAMEBUFFER, o.f);
    gl.viewport(0, 0, o.w, o.h);
    if (clear) { gl.clearColor(0.03, 0.022, 0.016, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); }
  },
  gl_resolve(a, b) {
    // Temporal AA already integrates subpixel samples. Keep the single colour sample
    // in place for bloom and tone mapping, and discard only the scene depth.
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
    table[b].t = table[a].t;
    table[b].shared = true;
  },
  gl_state(depth, add) {
    depth ? gl.enable(gl.DEPTH_TEST) : gl.disable(gl.DEPTH_TEST);
    gl.depthMask(!add);
    add ? gl.enable(gl.BLEND) : gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
  },
  gl_veil() { gl.disable(gl.DEPTH_TEST); gl.depthMask(true); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); },
  gl_full() { gl.bindVertexArray(null); gl.drawArrays(gl.TRIANGLES, 0, 3); },
  host_sfx: (id, gain, pan, rate) => sfx(id, gain, pan, rate),
  host_layer: (id, level) => { levels[id] = level; mix(id); },
  host_status: (...a) => status(...a),
  host_table: (...a) => arrange(a),
  host_dial: (i, at, on) => { dial = i < 0 ? "" : reading(i, at, on); hand = i === 11 ? ` (click for ${at > 0.5 ? "A" : "B"})` : i > 8 ? "" : i > 4 ? " (click to switch)" : " (drag to turn)"; },
  host_rack: (p, n) => { set = [...mem.f32(p, n)]; rack(set[9]); },
  host_spin: (on, seconds) => spin(on, seconds),
  host_quiet: (why) => { quiet = why; },
  host_pcm: (id, p, n) => take(id, id < FIRST ? mem.f32(p, n).slice() : short(mem.f32(p, n))),
};

// ---- sound -----------------------------------------------------------------
const RATE = 48000, SFX = 24;
const pcm = [], sounds = [], levels = [], layers = [], reels = [];
let ac = null, out = null, music = null, ear = null, muted = false, loopAt = 0, lastT = -1, lastAt = 0;
// After the effects come the room the DECAY knob opens, DRIVE's curve, then the mode's music parts.
const ROOM = SFX, CURVE = SFX + 1, FIRST = SFX + 2, PARTS = [6, 20, 30][MODE], TOTAL = FIRST + PARTS;
// Devices, in the order the module numbers them.
const DEVICES = ["PS-6", "TB-2", "FRE-3", "01T", "BRK-7"], TEMPO = MODE === 2 ? [92, 130, 74, 150, 172] : [92];
let set = null, fx = null, turning = true, lag = 0, tempo = 92, afresh = false;
const STILL = 0.02;
// Music is kept as 16-bit and turned into a playable buffer only while it is heard.
const short = (s) => {
  // Avoid materialising a million boxed samples per loop via TypedArray.from.
  const out = new Int16Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = Math.max(-1, Math.min(1, s[i])) * 32767;
  return out;
};
const ready = () => pcm.reduce((n) => n + 1, 0);
let crew = [], spare = false;
let requested = MOBILE ? FIRST + 6 : TOTAL;
const jobs = Array.from({ length: requested }, (_, i) => i).filter((i) => i !== CURVE);
function sooner(device) {
  if (MODE !== 2) return;
  const from = FIRST + device * 6, mine = jobs.filter((i) => i >= from && i < from + 6);
  if (!mine.length) return;
  const rest = jobs.filter((i) => !mine.includes(i));
  jobs.splice(0, jobs.length, ...mine, ...rest);
}
function take(id, s) {
  if (pcm[id]) return;
  pcm[id] = s;
  if (ac) id < FIRST ? load(id) : levels[id - FIRST] && mix(id - FIRST);
  if (ready() === requested) { crew.forEach((w) => w.terminate()); crew = []; }
}
// Sounds are rendered off the main thread, two or three at once. If a browser refuses the workers,
// the page renders them itself, one per pause, so the game is never silent.
function render() {
  try {
    const url = URL.createObjectURL(new Blob([`let X;
      const env = {}, short = ${short};
      onmessage = async ({ data }) => {
        if (typeof data === "number") return X.pb_sound(${MODE}, data);
        const m = await WebAssembly.compile(data);
        for (const i of WebAssembly.Module.imports(m)) env[i.name] = () => 0;
        env.host_pcm = (id, p, n) => {
          const x = new Float32Array(X.memory.buffer, p >>> 0, Number(n)), s = id < ${FIRST} ? x.slice() : short(x);
          postMessage({ id, s }, [s.buffer]);
        };
        X = (await WebAssembly.instantiate(m, { env })).exports;
        X.__wasm_call_ctors?.();
        postMessage({});
      };
      onunhandledrejection = (e) => { throw e.reason; };`], { type: "text/javascript" }));
    const hands = MOBILE ? 1 : Math.max(1, Math.min(MODE ? 3 : 1, (navigator.hardwareConcurrency || 4) - 1));
    for (let k = 0; k < hands; k++) {
      const w = new Worker(url);
      w.onmessage = ({ data }) => { if (jobs.length) w.postMessage(jobs.shift()); if (data.s) take(data.id, data.s); };
      w.onerror = fallback;
      w.postMessage(bytes);
      crew.push(w);
    }
    URL.revokeObjectURL(url);
    if (MOBILE) return;
    let had = ready();
    const watch = setInterval(() => {
      const n = ready();
      if (n === requested || spare) return clearInterval(watch);
      if (document.hidden) return;
      if (n === had) fallback();
      had = n;
    }, 6000);
  } catch { fallback(); }
}
function fallback() {
  if (spare) return;
  spare = true;
  crew.forEach((w) => w.terminate()); crew = [];
  for (let i = 0; i < requested; i++) if (!pcm[i] && !jobs.includes(i)) jobs.push(i);
  const next = () => {
    while (jobs.length && pcm[jobs[0]]) jobs.shift();
    if (!jobs.length) { if (MOBILE) spare = false; return; }
    X.pb_sound(MODE, jobs.shift());
    setTimeout(next, 60);
  };
  next();
}
function load(id) {
  const s = pcm[id];
  if (!s || sounds[id] || id === CURVE) return;
  // Playback converts sample rates by itself, but the room must already be at the output's own rate.
  const rate = id === ROOM ? ac.sampleRate : RATE, k = RATE / rate, n = Math.floor(s.length / 2 / k) - (k === 1 ? 0 : 2);
  const b = ac.createBuffer(2, n, rate), l = b.getChannelData(0), r = b.getChannelData(1);
  for (let i = 0; i < n; i++) {
    const at = Math.floor(i * k), f = i * k - at, j = 2 * at;
    l[i] = s[j] + (f && f * (s[j + 2] - s[j])); r[i] = s[j + 1] + (f && f * (s[j + 3] - s[j + 1]));
  }
  sounds[id] = b;
  if (id === ROOM) fx.room.buffer = b;
}
// A context can claim to run while its clock stands still. Seen on two presses, it is replaced.
function stalled() {
  if (!ac || ac.state !== "running") return false;
  const now = performance.now(), stuck = lastT === ac.currentTime && now - lastAt > 500;
  if (lastT !== ac.currentTime) { lastT = ac.currentTime; lastAt = now; }
  return stuck;
}
function wake() {
  // On phones, play like a music app rather than following the ringer switch.
  try { navigator.audioSession.type = "playback"; } catch {}
  if (stalled()) { ac.close().catch(() => {}); ac = null; sounds.length = 0; layers.length = reels.length = 0; lastT = -1; }
  if (!ac) {
    ac = new (window.AudioContext ?? window.webkitAudioContext)({ latencyHint: "interactive" });
    out = ac.createGain();
    out.gain.value = muted ? 0 : 1;
    const limit = ac.createDynamicsCompressor();
    limit.threshold.value = -5; limit.knee.value = 6; limit.ratio.value = 8; limit.attack.value = 0.002; limit.release.value = 0.12;
    ear = ac.createAnalyser(); ear.fftSize = 2048;
    out.connect(limit).connect(ear).connect(ac.destination);
    ac.onstatechange = icon;
    music = ac.createGain(); music.gain.value = 0.8;
    fx = chain(); music.connect(fx.gain); fx.level.connect(out);
    rack(0);
    loopAt = ac.currentTime + 0.05; lag = 0;
    for (let i = 0; i < FIRST; i++) load(i);
    levels.forEach((on, k) => on && mix(k));
  }
  if (ac.state !== "running") ac.resume().then(icon, icon);
}
// The board, live: gain, distortion, tone, then echo and room, then level. The numbers come from the
// Blood module; at the starting settings each stage passes the music through unchanged.
function chain() {
  const gain = () => ac.createGain(), f = { gain: gain(), hot: gain(), bend: ac.createWaveShaper(), cool: gain(), low: ac.createBiquadFilter(),
    high: ac.createBiquadFilter(), echo: gain(), back: gain(), send: gain(), room: ac.createConvolver(), level: gain() };
  f.bend.curve = pcm[CURVE]; f.bend.oversample = "2x";
  f.low.type = "lowpass"; f.low.Q.value = 0.5;
  f.high.type = "highshelf"; f.high.frequency.value = 2600;
  f.gain.connect(f.hot).connect(f.bend).connect(f.cool).connect(f.low).connect(f.high).connect(f.level);
  // Dotted eighths at the device's tempo, crossing from side to side and dulling as they repeat.
  const time = 60 / tempo * 0.75, a = ac.createDelay(1), b = ac.createDelay(1), dull = ac.createBiquadFilter(), thin = ac.createBiquadFilter();
  const left = ac.createStereoPanner(), right = ac.createStereoPanner(), wet = gain();
  a.delayTime.value = b.delayTime.value = time; left.pan.value = -0.55; right.pan.value = 0.55; wet.gain.value = 0.62;
  dull.type = "lowpass"; dull.frequency.value = 3400; dull.Q.value = 0.5; thin.type = "highpass"; thin.frequency.value = 180; thin.Q.value = 0.5;
  f.high.connect(f.echo).connect(thin).connect(dull).connect(a);
  a.connect(left).connect(wet); a.connect(f.back).connect(b); b.connect(right).connect(wet);
  f.back2 = gain(); b.connect(f.back2).connect(dull);
  wet.connect(f.level); wet.connect(f.send); f.high.connect(f.send);
  f.send.connect(f.room).connect(f.level);
  f.taps = [a, b];
  return f;
}
function rack(soft) {
  if (!fx || !set) return;
  // Half the sample rate is as open as a filter gets; higher is out of range.
  set[3] = Math.min(set[3], ac.sampleRate / 2);
  const to = [fx.gain.gain, fx.hot.gain, fx.cool.gain, fx.low.frequency, fx.high.gain, fx.echo.gain, fx.back.gain, fx.send.gain, fx.level.gain];
  to.forEach((p, i) => {
    if (!soft) return (p.value = set[i]);
    const last = i === 8, t = ac.currentTime;
    p.cancelScheduledValues(t);
    p.setTargetAtTime(set[i], t + (last ? set[10] : 0), last && set[10] ? 0.09 : soft);
  });
  soft ? fx.back2.gain.setTargetAtTime(set[6], ac.currentTime, soft) : (fx.back2.gain.value = set[6]);
}
// Browsers differ on which event may start audio, so every kind of press tries until one works.
for (const e of ["pointerdown", "mousedown", "pointerup", "touchend", "click", "keydown"])
  addEventListener(e, () => { if (muted) return; if (ac?.state !== "running" || stalled()) wake(); rouse(e); }, true);
// Safari can report Web Audio as running yet send nothing to the speakers until the page has also
// played an ordinary media element. So the first presses play a quarter second too quiet to hear.
let roused = false, hush = null;
function rouse(kind) {
  if (roused) return;
  hush ??= new Audio(wav(Float32Array.from({ length: RATE / 2 }, (_, i) => 0.0006 * Math.sin((i >> 1) * 0.03))));
  hush.play().then(() => { if (kind === "click" || kind === "touchend" || kind === "keydown") roused = true; ac?.resume(); }, () => {});
}
let loudest = 0;
function heard() {
  const done = `${ready()} of ${requested} sounds ready${spare ? " (made on page)" : ""}`;
  if (!ac) return `${done}\naudio starts on your first click`;
  const x = new Float32Array(ear.fftSize);
  ear.getFloatTimeDomainData(x);
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  loudest = Math.max(loudest, peak);
  return `${done}\naudio ${ac.state}, clock ${ac.currentTime.toFixed(1)} s, ${ac.sampleRate / 1000} kHz\noutput level ${peak.toFixed(2)}, loudest ${loudest.toFixed(2)}`;
}
// Interleaved stereo as a file an ordinary media element can play.
function wav(s) {
  const v = new DataView(new ArrayBuffer(44 + s.length * 2)), put = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  put(0, "RIFF"); v.setUint32(4, 36 + s.length * 2, true); put(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); put(36, "data"); v.setUint32(40, s.length * 2, true);
  s.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  return URL.createObjectURL(new Blob([v], { type: "audio/wav" }));
}
// The plug sound through a media element, bypassing Web Audio.
function plain() {
  if (!pcm[4]) return;
  const el = new Audio(wav(pcm[4]));
  const say = (t) => { $("tested").textContent = t; };
  el.play().then(() => say("test playing"), (e) => say(`test refused: ${e.name}`));
}
function icon() {
  $("sound").dataset.off = muted;
  $("sound").setAttribute("aria-pressed", String(!muted));
  $("sound").title = muted ? "Turn sound on" : "Turn sound off";
}
// Every part starts in step with the same loop origin, so any order of patching is in time.
function layer(k, atOnce) {
  const s = pcm[FIRST + k];
  if (!s) return;
  if (afresh) { afresh = false; loopAt = ac.currentTime + 0.02; lag = 0; }
  if (!sounds[FIRST + k]) {
    const n = s.length / 2, b = ac.createBuffer(2, n, RATE), l = b.getChannelData(0), r = b.getChannelData(1);
    for (let i = 0; i < n; i++) { l[i] = s[2 * i] / 32767; r[i] = s[2 * i + 1] / 32767; }
    sounds[FIRST + k] = b;
  }
  const src = ac.createBufferSource(), g = ac.createGain(), len = sounds[FIRST + k].duration;
  src.buffer = sounds[FIRST + k]; src.loop = true; g.gain.value = atOnce ? levels[k] : 0;
  src.connect(g).connect(music);
  const t = Math.max(loopAt, ac.currentTime + 0.02);
  // Coming up to speed covers half the distance, so the loop's origin was set back to match.
  const up = loopAt + lag - t;
  if (!turning) src.playbackRate.value = STILL;
  else if (up > 0) { src.playbackRate.setValueAtTime(STILL, t); src.playbackRate.linearRampToValueAtTime(1, t + 2 * up); }
  src.start(t, Math.max(0, t - loopAt - lag) % len);
  layers[k] = g; reels[k] = src;
}
// The power switch. Off, every part slows together to a stop, sinking in pitch; on, they start
// again from the top of the loop and spin up.
function spin(on, seconds) {
  turning = !!on;
  if (!ac) return;
  const t = ac.currentTime + 0.02;
  if (!on) {
    for (const r of reels) {
      if (!r) continue;
      const now = r.playbackRate.value;
      r.playbackRate.cancelScheduledValues(t);
      r.playbackRate.setValueAtTime(now, t);
      r.playbackRate.linearRampToValueAtTime(STILL, t + seconds);
      r.stop(t + seconds + 0.5);
    }
    return;
  }
  layers.forEach((g, i) => { if (!g) return; g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, 0.015); reels[i].stop(t + 0.12); layers[i] = reels[i] = null; });
  loopAt = t; lag = seconds / 2; afresh = false;
  levels.forEach((level, k) => level && layer(k, true));
}
function mix(k) {
  if (!ac) return;
  if (levels[k] && !layers[k]) layer(k);
  const g = layers[k], src = reels[k];
  if (!g) return;
  g.gain.setTargetAtTime(levels[k], ac.currentTime + (levels[k] ? 0.12 : 0), levels[k] ? 0.18 : 0.06);
  // A part unheard for a moment gives its memory back.
  if (!levels[k]) setTimeout(() => {
    if (levels[k] || layers[k] !== g) return;
    try { src.stop(); } catch {}
    g.disconnect(); layers[k] = reels[k] = null; sounds[FIRST + k] = undefined;
  }, 600);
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
const KNOBS = ["Gain", "Drive", "Tone", "Decay", "Level"];
let shown = "", dial = "", hand = "", quiet = 0;
// What the control under the pointer is set to, in words.
function reading(i, at, on) {
  if (i === 9) return at > 0.5 ? "Power is on" : "Power is off";
  if (i === 11) return at > 0.5 ? "Setup B" : "Setup A";
  if (i === 10) return at > 0.5 ? "Music is muted" : "Mute the music";
  if (i > 4) return `${KNOBS[i - 5]} is ${at > 0.5 ? "on" : "off"}`;
  const pct = Math.round(at * 100), db = (at - 0.5) * 24, tone = Math.round(Math.abs(at - 0.5) * 200);
  const now = i === 0 ? `${db > 0.05 ? "+" : ""}${db.toFixed(1).replace("-0.0", "0.0").replace("-", "−")} dB` : i === 2 ? (tone ? `${tone}% ${at < 0.5 ? "darker" : "brighter"}` : "neutral") : `${pct}%`;
  return `${KNOBS[i]}: ${now}${on ? "" : ", switched off"}`;
}
const GENRES = ["dusty lo-fi", "acid techno", "slow dub", "chiptune", "jungle"];
const BLENDS = [["Acid Lounge", 0, 1], ["Slow Smoke", 0, 2], ["Save Point", 0, 3], ["Deep Acid", 1, 2], ["Boss Fight", 1, 3], ["Space Station", 2, 3]];
let desk = { stage: 0, free: 0, blend: -1, on: 0, card: -1, coming: -1 };
function arrange([stage, free, blend, on, card, coming]) {
  if (on !== desk.on) {
    // Another device, another tempo: its loops start from the top when the first plug lands.
    tempo = TEMPO[on]; afresh = true;
    if (fx) fx.taps.forEach((d) => d.delayTime.setTargetAtTime(60 / tempo * 0.75, ac.currentTime, 0.05));
  }
  if (card >= 0 && card !== desk.card) sooner(card);
  desk = { stage, free, blend, on, card, coming };
  if (MOBILE) {
    // The rack adds parts in order. Leave unopened devices and blends out of memory.
    const end = free ? TOTAL : FIRST + [6, 8, 11, 14][stage];
    if (end > requested) {
      while (requested < end) jobs.push(requested++);
      if (!crew.length && !spare) queueMicrotask(render);
    }
  }
}
function hint(seated, won, round, focus, cursor) {
  const { stage, free, blend, on, card, coming } = desk, name = NAMES[focus];
  if (dial) return dial + (cursor === 1 ? hand : "");
  if (card >= 0) return `${DEVICES[card]}: ${GENRES[card]}, ${TEMPO[card]} BPM${cursor === 3 ? ". Click to put it on the table" : ""}`;
  if (coming >= 0) return `Here comes the ${DEVICES[coming]}: ${GENRES[coming]}`;
  if (quiet && (seated || won) && focus < 0) return quiet === 1 ? "The mixer is muted" : "The mixer is switched off";
  if (won) return "";
  if (MOBILE && focus >= 0 && cursor === 2) {
    const goal = free ? "an open socket" : "the " + name.toLowerCase() + " socket";
    return (finger ? "Drag to " : "Tap ") + goal;
  }
  if (focus >= 0) return cursor !== 2 ? `${name} cable` : free ? `${name}: any open hole will do` : `${name}: click the ${name.toLowerCase()} hole`;
  if (blend >= 0) return `${BLENDS[blend][0]}: ${DEVICES[BLENDS[blend][1]]} and ${DEVICES[BLENDS[blend][2]]} blended`;
  if (seated) return "";
  if (free) return "Any cable fits any hole now. Share them between two devices to find a blend";
  if (MODE === 2) return "Match the cables to the holes, or play another device from your hand";
  if (MOBILE && !stage) return "Drag a cable or tap its colour, then tap a socket";
  if (stage) return `Match the colours again. The ${DEVICES[stage]} has holes too`;
  return round ? "The holes have moved. Match the colours again." : "Pick up a cable and match its colour on the box";
}
// The panel behind the rack's buttons, and the device in it, are drawn by the scene. This says where.
function banner() {
  if ($("done").hidden) return;
  const v = canvas.getBoundingClientRect(), a = $("done").getBoundingClientRect(), s = $("stage").getBoundingClientRect(), w = v.width / 2, h = v.height / 2;
  X.pb_banner(H, (a.left + a.width / 2 - v.left) / w - 1, 1 - (a.top + a.height / 2 - v.top) / h, a.width / 2 / w, a.height / 2 / h,
    1 - (s.top + s.height / 2 - v.top) / h, s.height / 2 / h, 10 / h);
}
function status(seated, won, clock, round, focus, cursor) {
  canvas.style.cursor = ["default", "grab", "grabbing", "pointer"][cursor];
  const secs = Math.floor(clock), key = [seated, won, won ? secs : 0, focus, round, cursor, dial, quiet, ...Object.values(desk)].join();
  if (key === shown) return;
  shown = key;
  $("count").textContent = `${seated} of 6 connected`;
  $("hint").textContent = hint(seated, won, round, focus, cursor);
  $("done").hidden = !won || desk.coming >= 0;
  // The module is in the middle of a frame here and takes no calls until it is done.
  if (MODE === 1) queueMicrotask(banner);
  if (!won) return;
  $("time").textContent = `All six patched in ${secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`}`;
  $("skip").hidden = MODE !== 1 || desk.stage === 3;
  $("again").textContent = MODE !== 1 ? "Play again" : desk.stage < 3 ? `Bring in the ${DEVICES[desk.stage + 1]}` : "Unlock free patching";
}
// Reconstruct at canvas resolution, but adjust the scene resolution to keep up
// with the display. Leave thermal headroom on touch devices.
const MOST = HAND ? 0.75 : 1, LEAST = HAND ? 0.4 : 0.5;
let goal = MOBILE ? 30 : 60, scale = MOBILE ? 0.75 : 0, wait = 2, climbed = false, steady = 0, sized = "", inner = "", fine = MOBILE ? 1.5 : 2, skip = 0;
const cadence = [], times = [];
function observeRefresh(dt, idle) {
  if (HAND || dt < 0.003 || dt > 0.04) return;
  cadence.push(dt);
  if (cadence.length < 24) return;
  // The faster intervals reveal the refresh period even with missed frames.
  // Only lower the estimate at rest, when the GPU cannot be the bottleneck.
  cadence.sort((a, b) => a - b);
  const hz = Math.min(240, Math.max(60, Math.round(0.2 / cadence[5]) * 5));
  if (hz > goal || idle) goal = hz;
  cadence.length = 0;
}
function fit() {
  // Keep a fixed scene size during playback. Reallocating every render target
  // while the GPU is busy can temporarily require both sets of buffers.
  const limit = MOBILE ? Math.sqrt(900000 / (canvas.clientWidth * canvas.clientHeight)) : Infinity;
  const d = Math.min(devicePixelRatio || 1, fine, limit);
  const w = Math.max(2, Math.round(canvas.clientWidth * d)), h = Math.max(2, Math.round(canvas.clientHeight * d));
  scale ||= Math.max(LEAST, Math.min(MOST, d < 1.75 ? 1 : 0.7, Math.sqrt(3e6 / (w * h))));
  const key = [w, h, scale].join();
  if (key === sized) return false;
  sized = key;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const a = Math.round(w * scale), b = Math.round(h * scale);
  inner = `${a} × ${b} (${Math.round((scale * d * 100) / (devicePixelRatio || 1))}% of native)`;
  X.pb_resize(H, a, b, w, h);
  if (MOBILE) {
    if (finger) cancelFinger();
    X.pb_phone(H, canvas.clientHeight, motionPreference.matches ? 0 : 1);
  }
  // Making new buffers holds up the next few frames, which says nothing about drawing speed.
  times.length = 0;
  skip = 6;
  return true;
}
function pace(seconds, frames = 24) {
  const load = seconds * goal;
  if (load > 1.12) {
    if (climbed) wait = Math.min(wait * 3, 60);
    climbed = false; steady = 0;
    if (scale > LEAST) {
      scale = Math.max(LEAST, scale * Math.min(0.9, 1 / Math.sqrt(load)));
      fit();
    } else if (HAND && seconds > 0.025 && fine > 1.25 && devicePixelRatio > 1.25) {
      fine = Math.max(1.25, Math.min(fine, devicePixelRatio) - 0.25);
      fit();
    }
  } else if (load > 1.05) {
    steady = 0;
  } else if (scale < MOST && (steady += seconds * frames) >= wait) {
    steady = 0; climbed = true;
    scale = Math.min(MOST, scale + 0.1);
    fit();
  }
}

// ---- meter -----------------------------------------------------------------
let gaps = [], cpu = 0, resting = 0;
function meter() {
  const f = $("fps"), n = gaps.length;
  if (n) {
    const mean = gaps.reduce((a, b) => a + b) / n, worst = Math.max(...gaps);
    const fps = Math.round(1 / mean);
    f.dataset.level = fps >= goal * 0.95 ? "good" : fps >= goal * 0.6 ? "fair" : "poor";
    $("rate").textContent = `${fps} fps`;
    $("detail").textContent = `goal ${goal}, slowest frame ${Math.round(worst * 1000)} ms\nscript ${(cpu / n).toFixed(1)} ms per frame\nrendering ${inner}`;
  }
  $("rest").textContent = resting > 20 ? "resting" : "";
  gaps = []; cpu = 0; resting = 0;
  $("audio").textContent = heard();
}
const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
let finger = null;
function point(kind, e) {
  const r = canvas.getBoundingClientRect(), touch = MOBILE || e.pointerType === "touch";
  const lift = !MOBILE && touch && kind !== 1 ? 34 : 0;
  X.pb_pointer(H, kind, ((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - lift - r.top) / r.height) * 2, touch ? 0.9 : 0.25);
}
function cancelFinger() {
  if (!finger) return;
  X.pb_pointer(H, 3, 0, 0, 0.9);
  finger = null;
  shown = "";
}
function touchControls() {
  const move = e => {
    if (finger?.id !== e.pointerId) return;
    // Filter tap jitter on plugs while allowing fine knob adjustments.
    if (finger.tap && Math.hypot(e.clientX - finger.x, e.clientY - finger.y) < 7) return;
    finger.tap = false;
    point(0, e);
  };
  canvas.onpointerdown = e => {
    if (finger || e.button || !e.isPrimary) return;
    canvas.setPointerCapture(e.pointerId);
    point(1, e);
    finger = { id: e.pointerId, x: e.clientX, y: e.clientY, tap: X.pb_target(H, 0) >= 0 };
    shown = "";
  };
  canvas.onpointermove = move;
  canvas.onpointerup = e => {
    if (finger?.id !== e.pointerId) return;
    move(e);
    point(2, e);
    finger = null;
    shown = "";
  };
  canvas.onpointercancel = canvas.onlostpointercapture = e => {
    if (finger?.id === e.pointerId) cancelFinger();
  };
  addEventListener("blur", cancelFinger);
  motionPreference.onchange = () => X.pb_phone(H, canvas.clientHeight, motionPreference.matches ? 0 : 1);
}
function fail(m) { $("load").hidden = false; $("load").textContent = m; }

async function main() {
  if (!gl) return fail("This game needs WebGL 2, which this browser has turned off.");
  if (MOBILE) canvas.addEventListener("webglcontextlost", () => {
    crew.forEach(w => w.terminate());
    ac?.suspend().catch(() => {});
    fail("The graphics session stopped. Close this tab before trying again.");
  }, { once: true });
  const m = await WebAssembly.instantiate(bytes, { env });
  X = m.instance.exports; X.__wasm_call_ctors?.();
  X.pb_sound(MODE, CURVE);
  if (!MOBILE) render();
  const pause = () => new Promise((r) => setTimeout(r));
  await pause();
  H = X.pb_open((Date.now() & 0x7fffffff) | 1, motionPreference.matches ? 1 : 0, MODE, MOBILE ? 1 : 0);
  for (let i = 0; i < (MODE ? 4 : 3); i++) { await pause(); X.pb_bake(H, i); }
  fit();
  // Resizing clears a canvas, so repaint before the browser shows it.
  new ResizeObserver(() => { banner(); if (fit()) X.pb_frame(H, 0, 1); }).observe(canvas);
  // Safari runs animation frames at half rate or less in an embedded page until the first click, but
  // still delivers mouse movement in full, so until then movement draws too. Speeds seen before the
  // click describe that limit, not this machine, and must not lower the quality.
  let last = performance.now(), seen = 0, flowing = false, idle = 0;
  let awake = window.top === window;
  for (const e of ["pointerup", "keydown"]) addEventListener(e, () => { awake = true; }, true);
  if (MOBILE) {
    render();
    touchControls();
  } else {
    canvas.addEventListener("pointermove", (e) => { point(0, e); if (!awake && !window.pbTest && seen && performance.now() - last > 11) step(performance.now()); });
    canvas.addEventListener("pointerdown", (e) => { if (e.button) return; canvas.setPointerCapture(e.pointerId); point(1, e); });
    canvas.addEventListener("pointerup", (e) => { if (!e.button) { if (e.pointerType !== "touch") point(0, e); point(2, e); } });
    canvas.addEventListener("pointercancel", e => point(3, e));
  }
  $("again").addEventListener("click", () => X.pb_deal(H));
  $("stage").addEventListener("click", () => X.pb_deal(H));
  // The device follows the pointer over the whole panel, buttons included.
  $("done").addEventListener("pointermove", e => point(0, e));
  $("skip").addEventListener("click", () => X.pb_unlock(H));
  $("sound").addEventListener("click", () => {
    muted = !muted;
    wake();
    if (!muted) rouse("click");
    out.gain.setTargetAtTime(muted ? 0 : 1, ac.currentTime, 0.02);
    if (!muted) sfx(1, 0.8, 0, 1);
    icon();
  });
  icon();
  $("test").addEventListener("click", plain);
  // The music plays on in a hidden tab. Phones may cut it off by themselves, so coming back starts it again.
  document.addEventListener("visibilitychange", () => { if (document.hidden) return; roused = false; if (ac && ac.state !== "running") ac.resume().then(icon, icon); });
  const step = (now) => {
    const dt = Math.max(0, (now - last) / 1000); last = Math.max(last, now);
    const t0 = performance.now(), drew = X.pb_frame(H, dt, 1);
    if (seen++ === 0) { $("load").hidden = true; setInterval(meter, 1000); }
    // Only gaps between two drawn frames say anything about speed; a still picture is not redrawn.
    if (drew && flowing && dt < 1) { gaps.push(dt); cpu += performance.now() - t0; if (skip > 0) skip--; else if (!MOBILE && seen > 30 && awake) times.push(dt); }
    // A rested graphics chip needs a moment to get back up to speed.
    if (drew && !flowing) skip = Math.max(skip, 6);
    if (!drew) { resting++; idle++; }
    else idle = 0;
    if (!MOBILE && awake) observeRefresh(dt, idle >= 24);
    flowing = !!drew;
    if (times.length >= 24 || (times.length >= 6 && times.at(-1) > 0.08)) {
      // Count dropped frames, but let a single unrelated stall pass.
      const mean = (times.reduce((a, b) => a + b) - Math.max(...times)) / (times.length - 1);
      if (!window.pbTest) pace(mean, times.length);
      times.length = 0;
    }
  };
  let nextFrame = 0;
  const tick = (now) => {
    if (MOBILE) {
      if (gl.isContextLost()) return;
      if (!document.hidden && now >= nextFrame - 1) {
        step(now);
        const interval = 1000 / goal;
        nextFrame = now - nextFrame > interval ? now + interval : nextFrame + interval;
      }
    } else if (awake || !seen || now - last > 6) step(now);
    if (!window.pbTest) requestAnimationFrame(tick);
  };
  $("fps").addEventListener("click", () => { const d = $("more"); d.hidden = !d.hidden; $("fps").setAttribute("aria-expanded", String(!d.hidden)); });
  if (window.pbTest) window.pb = { pace, get scale() { return scale; }, X, H, tick, env, pcm, sounds, levels, get ac() { return ac; }, get out() { return out; }, get fx() { return fx; }, get music() { return music; }, reels, fallback, get roused() { return roused; } };
  requestAnimationFrame(tick);
}
main().catch((e) => { console.error(e); fail("The game could not start on this graphics driver."); });
