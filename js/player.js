/* Bottom dock music player. It plays the riser, then starts the beat on the exact
   sample where the riser ends. It uses the Web Audio clock, the same idea as
   scheduling a sound at a precise time in FMOD. Nothing plays until PLAY is pressed.
   While it plays, it also tells the header heartbeat how intense the music is. */
(function () {
  "use strict";

  var root = document.getElementById("player");
  if (!root) return;

  var AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) { root.hidden = true; return; }

  var $ = function (id) { return document.getElementById(id); };
  var btnPlay = $("pl-play"), btnRestart = $("pl-restart"), btnMin = $("pl-min");
  var elState = $("pl-state"), elCur = $("pl-cur"), elTot = $("pl-tot");
  var elFill = $("pl-fill"), elMark = $("pl-mark"), screenEl = $("pl-screen");
  var knob = $("pl-knob"), kTrack = $("k-track"), kVal = $("k-val"), kPtr = $("k-ptr");
  var cvScope = $("pl-scope"), gScope = cvScope.getContext("2d");
  var cvEq = $("pl-eqc"), gEq = cvEq.getContext("2d");

  var URL_RISER = root.getAttribute("data-riser");
  var URL_BEAT = root.getAttribute("data-beat");

  var ctx = null, gain = null, analyser = null;
  var bufRiser = null, bufBeat = null, srcRiser = null, srcBeat = null;
  var t0 = 0;            // audio clock time when the riser starts
  var riserLen = 0;      // seconds
  var total = 0;         // seconds
  var state = "idle";    // idle, loading, playing, paused, ended, error
  var raf = 0, dropShown = false, dropTimer = 0;
  var raw = null;        // prefetched file data

  // The header heartbeat reads this (see main.js):
  //   bpm   the tempo of the music while it plays, 0 when nothing is playing
  //   grid  the music time of one kick, so the heartbeat can line up with the kicks
  //   time  a function that returns the current music time in seconds, or -1
  var MUSIC_BPM = parseFloat(root.getAttribute("data-bpm")) || 0;
  var KICK_AT = parseFloat(root.getAttribute("data-grid")) || 0;   // first kick inside the beat file
  var vitals = window.siteVitals = window.siteVitals || {};
  vitals.bpm = 0; vitals.grid = 0;
  vitals.time = function () {
    if (state !== "playing" || !ctx) return -1;
    var lat = ctx.outputLatency || ctx.baseLatency || 0;      // sound reaches the speakers a little late
    return Math.max(0, elapsed() - lat);
  };

  /* ---------- helpers ---------- */
  function fmt(s) {
    s = Math.max(0, Math.floor(s));
    return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60);
  }
  function setState(s, label) {
    state = s;
    elState.textContent = label;
    btnPlay.setAttribute("aria-label", s === "playing" ? "Pause" : "Play");
    root.setAttribute("data-state", s);
    vitals.bpm = s === "playing" ? MUSIC_BPM : 0;
  }
  // The knob never goes below VMIN, so the player can not be muted by accident.
  var VMIN = 20, VMAX = 100, volume = 70;
  function volToGain(v) { return Math.pow(v / 100, 1.6); }
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  /* ---------- loading ---------- */
  function prefetch() {
    if (!raw) {
      raw = Promise.all([URL_RISER, URL_BEAT].map(function (u) {
        return fetch(u).then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.arrayBuffer();
        });
      }));
    }
    return raw;
  }
  function decode(ac, ab) {
    return new Promise(function (resolve, reject) {
      var p = ac.decodeAudioData(ab, resolve, reject);
      if (p && p.catch) p.catch(reject);
    });
  }
  function buildGraph() {
    ctx = new AC();
    // sources -> analyser -> volume -> speakers. The analyser sits BEFORE the volume,
    // so the visuals and the heartbeat do not change when the knob is turned.
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.8;
    analyser.minDecibels = -90;
    analyser.maxDecibels = -12;
    gain = ctx.createGain();
    gain.gain.value = volToGain(volume);
    analyser.connect(gain);
    gain.connect(ctx.destination);
  }

  /* ---------- playback ---------- */
  function schedule() {
    stopSources();
    var start = ctx.currentTime + 0.12;
    riserLen = bufRiser.duration;
    total = riserLen + bufBeat.duration;
    t0 = start;
    vitals.grid = riserLen + KICK_AT;     // the beat file starts when the riser ends
    dropShown = false;

    srcRiser = ctx.createBufferSource();
    srcRiser.buffer = bufRiser;
    srcRiser.connect(analyser);
    srcRiser.start(start);

    // The beat starts at the exact end of the riser, on the audio clock.
    srcBeat = ctx.createBufferSource();
    srcBeat.buffer = bufBeat;
    srcBeat.connect(analyser);
    srcBeat.start(start + riserLen);
    srcBeat.onended = function () {
      // When the beat runs out, go back to the start and play it again (riser, drop, beat).
      if (state === "playing") {
        schedule();
        setState("playing", "RISER");
        elFill.style.width = "0%";
      }
    };

    elTot.textContent = fmt(total);
    elMark.style.left = (riserLen / total * 100) + "%";
  }
  function stopSources() {
    [srcRiser, srcBeat].forEach(function (s) {
      if (!s) return;
      s.onended = null;
      try { s.stop(); } catch (e) { /* already stopped */ }
      try { s.disconnect(); } catch (e) { /* already gone */ }
    });
    srcRiser = srcBeat = null;
  }
  function finish() {
    setState("ended", "ENDED");
    elCur.textContent = fmt(total);
    elFill.style.width = "100%";
    cancelAnimationFrame(raf);
    drawIdle();
  }

  function begin() {
    // Called from a click, so the browser lets the audio start.
    if (!ctx) buildGraph();
    if (ctx.state === "suspended") ctx.resume();
    if (bufRiser && bufBeat) { schedule(); setState("playing", "RISER"); loop(); return; }

    setState("loading", "LOADING");
    prefetch().then(function (files) {
      return Promise.all([decode(ctx, files[0]), decode(ctx, files[1])]);
    }).then(function (bufs) {
      bufRiser = bufs[0]; bufBeat = bufs[1];
      if (ctx.state === "suspended") ctx.resume();
      schedule();
      setState("playing", "RISER");
      loop();
    }).catch(function () {
      raw = null;
      setState("error", "AUDIO ERROR");
    });
  }

  function togglePlay() {
    if (state === "loading") return;
    if (state === "idle" || state === "ended" || state === "error") { begin(); return; }
    if (state === "playing") {
      ctx.suspend();
      setState("paused", "PAUSED");
      cancelAnimationFrame(raf);
      settle();
    } else if (state === "paused") {
      ctx.resume();
      setState("playing", elapsed() < riserLen ? "RISER" : "BEAT");
      loop();
    }
  }
  function restart() {
    if (state === "loading") return;
    if (!ctx || !bufRiser) { begin(); return; }
    ctx.resume();
    schedule();
    setState("playing", "RISER");
    elFill.style.width = "0%";
    loop();
  }
  function elapsed() { return ctx ? Math.max(0, ctx.currentTime - t0) : 0; }

  /* ---------- display ---------- */
  function fitCanvas(cv) {
    var dpr = window.devicePixelRatio || 1;
    var w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (w && h && (cv.width !== w || cv.height !== h)) { cv.width = w; cv.height = h; return true; }
    return false;
  }
  function sizeCanvas() { fitCanvas(cvScope); fitCanvas(cvEq); }

  function grid(g, W, H) {
    g.fillStyle = css("--ink");
    g.fillRect(0, 0, W, H);
    g.strokeStyle = "rgba(79, 216, 240, 0.10)";
    g.lineWidth = 1;
    g.beginPath();
    for (var i = 1; i < 4; i++) { var y = Math.round(H * i / 4) + .5; g.moveTo(0, y); g.lineTo(W, y); }
    for (var j = 1; j < 10; j++) { var x = Math.round(W * j / 10) + .5; g.moveTo(x, 0); g.lineTo(x, H); }
    g.stroke();
  }

  // Oscilloscope. Calmer on purpose: a smaller swing, fewer points, and each frame
  // only moves part of the way to the new shape, so the line glides instead of jittering.
  var SC_N = 256, scopeSm = new Float32Array(SC_N);
  function drawScope(wave, hot) {
    var W = cvScope.width, H = cvScope.height, dpr = window.devicePixelRatio || 1;
    grid(gScope, W, H);
    var p, v;
    if (wave) {
      var step = Math.floor(wave.length / SC_N);
      for (p = 0; p < SC_N; p++) {
        v = wave[p * step] / 128 - 1;
        scopeSm[p] += (v - scopeSm[p]) * 0.22;
      }
    } else {
      scopeSm.fill(0);
    }
    gScope.strokeStyle = hot ? css("--amber") : css("--mint");
    gScope.lineWidth = 2 * dpr;
    gScope.lineJoin = "round";
    gScope.beginPath();
    for (p = 0; p < SC_N; p++) {
      var a0 = scopeSm[Math.max(0, p - 1)], a1 = scopeSm[p], a2 = scopeSm[Math.min(SC_N - 1, p + 1)];
      v = (a0 + 2 * a1 + a2) / 4;                       // light blur along the line
      var px = p / (SC_N - 1) * W, py = H / 2 + v * H * 0.30;
      if (p === 0) gScope.moveTo(px, py); else gScope.lineTo(px, py);
    }
    gScope.stroke();
  }

  // Equalizer: LED style columns, color coded like a hardware meter:
  // green at the bottom, then yellow, then orange, and red at the top.
  // The unlit segments stay faintly visible, so the panel never looks empty.
  var BARS = 36, SEGS = 16, peaks = new Array(BARS).fill(0);
  var GREEN = "58, 214, 120", YELLOW = "240, 200, 60", ORANGE = "255, 140, 50", RED = "255, 70, 70";
  function zone(s) { return s >= 14 ? RED : s >= 12 ? ORANGE : s >= 9 ? YELLOW : GREEN; }
  function drawEq(freq) {
    var W = cvEq.width, H = cvEq.height, dpr = window.devicePixelRatio || 1;
    if (!W || cvEq.offsetParent === null) return;
    grid(gEq, W, H);
    var small = H < 70 * dpr;                        // the slim mode has a short panel and no label
    var gap = (small ? 1 : 2) * dpr, bw = (W - gap * (BARS - 1)) / BARS;
    var sgap = (small ? 1 : 2) * dpr, top = (small ? 3 : 18) * dpr, bottom = (small ? 3 : 5) * dpr;
    var sh = (H - top - bottom - sgap * (SEGS - 1)) / SEGS;
    var hz = ctx ? ctx.sampleRate / analyser.fftSize : 21.5, lo = 40, hi = 14000;
    for (var b = 0; b < BARS; b++) {
      var level = 0;
      if (freq) {
        var f0 = lo * Math.pow(hi / lo, b / BARS), f1 = lo * Math.pow(hi / lo, (b + 1) / BARS);
        var i0 = Math.max(1, Math.floor(f0 / hz)), i1 = Math.max(i0 + 1, Math.ceil(f1 / hz));
        var m = 0;
        for (var k = i0; k < i1 && k < freq.length; k++) if (freq[k] > m) m = freq[k];
        level = Math.pow(m / 255, 1.35);             // a gentle curve: sustained sound sits in green and yellow, hard hits reach orange and red
      }
      var lit = Math.round(level * SEGS);
      peaks[b] = Math.max(peaks[b] - 0.2, lit);      // the cap falls slowly
      var x = b * (bw + gap);
      for (var s = 0; s < SEGS; s++) {
        var y = top + (SEGS - 1 - s) * (sh + sgap);
        var rgb = zone(s);
        if (s < lit) gEq.fillStyle = "rgba(" + rgb + ", 0.95)";
        else if (Math.round(peaks[b]) - 1 === s && peaks[b] > 0.5) gEq.fillStyle = "rgba(" + rgb + ", 1)";
        else gEq.fillStyle = "rgba(" + rgb + ", 0.16)";
        gEq.fillRect(x, y, bw, sh);
      }
    }
  }
  // When the music pauses the analyser freezes, so the bars would stay where they were.
  // This lets the last frame fade out on its own: bars sink slowly, the scope line flattens.
  var fq = null, wv = null, settleRaf = 0;
  function settle() {
    cancelAnimationFrame(settleRaf);
    if (!fq) { drawIdle(); return; }
    (function fade() {
      if (state === "playing" || state === "loading") return;
      var i, loud = 0;
      for (i = 0; i < fq.length; i++) { fq[i] = Math.floor(fq[i] * 0.97); if (fq[i] > loud) loud = fq[i]; }
      for (i = 0; i < wv.length; i++) wv[i] = 128 + Math.round((wv[i] - 128) * 0.9);
      fitCanvas(cvScope); fitCanvas(cvEq);
      drawScope(wv, false);
      drawEq(fq);
      if (loud > 1 || peaks.some(function (v) { return v > 0.3; })) settleRaf = requestAnimationFrame(fade);
      else drawIdle();                    // all the way down: stay there until the music plays again
    })();
  }
  function drawIdle() {
    cancelAnimationFrame(settleRaf);
    sizeCanvas();
    peaks.fill(0);
    drawScope(null, false);
    drawEq(null);
  }

  // Hands the same 36 bar levels the equalizer uses, plus the loudness of the scope line,
  // to the rest of the page (the edge glow reads these from window.siteVitals).
  function shareLevels(freq, wave) {
    var bands = vitals.bands || (vitals.bands = new Array(BARS).fill(0));
    var hz = ctx.sampleRate / analyser.fftSize, lo = 40, hi = 14000;
    for (var b = 0; b < BARS; b++) {
      var f0 = lo * Math.pow(hi / lo, b / BARS), f1 = lo * Math.pow(hi / lo, (b + 1) / BARS);
      var i0 = Math.max(1, Math.floor(f0 / hz)), i1 = Math.max(i0 + 1, Math.ceil(f1 / hz)), m = 0;
      for (var k = i0; k < i1 && k < freq.length; k++) if (freq[k] > m) m = freq[k];
      bands[b] = Math.pow(m / 255, 1.35);
    }
    var sum = 0;
    for (var i = 0; i < wave.length; i += 4) { var d = (wave[i] - 128) / 128; sum += d * d; }
    vitals.rms = Math.sqrt(sum / (wave.length / 4));
  }

  function loop() {
    cancelAnimationFrame(raf);
    cancelAnimationFrame(settleRaf);
    sizeCanvas();
    var freq = fq = new Uint8Array(analyser.frequencyBinCount);
    var wave = wv = new Uint8Array(analyser.fftSize);
    (function tick() {
      if (state !== "playing") return;
      fitCanvas(cvScope); fitCanvas(cvEq);
      var t = elapsed();
      analyser.getByteFrequencyData(freq);
      analyser.getByteTimeDomainData(wave);
      shareLevels(freq, wave);                    // lets the glow on the page edges follow the same music

      var hot = t >= riserLen && t < riserLen + 0.7;
      if (t >= riserLen && !dropShown) {
        dropShown = true;
        elState.textContent = "DROP";
        root.classList.add("drop");
        clearTimeout(dropTimer);
        dropTimer = setTimeout(function () {
          root.classList.remove("drop");
          if (state === "playing") elState.textContent = "BEAT";
        }, 700);
      }

      drawScope(wave, hot);
      drawEq(freq);
      elCur.textContent = fmt(t);
      elFill.style.width = Math.min(100, t / total * 100) + "%";
      raf = requestAnimationFrame(tick);
    })();
  }

  /* ---------- events ---------- */
  btnPlay.addEventListener("click", togglePlay);
  btnRestart.addEventListener("click", restart);
  screenEl.addEventListener("click", togglePlay);

  /* ---------- volume knob ---------- */
  function polar(r, deg) { var a = (deg - 90) * Math.PI / 180; return [24 + r * Math.cos(a), 24 + r * Math.sin(a)]; }
  function arc(r, a0, a1) {
    var p0 = polar(r, a0), p1 = polar(r, a1);
    return "M" + p0[0].toFixed(2) + " " + p0[1].toFixed(2) + " A" + r + " " + r + " 0 " + ((a1 - a0) > 180 ? 1 : 0) + " 1 " + p1[0].toFixed(2) + " " + p1[1].toFixed(2);
  }
  function drawKnob() {
    var angle = -135 + 270 * (volume - VMIN) / (VMAX - VMIN);
    kTrack.setAttribute("d", arc(19, -135, 135));
    kVal.setAttribute("d", arc(19, -135, Math.max(-134.9, angle)));
    kPtr.style.transform = "rotate(" + angle + "deg)";
    knob.setAttribute("aria-valuenow", volume);
    knob.setAttribute("aria-valuetext", volume + " percent");
  }
  function setVolume(v) {
    volume = Math.max(VMIN, Math.min(VMAX, Math.round(v)));
    drawKnob();
    if (gain) gain.gain.setTargetAtTime(volToGain(volume), ctx.currentTime, 0.02);
  }
  var drag = null;
  knob.addEventListener("pointerdown", function (e) {
    drag = { y: e.clientY, v: volume };
    knob.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  knob.addEventListener("pointermove", function (e) {
    if (drag) setVolume(drag.v + (drag.y - e.clientY) * 0.6);
  });
  ["pointerup", "pointercancel"].forEach(function (ev) {
    knob.addEventListener(ev, function () { drag = null; });
  });
  knob.addEventListener("dblclick", function () { setVolume(70); });
  knob.addEventListener("keydown", function (e) {
    var d = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5, PageUp: 10, PageDown: -10 }[e.key];
    if (d) { setVolume(volume + d); e.preventDefault(); }
    else if (e.key === "Home") { setVolume(VMIN); e.preventDefault(); }
    else if (e.key === "End") { setVolume(VMAX); e.preventDefault(); }
  });
  drawKnob();

  // start downloading the files as soon as the visitor shows interest
  ["pointerenter", "focusin", "touchstart"].forEach(function (ev) {
    root.addEventListener(ev, function once() {
      root.removeEventListener(ev, once);
      prefetch().catch(function () { raw = null; });
    }, { passive: true });
  });

  /* ---------- hide / open, and keeping the page clear of the dock ---------- */
  function dockHeight() {
    document.documentElement.style.setProperty("--dock-h", root.offsetHeight + "px");
  }
  function setMin(min) {
    root.classList.toggle("min", min);
    btnMin.setAttribute("aria-expanded", min ? "false" : "true");
    btnMin.textContent = min ? "OPEN" : "HIDE";
    btnMin.setAttribute("aria-label", min ? "Open player" : "Minimize player");
    try { sessionStorage.setItem("playerMin", min ? "1" : "0"); } catch (e) { /* storage blocked */ }
    sizeCanvas();                         // the screens change size between the two modes
    if (state !== "playing") drawIdle();
    dockHeight();
  }
  btnMin.addEventListener("click", function () { setMin(!root.classList.contains("min")); });

  var saved = null;
  try { saved = sessionStorage.getItem("playerMin"); } catch (e) { /* storage blocked */ }
  setMin(saved === null ? window.innerWidth <= 430 : saved === "1");

  window.addEventListener("resize", function () { dockHeight(); if (state !== "playing") drawIdle(); });
  if (window.ResizeObserver) new ResizeObserver(dockHeight).observe(root);
  setState("idle", "READY");
  elTot.textContent = "2:18";
  drawIdle();
  dockHeight();
})();
