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
  host_dial: (i, at, on) => { dial = i < 0 ? "" : reading(i, at, on); hand = i === 11 ? ` (click for ${at > 0.5 ? "A" : "B"})` : i > 8 ? "" : i > 4 ? " (click to switch)" : " (drag to turn)"; },
  host_rack: (p, n) => { set = [...mem.f32(p, n)]; rack(set[9]); },
  host_spin: (on, seconds) => spin(on, seconds),
  host_quiet: (why) => { quiet = why; },
  host_pcm: (id, p, n) => take(id, mem.f32(p, n).slice()),
};

// ---- sound -----------------------------------------------------------------
const RATE = 48000, SFX = 24;
const pcm = [], sounds = [], levels = [0, 0, 0, 0, 0, 0], layers = [];
let ac = null, out = null, music = null, ear = null, muted = false, loopAt = 0, lastT = -1, lastAt = 0;
// After the effects come six music layers, the room the DECAY knob opens, and DRIVE's curve.
const ROOM = SFX + 6, CURVE = SFX + 7, TOTAL = SFX + 8;
let set = null, fx = null, turning = true, lag = 0;
const reels = [], STILL = 0.02;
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
  if (!s || sounds[id] || id === CURVE) return;
  // Playback converts sample rates by itself, but the room must already be at the output's own rate.
  const rate = id === ROOM ? ac.sampleRate : RATE, k = RATE / rate, n = Math.floor(s.length / 2 / k) - (k === 1 ? 0 : 2);
  const b = ac.createBuffer(2, n, rate), l = b.getChannelData(0), r = b.getChannelData(1);
  for (let i = 0; i < n; i++) {
    const at = Math.floor(i * k), f = i * k - at, j = 2 * at;
    l[i] = s[j] + (f && f * (s[j + 2] - s[j])); r[i] = s[j + 1] + (f && f * (s[j + 3] - s[j + 1]));
  }
  sounds[id] = b;
  if (id === ROOM) fx.room.buffer = b; else if (id >= SFX) layer(id - SFX);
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
    for (let i = 0; i < TOTAL; i++) load(i);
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
  // Dotted eighths at 92 beats a minute, crossing from side to side and dulling as they repeat.
  const time = 60 / 92 * 0.75, a = ac.createDelay(1), b = ac.createDelay(1), dull = ac.createBiquadFilter(), thin = ac.createBiquadFilter();
  const left = ac.createStereoPanner(), right = ac.createStereoPanner(), wet = gain();
  a.delayTime.value = b.delayTime.value = time; left.pan.value = -0.55; right.pan.value = 0.55; wet.gain.value = 0.62;
  dull.type = "lowpass"; dull.frequency.value = 3400; dull.Q.value = 0.5; thin.type = "highpass"; thin.frequency.value = 180; thin.Q.value = 0.5;
  f.high.connect(f.echo).connect(thin).connect(dull).connect(a);
  a.connect(left).connect(wet); a.connect(f.back).connect(b); b.connect(right).connect(wet);
  f.back2 = gain(); b.connect(f.back2).connect(dull);
  wet.connect(f.level); wet.connect(f.send); f.high.connect(f.send);
  f.send.connect(f.room).connect(f.level);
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
  const ready = `${pcm.filter(Boolean).length} of ${TOTAL} sounds ready${spare ? " (made on page)" : ""}`;
  if (!ac) return `${ready}\naudio starts on your first click`;
  const x = new Float32Array(ear.fftSize);
  ear.getFloatTimeDomainData(x);
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  loudest = Math.max(loudest, peak);
  return `${ready}\naudio ${ac.state}, clock ${ac.currentTime.toFixed(1)} s, ${ac.sampleRate / 1000} kHz\noutput level ${peak.toFixed(2)}, loudest ${loudest.toFixed(2)}`;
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
// Layers all start at the same loop origin and run silently, so any order of patching is in time.
function layer(i, atOnce) {
  const src = ac.createBufferSource(), g = ac.createGain(), len = sounds[SFX + i].duration;
  src.buffer = sounds[SFX + i]; src.loop = true; g.gain.value = 0;
  src.connect(g).connect(music);
  const t = Math.max(loopAt, ac.currentTime + 0.02);
  // Coming up to speed covers half the distance, so the loop's origin was set back to match.
  const up = loopAt + lag - t;
  if (!turning) src.playbackRate.value = STILL;
  else if (up > 0) { src.playbackRate.setValueAtTime(STILL, t); src.playbackRate.linearRampToValueAtTime(1, t + 2 * up); }
  src.start(t, Math.max(0, t - loopAt - lag) % len);
  layers[i] = g; reels[i] = src;
  if (atOnce) g.gain.value = levels[i]; else mix(i);
}
// The power switch. Off, every layer slows together to a stop, sinking in pitch; on, they start
// again from the top of the loop and spin up.
function spin(on, seconds) {
  turning = !!on;
  if (!ac) return;
  const t = ac.currentTime + 0.02;
  if (!on) {
    for (const r of reels) {
      const now = r.playbackRate.value;
      r.playbackRate.cancelScheduledValues(t);
      r.playbackRate.setValueAtTime(now, t);
      r.playbackRate.linearRampToValueAtTime(STILL, t + seconds);
      r.stop(t + seconds + 0.5);
    }
    return;
  }
  layers.forEach((g, i) => { g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, 0.015); reels[i].stop(t + 0.12); });
  loopAt = t; lag = seconds / 2;
  for (let i = 0; i < 6; i++) if (sounds[SFX + i]) layer(i, true);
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
function status(seated, won, clock, round, focus, cursor) {
  canvas.style.cursor = ["default", "grab", "grabbing"][cursor];
  const secs = Math.floor(clock), key = [seated, won, won ? secs : 0, focus, round, cursor, dial, quiet].join();
  if (key === shown) return;
  shown = key;
  $("count").textContent = `${seated} of 6 connected`;
  $("hint").textContent = dial ? dial + (cursor === 1 ? hand : "") : quiet && (seated || won) && focus < 0 ? (quiet === 1 ? "The mixer is muted" : "The mixer is switched off") : won ? "" : focus >= 0 ? (cursor === 2 ? `${NAMES[focus]}: click the ${NAMES[focus].toLowerCase()} hole` : `${NAMES[focus]} cable`)
    : seated === 0 ? (round ? "The holes have moved. Match the colours again." : "Pick up a cable and match its colour on the box") : "";
  $("done").hidden = !won;
  if (won) $("time").textContent = `All six patched in ${secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`}`;
}
// The canvas matches the screen's pixels, up to two per point; the scene is rendered at `scale` times
// that and rebuilt at full size over successive frames. The scale steps down when 60 fps slips and
// climbs back while it holds, waiting longer before each retry that failed. A phone has no fan: run
// at its limit it heats up, slows down and stays slow, so there the scale stops well short of it.
const GOAL = 60, HAND = matchMedia("(pointer: coarse)").matches, MOST = HAND ? 0.75 : 1, LEAST = HAND ? 0.4 : 0.5;
let scale = 0, wait = 3, climbed = false, steady = 0, sized = "", inner = "", fine = 2, skip = 0;
function fit() {
  const d = Math.min(devicePixelRatio || 1, fine);
  const w = Math.max(2, Math.round(canvas.clientWidth * d)), h = Math.max(2, Math.round(canvas.clientHeight * d));
  scale ||= Math.max(LEAST, Math.min(MOST, d < 1.75 ? 1 : 0.7, Math.sqrt(3e6 / (w * h))));
  const key = [w, h, scale].join();
  if (key === sized) return false;
  sized = key;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const a = Math.round(w * scale), b = Math.round(h * scale);
  inner = `${a} × ${b} (${Math.round((scale * d * 100) / (devicePixelRatio || 1))}% of native)`;
  X.pb_resize(H, a, b, w, h);
  // Making new buffers holds up the next few frames, which says nothing about drawing speed.
  skip = 6;
  return true;
}
function pace(mid) {
  if (mid > 1.2 / GOAL) {
    if (climbed) wait = Math.min(wait * 3, 150);
    climbed = false; steady = 0;
    if (scale > LEAST) { scale = Math.max(LEAST, scale * Math.min(0.88, Math.sqrt(1 / GOAL / mid))); fit(); }
    // Already at the bottom and far too slow: give up some sharpness too.
    else if (HAND && mid > 0.04 && fine > 1.25) { fine -= 0.25; fit(); }
  } else if (++steady >= wait && scale < MOST) { steady = 0; climbed = true; scale = Math.min(MOST, scale + 0.15); fit(); }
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
  X.pb_sound(CURVE);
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
    if (!muted) rouse("click");
    out.gain.setTargetAtTime(muted ? 0 : 1, ac.currentTime, 0.02);
    if (!muted) sfx(1, 0.8, 0, 1);
    icon();
  });
  icon();
  $("test").addEventListener("click", plain);
  document.addEventListener("visibilitychange", () => { roused = false; if (ac) document.hidden ? ac.suspend() : ac.resume(); });
  const step = (now) => {
    const dt = Math.max(0, (now - last) / 1000); last = Math.max(last, now);
    const t0 = performance.now(), drew = X.pb_frame(H, dt, 1);
    if (seen++ === 0) { $("load").hidden = true; setInterval(meter, 1000); }
    // Only gaps between two drawn frames say anything about speed; a still picture is not redrawn.
    if (drew && flowing && dt < 1) { gaps.push(dt); cpu += performance.now() - t0; if (skip > 0) skip--; else if (seen > 30 && awake) times.push(dt); }
    // A rested graphics chip needs a moment to get back up to speed.
    if (drew && !flowing) skip = Math.max(skip, 6);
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
  if (window.pbTest) window.pb = { pace, get scale() { return scale; }, X, H, tick, env, pcm, sounds, levels, get ac() { return ac; }, get out() { return out; }, get fx() { return fx; }, get music() { return music; }, reels, fallback, get roused() { return roused; } };
  requestAnimationFrame(tick);
}
main().catch((e) => { console.error(e); fail("The game could not start on this graphics driver."); });
