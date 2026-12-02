/* Bottom dock with two DJ decks and a mixer.
   Deck A plays the riser, then the beat starts on the exact sample where the riser ends.
   Deck B plays Don't Worry. Each deck has its own CUE button, jog wheel, three band EQ and fader,
   and a crossfader sits between them. Everything runs on one Web Audio clock.
   Nothing plays until a CUE button is pressed. While music plays, the header heartbeat follows it. */
(function () {
  "use strict";

  var root = document.getElementById("player");
  if (!root) return;

  var AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) { root.hidden = true; return; }

  function qa(sel, scope) { return Array.prototype.slice.call((scope || root).querySelectorAll(sel)); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function fmt(s) {
    s = Math.max(0, Math.floor(s));
    return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60);
  }
  function attr(name) { return root.getAttribute(name); }

  var cvScope = document.getElementById("pl-scope"), gScope = cvScope.getContext("2d");
  var cvWave = document.getElementById("dk-wave"), gWave = cvWave.getContext("2d");
  var btnToggle = document.getElementById("pl-min");
  var navDj = document.getElementById("nav-dj");          // the orange DJ player entry in the top nav

  var ctx = null, bus = null, masterAn = null, masterGain = null, limiter = null;
  var VMIN = 20, VMAX = 100, volume = 80;        // master volume knob, it never goes below VMIN
  var xfade = 50;                                // crossfader, 0 is all deck A, 100 is all deck B
  var raf = 0, idleFrames = 0, dropTimer = 0;

  function volToGain(v) { return Math.pow(v / 100, 1.6); }
  function xfGain(key) {                         // equal power crossfade
    var a = xfade / 100 * Math.PI / 2;
    return key === "a" ? Math.cos(a) : Math.sin(a);
  }
  function eqDb(v) {                             // knob 0..100. The middle is flat, the bottom nearly kills the band.
    return v >= 50 ? (v - 50) / 50 * 6 : -(50 - v) / 50 * 40;
  }

  /* The header heartbeat reads window.siteVitals (see main.js):
       bpm   tempo of the deck that is on air, 0 when nothing is heard
       grid  the music time of one kick on that deck
       time  a function that returns the music time of that deck in seconds, or -1 */
  var vitals = window.siteVitals = window.siteVitals || {};
  var decks = [];
  function mainDeck() {
    var best = null;
    decks.forEach(function (d) {
      if (d.state === "playing" && d.chGain > 0.05 && (!best || d.chGain > best.chGain)) best = d;
    });
    return best;
  }
  Object.defineProperty(vitals, "bpm", { configurable: true, enumerable: true, get: function () { var m = mainDeck(); return m ? m.bpm * m.rate : 0; } });
  Object.defineProperty(vitals, "grid", { configurable: true, enumerable: true, get: function () { var m = mainDeck(); return m ? (m.dropAt + m.kickAt) / m.rate : 0; } });
  vitals.time = function () {
    var m = mainDeck();
    if (!m || !ctx) return -1;
    var lat = ctx.outputLatency || ctx.baseLatency || 0;      // sound reaches the speakers a little late
    return Math.max(0, m.elapsed() / m.rate - lat);
  };

  /* ---------- audio graph ---------- */
  // deck input -> low shelf -> mid -> high shelf -> analyser -> channel gain -> bus
  // bus -> analyser (scope) -> master volume -> limiter -> speakers
  // The analysers sit before the volume, so the visuals do not change when the knob is turned.
  function ensureCtx() {
    if (ctx) return;
    ctx = new AC();
    bus = ctx.createGain();
    masterAn = ctx.createAnalyser();
    masterAn.fftSize = 2048; masterAn.smoothingTimeConstant = 0.8; masterAn.minDecibels = -90; masterAn.maxDecibels = -12;
    masterGain = ctx.createGain();
    masterGain.gain.value = volToGain(volume);
    limiter = ctx.createDynamicsCompressor();       // keeps two loud songs from clipping together
    limiter.threshold.value = -2; limiter.knee.value = 2; limiter.ratio.value = 20;
    limiter.attack.value = 0.002; limiter.release.value = 0.08;
    bus.connect(masterAn); masterAn.connect(masterGain); masterGain.connect(limiter); limiter.connect(ctx.destination);
    decks.forEach(function (d) { d.build(); });
    applyGains();
  }
  function applyGains() {
    decks.forEach(function (d) {
      d.chGain = Math.pow(d.fader / 100, 1.6) * xfGain(d.key);
      if (d.ch) d.ch.gain.setTargetAtTime(d.chGain, ctx.currentTime, 0.015);
    });
    refreshAir();
  }
  function refreshAir() {
    decks.forEach(function (d) {
      var on = d.state === "playing" && d.chGain > 0.06;
      d.air = on;
      d.lamps.forEach(function (l) { l.classList.toggle("on", on); });
      if (d.panel) d.panel.classList.toggle("onair", on);
      d.airTxt.forEach(function (t) { t.textContent = on ? "ON AIR" : "OFF AIR"; });
    });
  }
  function decode(ac, ab) {
    return new Promise(function (resolve, reject) {
      var p = ac.decodeAudioData(ab, resolve, reject);
      if (p && p.catch) p.catch(reject);
    });
  }
  function concat(bufs) {
    if (bufs.length === 1) return bufs[0];
    var n = 0, off = 0;
    bufs.forEach(function (b) { n += b.length; });
    var out = ctx.createBuffer(bufs[0].numberOfChannels, n, bufs[0].sampleRate);
    bufs.forEach(function (b) {
      for (var c = 0; c < out.numberOfChannels; c++) out.getChannelData(c).set(b.getChannelData(Math.min(c, b.numberOfChannels - 1)), off);
      off += b.length;
    });
    return out;
  }

  /* ---------- one deck ---------- */
  var LEAD = 0.06;                            // a short head start when a song begins, in seconds
  var JOG_DEG_PER_SEC = 200;                  // 33 1/3 turns a minute, like a record

  function Deck(key, color, dimColor) {
    var d = this;
    d.key = key; d.name = key.toUpperCase();
    d.color = color; d.dimColor = dimColor;
    d.files = attr("data-" + key + "-files").split(",");
    d.bpm = parseFloat(attr("data-" + key + "-bpm")) || 0;
    d.kickAt = parseFloat(attr("data-" + key + "-grid")) || 0;   // first kick inside the file that holds the beat
    d.total = parseFloat(attr("data-" + key + "-total")) || 0;
    d.dropAt = parseFloat(attr("data-" + key + "-drop")) || 0;   // where the riser ends, 0 when there is no riser
    d.wrappers = qa('[data-deck="' + key + '"]');
    d.panel = qa('.dk-deck[data-deck="' + key + '"]')[0];
    function inside(sel) { var r = []; d.wrappers.forEach(function (w) { r = r.concat(qa(sel, w)); }); return r; }
    d.cueBtn = d.panel ? qa(".cue", d.panel)[0] : null; d.playBtns = inside(".pp"); d.stEls = inside(".st"); d.curEls = inside(".t-cur"); d.totEls = inside(".t-tot");
    d.lamps = inside(".lamp"); d.airTxt = inside(".air-txt");
    d.jog = d.panel ? qa(".jog", d.panel)[0] : null;
    d.plat = d.jog ? qa(".jog-plat", d.jog)[0] : null;
    d.eqCv = document.getElementById("eq-" + key);
    d.eqG = d.eqCv.getContext("2d");
    d.eqPeaks = new Array(36).fill(0);

    d.nominal = Math.round(d.bpm);                // the whole number shown on the deck, 125 or 126
    d.rate = d.bpm ? d.nominal / d.bpm : 1; d.tempo = 0;   // tempo: -2 to +2 BPM from that number
    d.tslider = d.panel ? qa(".tslider", d.panel)[0] : null;
   
    d.state = "idle"; d.label = "READY";
    d.buf = null; d.raw = null; d.src = null; d.sg = null; d.t0 = 0; d.pausePos = 0; d.shown = 0; d.cuePoint = 0;
    d.fader = 100; d.chGain = 1; d.eq = { lo: 50, mid: 50, hi: 50 };
    d.cueSet = false; d.cueEls = d.panel ? qa(".cue-at", d.panel) : [];   // cueSet: you have marked a cue point
    d.preview = false; d.cueHeld = false; d.loadP = null;       // preview: CUE is held and the song plays from the cue point
    d.dropShown = false; d.jogDrag = null; d.peaks = null; d.lane = null; d.laneKey = "";
    d.air = false;
    d.totEls.forEach(function (e) { e.textContent = fmt(d.total); });
    d.playBtns.forEach(function (c) { c.setAttribute("data-state", "idle"); });
  }

  Deck.prototype.build = function () {
    var d = this;
    d.input = ctx.createGain();
    d.lo = ctx.createBiquadFilter(); d.lo.type = "lowshelf"; d.lo.frequency.value = 250;
    d.mid = ctx.createBiquadFilter(); d.mid.type = "peaking"; d.mid.frequency.value = 1200; d.mid.Q.value = 0.9;
    d.hi = ctx.createBiquadFilter(); d.hi.type = "highshelf"; d.hi.frequency.value = 4500;
    d.an = ctx.createAnalyser();
    d.an.fftSize = 2048; d.an.smoothingTimeConstant = 0.75; d.an.minDecibels = -95; d.an.maxDecibels = -28;
    d.ch = ctx.createGain();
    d.input.connect(d.lo); d.lo.connect(d.mid); d.mid.connect(d.hi); d.hi.connect(d.an); d.an.connect(d.ch); d.ch.connect(bus);
    d.fq = new Uint8Array(d.an.frequencyBinCount);
    d.setEq("lo", d.eq.lo); d.setEq("mid", d.eq.mid); d.setEq("hi", d.eq.hi);
  };
  Deck.prototype.setEq = function (band, v) {
    var d = this;
    d.eq[band] = v;
    if (d[band]) d[band].gain.setTargetAtTime(eqDb(v), ctx.currentTime, 0.02);
  };

  /* state and labels. The PLAY buttons show play or pause, the CUE button lights when the song sits on its cue point. */
  Deck.prototype.atCue = function () { return this.state === "paused" && Math.abs(this.pausePos - this.cuePoint) < 0.03; };
  Deck.prototype.showCue = function () {                    // the cue time on the deck screen, and the marks on the waveforms
    var d = this, txt = d.cueSet ? "CUE " + fmt(d.cuePoint) : "";
    d.cueEls.forEach(function (e) { e.textContent = txt; });
    queueWave();
  };
  Deck.prototype.syncCue = function () {
    var d = this;
    if (!d.cueBtn) return;
    d.cueBtn.classList.toggle("lit", d.preview || d.atCue());
    d.cueBtn.classList.toggle("on", d.preview);
  };
  Deck.prototype.setState = function (s, label) {
    var d = this;
    d.state = s; d.label = label;
    d.stEls.forEach(function (e) { e.textContent = label; });
    d.playBtns.forEach(function (c) {
      c.setAttribute("data-state", s);
      c.setAttribute("aria-label", (s === "playing" ? "Pause deck " : "Play deck ") + d.name);
    });
    if (d.cueBtn) d.cueBtn.setAttribute("data-state", s);
    d.syncCue();
    refreshAir();
  };
  Deck.prototype.labelAt = function (t) {
    return this.dropAt ? (t < this.dropAt ? "RISER" : "BEAT") : "PLAYING";
  };

  /* loading */
  Deck.prototype.prefetch = function () {
    var d = this;
    if (!d.raw) {
      d.raw = Promise.all(d.files.map(function (u) {
        return fetch(u).then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.arrayBuffer();
        });
      }));
    }
    return d.raw;
  };

  /* playback. play(offset, lead) starts the song "offset" seconds in. lead is a short head start. */
  Deck.prototype.stopSrc = function () {
    var d = this, s = d.src, g = d.sg;
    d.src = null; d.sg = null;
    if (!s) return;
    s.onended = null;
    var n = ctx.currentTime;
    try {
      g.gain.cancelScheduledValues(n);
      g.gain.setValueAtTime(g.gain.value, n);
      g.gain.linearRampToValueAtTime(0, n + 0.012);     // a short fade out, so stopping does not click
      s.stop(n + 0.016);
    } catch (e) { /* already stopped */ }
    setTimeout(function () { try { s.disconnect(); g.disconnect(); } catch (e) { /* already gone */ } }, 80);
  };
  Deck.prototype.play = function (offset, lead) {
    var d = this;
    d.stopSrc();
    offset = clamp(offset || 0, 0, Math.max(0, d.total - 0.05));
    lead = lead === undefined ? LEAD : lead;
    var start = ctx.currentTime + lead;
    var s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = d.buf;
    s.playbackRate.value = d.rate;
    s.connect(g); g.connect(d.input);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(1, start + 0.01);   // and a short fade in
    s.start(start, offset);
    s.onended = function () {
      // the song ran out: stop, go back to the start and wait there. It does not play again by itself.
      if (d.src === s && d.state === "playing") {
        d.preview = false; d.cueHeld = false;
        d.stopSrc();
        d.pausePos = 0;
        d.setState("paused", "CUED");
        d.show(0);
      }
    };
    d.src = s; d.sg = g;
    d.t0 = start - offset / d.rate;
    d.dropShown = d.dropAt > 0 && offset >= d.dropAt;
  };
  Deck.prototype.elapsed = function () {
    var d = this;
    return d.state === "playing" && ctx ? clamp((ctx.currentTime - d.t0) * d.rate, 0, d.total) : d.pausePos;
  };
  Deck.prototype.start = function (offset, raw) {     // play from a spot and show the playing state
    var d = this;
    if (ctx.state === "suspended") ctx.resume();
    d.play(offset);
    d.setState("playing", d.labelAt(offset));
    loop();
  };
  // loads and decodes the song once. Call it from a press so the browser lets the audio start.
  Deck.prototype.load = function () {
    var d = this;
    ensureCtx();
    if (ctx.state === "suspended") ctx.resume();
    if (d.buf) return Promise.resolve();
    if (d.loadP) return d.loadP;
    d.setState("loading", "LOADING");
    d.loadP = d.prefetch().then(function (files) {
      return Promise.all(files.map(function (f) { return decode(ctx, f.slice(0)); }));
    }).then(function (bufs) {
      if (bufs.length > 1) d.dropAt = bufs[0].duration;
      d.buf = concat(bufs);
      d.total = d.buf.duration;
      d.totEls.forEach(function (e) { e.textContent = fmt(d.total); });
      d.loadP = null;
      d.setState("paused", "CUED");
      d.show(d.pausePos);
    }).catch(function (err) {
      d.loadP = null; d.raw = null;
      d.setState("error", "AUDIO ERROR");
      throw err;
    });
    return d.loadP;
  };
  Deck.prototype.begin = function () {
    var d = this;
    d.load().then(function () { d.start(d.pausePos); }).catch(function () { /* shown as AUDIO ERROR */ });
  };
  Deck.prototype.pause = function () {
    var d = this;
    if (d.state !== "playing") return;
    d.pausePos = d.elapsed();
    d.stopSrc();
    d.setState("paused", "PAUSED");
    d.show(d.pausePos);
  };
  // CUE: let go of the button too early and the song jumps back to where it was when you pressed.
  Deck.prototype.cueBack = function () {
    var d = this;
    if (!d.buf) return;
    d.stopSrc();
    d.pausePos = d.cuePoint;
    d.setState("paused", "CUED");
    d.show(d.cuePoint);
  };
  Deck.prototype.toggle = function () {
    var d = this;
    if (d.state === "loading") return;
    if (d.preview) { d.preview = false; d.setState("playing", d.labelAt(d.elapsed())); return; }   // PLAY while CUE is held: keep playing
    if (d.state === "idle" || d.state === "error") { d.begin(); return; }
    if (d.state === "playing") d.pause();
    else d.start(d.pausePos);
  };
  Deck.prototype.seekTo = function (pos, keepPlaying) {
    var d = this;
    if (!d.buf) return;
    pos = clamp(pos, 0, Math.max(0, d.total - 0.3));
    if (keepPlaying) {
      d.start(pos);
    } else {
      d.stopSrc();
      d.pausePos = pos;
      d.setState("paused", "PAUSED");
      d.show(pos);
    }
  };
  // updates every number and picture that shows the position of this deck
  Deck.prototype.show = function (t) {
    var d = this;
    d.shown = t;
    var txt = fmt(t);
    d.curEls.forEach(function (e) { if (e.textContent !== txt) e.textContent = txt; });
    d.renderJog(t);
    queueWave();
  };

  /* ---------- tempo: a slider with three spots, one BPM up, the original, one BPM down ---------- */
  Deck.prototype.curBpm = function () { return this.bpm * this.rate; };
  Deck.prototype.showTempo = function () {
    var d = this, sl = d.tslider, bpm = Math.round(d.curBpm());
    d.wrappers.forEach(function (w) {
      qa(".bpm-val", w).forEach(function (e) { e.textContent = bpm; });
    });
    if (sl) {
      var cap = clamp(Math.round(d.curBpm() - d.nominal), -1, 1);
      if (!sl.classList.contains("drag")) sl.style.setProperty("--ts", cap);
      sl.setAttribute("aria-valuenow", cap);
      sl.setAttribute("aria-valuetext", bpm + " BPM");
    }
    if (d.panel) d.panel.classList.toggle("tempo-off", Math.abs(d.curBpm() - d.nominal) > 0.05);
  };
  Deck.prototype.applyRate = function (r) {
    var d = this, t = d.elapsed();                                 // the song position stays put while the speed changes
    d.rate = r;
    if (d.state === "playing" && d.src && ctx) {
      d.src.playbackRate.value = r;
      d.t0 = ctx.currentTime - t / r;
    }
  };
  Deck.prototype.setTempo = function (n) {   // n is -1, 0 or +1 BPM from the number on the deck
    var d = this;
    n = clamp(Math.round(n), -1, 1);
    d.tempo = n;
    d.applyRate((d.nominal + n) / d.bpm);                          // exactly 124, 125, 126 ... on the display
    d.showTempo();
    queueWave();
  };
  Deck.prototype.bindTempo = function () {
    var d = this, sl = d.tslider;
    if (sl) {
      var grab = 0, pos = 0;                                         // grab: how far from the cap's middle the finger took hold
      function track() {                                             // top and bottom of the cap's travel, in screen pixels
        var r = sl.getBoundingClientRect();
        return { top: r.top + 8, bottom: r.bottom - 8 };
      }
      function capMid() { var t = track(); return t.top + (t.bottom - t.top) * (1 - pos) / 2; }
      function follow(e) {
        var t = track(), y = clamp(e.clientY - grab, t.top, t.bottom);
        pos = 1 - 2 * (y - t.top) / (t.bottom - t.top);              // 1 at the top, -1 at the bottom
        sl.style.setProperty("--ts", pos.toFixed(3));                // the cap follows the finger smoothly
        var n = Math.round(pos);
        if (n !== d.tempo) {                                         // the tempo clicks over when the cap passes halfway
          d.setTempo(n, true);
        }
      }
      sl.addEventListener("pointerdown", function (e) {
        if (e.button) return;
        e.preventDefault();
        try { sl.setPointerCapture(e.pointerId); } catch (err) { /* ok */ }
        pos = d.tempo;
        var onCap = e.target.classList && e.target.classList.contains("ts-cap");
        grab = onCap ? e.clientY - capMid() : 0;                     // take the cap where it is, or move it to the finger
        sl.classList.add("drag");
        follow(e);
      });
      sl.addEventListener("pointermove", function (e) { if (sl.classList.contains("drag")) follow(e); });
      function end() {
        if (!sl.classList.contains("drag")) return;
        sl.classList.remove("drag");
        sl.style.setProperty("--ts", d.tempo);                       // let go: the cap settles onto the nearest spot
      }
      sl.addEventListener("pointerup", end);
      sl.addEventListener("pointercancel", end);
      sl.addEventListener("keydown", function (e) {
        var k = e.key;
        if (k === "ArrowUp" || k === "ArrowRight") d.setTempo(d.tempo + 1);
        else if (k === "ArrowDown" || k === "ArrowLeft") d.setTempo(d.tempo - 1);
        else if (k === "Home") d.setTempo(1);
        else if (k === "End") d.setTempo(-1);
        else if (k === "0") d.setTempo(0);
        else return;
        e.preventDefault();
      });
    }
    d.showTempo();
  };

  /* ---------- jog wheel: drag it while paused to move through the song, drag it while playing to bend the speed ---------- */
  Deck.prototype.renderJog = function (t) {
    var d = this;
    if (!d.jog) return;
    d.plat.style.transform = "rotate(" + ((t * JOG_DEG_PER_SEC) % 360).toFixed(1) + "deg)";
    d.jog.style.setProperty("--jp", d.total ? clamp(t / d.total, 0, 1).toFixed(4) : "0");
    d.plat.setAttribute("aria-valuenow", d.total ? Math.round(clamp(t / d.total, 0, 1) * 100) : 0);
    d.plat.setAttribute("aria-valuetext", fmt(t) + " of " + fmt(d.total));
  };
  // one short piece of the song, played where the wheel is, so you hear it while scrubbing
  Deck.prototype.grain = function (pos) {
    var d = this, len = Math.min(0.1, d.buf.duration - pos);
    if (len <= 0.02) return;
    var n = ctx.currentTime, src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = d.buf;
    g.gain.setValueAtTime(0, n);
    g.gain.linearRampToValueAtTime(0.9, n + 0.012);
    g.gain.linearRampToValueAtTime(0, n + len);
    src.connect(g); g.connect(d.input);
    src.onended = function () { try { g.disconnect(); } catch (e) { /* gone */ } };
    src.start(n, pos, len);
  };
  Deck.prototype.jogGeometry = function (e) {
    var r = this.jog.getBoundingClientRect();
    var dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    return { angle: Math.atan2(dy, dx) * 180 / Math.PI, ratio: Math.sqrt(dx * dx + dy * dy) / ((r.width - 22) / 2) };
  };
  Deck.prototype.nudgeTick = function (now) {
    var d = this, j = d.jogDrag;
    if (!j || j.mode !== "nudge") return;
    var dt = Math.min(0.05, (now - j.t) / 1000);
    j.t = now;
    j.omega *= Math.exp(-dt * 6);                                  // the push fades when the finger stops moving
    var n = clamp(j.omega / 2500, -0.1, 0.1);                      // at most 10 percent faster or slower than the tempo
    if (d.src) d.src.playbackRate.value = d.rate * (1 + n);
    d.t0 -= n * dt;                                                // keep the clock honest: faster means further into the song
    j.raf = requestAnimationFrame(function (t) { d.nudgeTick(t); });
  };
  Deck.prototype.bindJog = function () {
    var d = this, jog = d.jog, plat = d.plat;
    if (!jog || !plat) return;
    plat.addEventListener("pointerdown", function (e) {
      if (e.button || !ctx || !d.buf || d.state === "loading" || d.state === "error") return;
      e.preventDefault();
      try { plat.setPointerCapture(e.pointerId); } catch (err) { /* ok */ }
      var g = d.jogGeometry(e), playing = d.state === "playing";
      if (playing) {                                                 // while playing, any press bends the speed and never stops the song
        d.jogDrag = { mode: "nudge", last: g.angle, omega: 0, t: performance.now(), lastMove: performance.now() };
        jog.classList.add("nudge");
        d.jogDrag.raf = requestAnimationFrame(function (t) { d.nudgeTick(t); });
        return;
      }
      d.jogDrag = { mode: "scrub", last: g.angle, pos: d.elapsed(), wasPlaying: playing, lastGrain: 0 };
      d.stopSrc();                                                   // the song goes quiet, the wheel now plays little pieces of it
      if (ctx.state === "suspended") ctx.resume();
      jog.classList.add("scrub");
      d.grain(d.jogDrag.pos);
      loop();
    });
    plat.addEventListener("pointermove", function (e) {
      var j = d.jogDrag;
      if (!j) return;
      var g = d.jogGeometry(e), a = g.angle - j.last, now = performance.now();
      if (a > 180) a -= 360;
      if (a < -180) a += 360;
      j.last = g.angle;
      if (j.mode === "nudge") {
        var dtm = Math.max(0.008, (now - j.lastMove) / 1000); j.lastMove = now;
        j.omega = j.omega * 0.5 + (a / dtm) * 0.5;
        return;
      }
      j.pos = clamp(j.pos + a / JOG_DEG_PER_SEC, 0, d.total - 0.3);
      d.show(j.pos);
      if (Math.abs(a) > 0.3 && now - j.lastGrain > 50) { j.lastGrain = now; d.grain(j.pos); }
    });
    function jogEnd() {
      var j = d.jogDrag;
      if (!j) return;
      d.jogDrag = null;
      jog.classList.remove("scrub", "nudge");
      if (j.mode === "nudge") {
        cancelAnimationFrame(j.raf);
        if (d.src) d.src.playbackRate.value = d.rate;
        return;
      }
      d.seekTo(j.pos, j.wasPlaying);
    }
    plat.addEventListener("pointerup", jogEnd);
    plat.addEventListener("pointercancel", jogEnd);
    plat.addEventListener("keydown", function (e) {
      if (!ctx || !d.buf || d.state === "loading" || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault();
      d.seekTo(d.elapsed() + (e.key === "ArrowRight" ? 2 : -2), d.state === "playing");
    });
    plat.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  };

  /* ---------- CUE and PLAY, the way a CDJ does it ----------
     Paused: tap CUE to set the cue point here. Hold CUE and the song plays from the cue point, let go and it jumps back.
     Press PLAY while holding CUE and it keeps playing. Playing: tap CUE and it jumps back to the cue point and pauses. */
  Deck.prototype.cueDown = function () {
    var d = this;
    if (d.state === "loading" || d.cueHeld) return;
    d.cueHeld = true;
    if (d.state === "idle" || d.state === "error") {         // first press: load the song, then wait at the start
      d.load().then(function () {
        if (d.cueHeld) { d.preview = true; d.start(d.cuePoint, true); d.setState("playing", "CUE"); }
      }).catch(function () { d.cueHeld = false; });
      return;
    }
    if (d.state === "playing") { d.cueBack(); return; }       // back cue
    if (!d.atCue()) { d.cuePoint = d.pausePos; d.cueSet = true; d.showCue(); }   // a new cue point, right where it is paused
    d.preview = true;
    d.start(d.cuePoint, true);
    d.setState("playing", "CUE");
  };
  Deck.prototype.cueUp = function () {
    var d = this;
    if (!d.cueHeld) return;
    d.cueHeld = false;
    if (d.preview) { d.preview = false; d.cueBack(); }        // let go: back to the cue point
    d.syncCue();
  };
  Deck.prototype.bindCue = function () {
    var d = this, c = d.cueBtn;
    if (c) {
      c.addEventListener("pointerdown", function (e) {
        if (e.button) return;
        e.preventDefault();
        try { c.setPointerCapture(e.pointerId); } catch (err) { /* ok */ }
        d.cueDown();
      });
      c.addEventListener("pointerup", function () { d.cueUp(); });
      c.addEventListener("pointercancel", function () { d.cueUp(); });
      c.addEventListener("contextmenu", function (e) { e.preventDefault(); });
      c.addEventListener("keydown", function (e) { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); d.cueDown(); } });
      c.addEventListener("keyup", function (e) { if (e.key === " " || e.key === "Enter") { e.preventDefault(); d.cueUp(); } });
    }
    d.playBtns.forEach(function (b) {
      b.addEventListener("click", function () { d.toggle(); });
    });
    // start downloading the files as soon as the visitor shows interest in this deck
    d.wrappers.forEach(function (w) {
      ["pointerenter", "focusin", "touchstart"].forEach(function (ev) {
        w.addEventListener(ev, function once() {
          w.removeEventListener(ev, once);
          d.prefetch().catch(function () { d.raw = null; });
        }, { passive: true });
      });
    });
  };

  var deckA = new Deck("a", "#4fd8f0", "rgba(79, 216, 240, 0.28)");
  var deckB = new Deck("b", "#f0b040", "rgba(240, 176, 64, 0.28)");
  decks.push(deckA, deckB);
  decks.forEach(function (d) { d.bindCue(); d.bindJog(); d.bindTempo(); });

  /* ---------- knobs and faders ---------- */
  function polar(r, deg) { var a = (deg - 90) * Math.PI / 180; return [24 + r * Math.cos(a), 24 + r * Math.sin(a)]; }
  function arc(r, a0, a1) {
    var p0 = polar(r, a0), p1 = polar(r, a1);
    return "M" + p0[0].toFixed(2) + " " + p0[1].toFixed(2) + " A" + r + " " + r + " 0 " + ((a1 - a0) > 180 ? 1 : 0) + " 1 " + p1[0].toFixed(2) + " " + p1[1].toFixed(2);
  }
  // o: min, max, value, def, bipolar, label, text(v), onInput(v)
  function Knob(el, o) {
    var k = this, drag = null;
    k.value = o.value;
    el.className = "knob";
    el.tabIndex = 0;
    el.setAttribute("role", "slider");
    el.setAttribute("aria-label", o.label);
    el.setAttribute("aria-valuemin", o.min);
    el.setAttribute("aria-valuemax", o.max);
    el.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><path class="k-track"/><path class="k-val"/><circle class="k-body" cx="24" cy="24" r="13"/><line class="k-ptr" x1="24" y1="24" x2="24" y2="13"/></svg>';
    var track = el.querySelector(".k-track"), val = el.querySelector(".k-val"), ptr = el.querySelector(".k-ptr");
    k.draw = function () {
      var angle = -135 + 270 * (k.value - o.min) / (o.max - o.min);
      track.setAttribute("d", arc(19, -135, 135));
      if (o.bipolar) val.setAttribute("d", Math.abs(angle) < 1 ? "" : angle < 0 ? arc(19, angle, 0) : arc(19, 0, angle));
      else val.setAttribute("d", arc(19, -135, Math.max(-134.9, angle)));
      ptr.style.transform = "rotate(" + angle + "deg)";
      el.setAttribute("aria-valuenow", Math.round(k.value));
      el.setAttribute("aria-valuetext", o.text ? o.text(k.value) : Math.round(k.value) + " percent");
    };
    k.set = function (v, silent) {
      k.value = clamp(Math.round(v), o.min, o.max);
      k.draw();
      if (!silent && o.onInput) o.onInput(k.value);
    };
    var per = (o.max - o.min) / 150;                  // value change per pixel of dragging
    el.addEventListener("pointerdown", function (e) {
      drag = { y: e.clientY, v: k.value };
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    el.addEventListener("pointermove", function (e) { if (drag) k.set(drag.v + (drag.y - e.clientY) * per); });
    ["pointerup", "pointercancel"].forEach(function (ev) { el.addEventListener(ev, function () { drag = null; }); });
    el.addEventListener("dblclick", function () { k.set(o.def); });
    el.addEventListener("keydown", function (e) {
      var s = (o.max - o.min) / 20, dv = { ArrowUp: s, ArrowRight: s, ArrowDown: -s, ArrowLeft: -s, PageUp: 2 * s, PageDown: -2 * s }[e.key];
      if (dv) { k.set(k.value + dv); e.preventDefault(); }
      else if (e.key === "Home") { k.set(o.min); e.preventDefault(); }
      else if (e.key === "End") { k.set(o.max); e.preventDefault(); }
    });
    k.draw();
  }

  // o: vertical, value, def, label, onInput(v). Value 0..100. Vertical faders have 100 at the top.
  function Fader(el, o) {
    var f = this, thumb;
    f.value = o.value;
    el.classList.add("fader", o.vertical ? "fv" : "fh");
    el.tabIndex = 0;
    el.setAttribute("role", "slider");
    el.setAttribute("aria-label", o.label);
    el.setAttribute("aria-valuemin", 0);
    el.setAttribute("aria-valuemax", 100);
    if (o.vertical) el.setAttribute("aria-orientation", "vertical");
    el.innerHTML = '<i class="fd-thumb"></i>';
    thumb = el.firstChild;
    f.draw = function () {
      var pos = "calc((100% - " + (o.vertical ? 24 : 26) + "px) * " + (f.value / 100) + ")";
      if (o.vertical) thumb.style.bottom = pos; else thumb.style.left = pos;
      el.setAttribute("aria-valuenow", f.value);
      el.setAttribute("aria-valuetext", o.text ? o.text(f.value) : f.value + " percent");
    };
    f.set = function (v, silent) {
      f.value = clamp(Math.round(v), 0, 100);
      f.draw();
      if (!silent && o.onInput) o.onInput(f.value);
    };
    function fromPointer(e) {
      var r = el.getBoundingClientRect(), pad = o.vertical ? 12 : 13;
      var v = o.vertical ? (r.bottom - e.clientY - pad) / (r.height - 2 * pad) : (e.clientX - r.left - pad) / (r.width - 2 * pad);
      f.set(v * 100);
    }
    var down = false;
    el.addEventListener("pointerdown", function (e) { down = true; el.setPointerCapture(e.pointerId); fromPointer(e); e.preventDefault(); });
    el.addEventListener("pointermove", function (e) { if (down) fromPointer(e); });
    ["pointerup", "pointercancel"].forEach(function (ev) { el.addEventListener(ev, function () { down = false; }); });
    el.addEventListener("dblclick", function () { f.set(o.def); });
    el.addEventListener("keydown", function (e) {
      var dv = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5, PageUp: 10, PageDown: -10 }[e.key];
      if (dv) { f.set(f.value + dv); e.preventDefault(); }
      else if (e.key === "Home") { f.set(0); e.preventDefault(); }
      else if (e.key === "End") { f.set(100); e.preventDefault(); }
    });
    f.draw();
  }

  // master volume: there is one knob in the slim bar and one in the mixer, they always match
  var masterKnobs = [];
  qa('[data-knob="master"]').forEach(function (el) {
    var k = new Knob(el, {
      min: VMIN, max: VMAX, value: volume, def: 80, label: "Master volume",
      onInput: function (v) {
        volume = v;
        masterKnobs.forEach(function (o) { if (o !== k) o.set(v, true); });
        if (masterGain) masterGain.gain.setTargetAtTime(volToGain(volume), ctx.currentTime, 0.02);
      }
    });
    masterKnobs.push(k);
  });
  var EQ_NAMES = { hi: "High", mid: "Mid", lo: "Low" };
  qa("[data-eq]").forEach(function (el) {
    var d = el.getAttribute("data-ch") === "a" ? deckA : deckB, band = el.getAttribute("data-eq");
    new Knob(el, {
      min: 0, max: 100, value: 50, def: 50, bipolar: true, label: "Deck " + d.name + " " + EQ_NAMES[band],
      text: function (v) { var db = eqDb(v); return (db > 0 ? "plus " : db < 0 ? "minus " : "") + Math.abs(Math.round(db)) + " decibels"; },
      onInput: function (v) { d.setEq(band, v); }
    });
  });
  qa("[data-fader]").forEach(function (el) {
    var which = el.getAttribute("data-fader");
    if (which === "x") {
      new Fader(el, {
        vertical: false, value: 50, def: 50, label: "Crossfader",
        text: function (v) { return v < 45 ? "toward deck A" : v > 55 ? "toward deck B" : "centered"; },
        onInput: function (v) { xfade = v; applyGains(); }
      });
    } else {
      var d = which === "a" ? deckA : deckB;
      new Fader(el, {
        vertical: true, value: 100, def: 100, label: "Deck " + d.name + " volume fader",
        onInput: function (v) { d.fader = v; applyGains(); }
      });
    }
  });
  applyGains();

  /* ---------- screens ---------- */
  function fitCanvas(cv) {
    var dpr = window.devicePixelRatio || 1;
    var w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (w && h && (cv.width !== w || cv.height !== h)) { cv.width = w; cv.height = h; return true; }
    return false;
  }
  function sizeAll() {
    fitCanvas(cvScope); fitCanvas(cvWave);
    decks.forEach(function (d) { fitCanvas(d.eqCv); });
  }
  function grid(g, W, H) {
    g.fillStyle = css("--ink");
    g.fillRect(0, 0, W, H);
    g.strokeStyle = "rgba(79, 216, 240, 0.10)";
    g.lineWidth = 1;
    g.beginPath();
    for (var i = 1; i < 4; i++) { var y = Math.round(H * i / 4) + 0.5; g.moveTo(0, y); g.lineTo(W, y); }
    for (var j = 1; j < 10; j++) { var x = Math.round(W * j / 10) + 0.5; g.moveTo(x, 0); g.lineTo(x, H); }
    g.stroke();
  }

  // Oscilloscope of the whole mix. Calm on purpose: a smaller swing, fewer points, and each frame
  // only moves part of the way to the new shape, so the line glides instead of jittering.
  var SC_N = 256, scopeSm = new Float32Array(SC_N);
  function drawScope(wave, hot) {
    var W = cvScope.width, H = cvScope.height, dpr = window.devicePixelRatio || 1;
    if (!W || !H) return;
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

  // Equalizer for one deck: LED style columns, color coded like a hardware meter.
  // Green at the bottom, then yellow, then orange, and red at the top. Unlit segments stay faintly visible.
  var BARS = 36, SEGS = 16;
  var GREEN = "50, 255, 120", YELLOW = "255, 228, 50", ORANGE = "255, 150, 30", RED = "255, 50, 50";
  function zone(s) { return s >= 14 ? RED : s >= 12 ? ORANGE : s >= 9 ? YELLOW : GREEN; }
  function binRange(b, hz) {
    var lo = 40, hi = 14000;
    var f0 = lo * Math.pow(hi / lo, b / BARS), f1 = lo * Math.pow(hi / lo, (b + 1) / BARS);
    var i0 = Math.max(1, Math.floor(f0 / hz)), i1 = Math.max(i0 + 1, Math.ceil(f1 / hz));
    return [i0, i1];
  }
  function drawEq(d, freq) {
    var cv = d.eqCv, g = d.eqG, W = cv.width, H = cv.height, dpr = window.devicePixelRatio || 1;
    if (!W || !H || cv.offsetParent === null) return;
    grid(g, W, H);
    var gap = 2 * dpr, bw = (W - gap * (BARS - 1)) / BARS;
    var sgap = 2 * dpr, top = 18 * dpr, bottom = 5 * dpr;
    var sh = (H - top - bottom - sgap * (SEGS - 1)) / SEGS;
    var hz = ctx ? ctx.sampleRate / d.an.fftSize : 21.5;
    for (var b = 0; b < BARS; b++) {
      var level = 0;
      if (freq) {
        var r = binRange(b, hz), m = 0;
        for (var k = r[0]; k < r[1] && k < freq.length; k++) if (freq[k] > m) m = freq[k];
        level = Math.min(1, Math.pow(m / 255, 0.9) * (1 + 0.7 * b / BARS));   // lively curve, the high bands get a lift so the whole meter moves
      }
      var lit = Math.round(level * SEGS);
      d.eqPeaks[b] = Math.max(d.eqPeaks[b] - 0.2, lit);  // the cap falls slowly
      var x = b * (bw + gap);
      for (var s = 0; s < SEGS; s++) {
        var y = top + (SEGS - 1 - s) * (sh + sgap), rgb = zone(s);
        if (s < lit) {
          g.fillStyle = "rgba(" + rgb + ", 0.28)";                      // a soft glow around every lit segment
          g.fillRect(x - dpr, y - dpr, bw + 2 * dpr, sh + 2 * dpr);
          g.fillStyle = "rgb(" + rgb + ")";
        } else if (Math.round(d.eqPeaks[b]) - 1 === s && d.eqPeaks[b] > 0.5) g.fillStyle = "rgb(" + rgb + ")";
        else g.fillStyle = "rgba(" + rgb + ", 0.30)";
        g.fillRect(x, y, bw, sh);
      }
    }
  }

  // The two waveforms at the very top. Each lane shows a whole song, bright where it has played, with a white playhead.
  function buildLane(d, W, h, dpr) {
    var pk = d.peaks;
    if (!pk) return null;
    var bright = document.createElement("canvas"), dim = document.createElement("canvas");
    bright.width = dim.width = W; bright.height = dim.height = h;
    var gb = bright.getContext("2d"), gd = dim.getContext("2d");
    var bw = 2 * dpr, gp = 1 * dpr, n = Math.max(1, Math.floor(W / (bw + gp)));
    gb.fillStyle = d.color; gd.fillStyle = d.dimColor;
    for (var i = 0; i < n; i++) {
      var a = Math.floor(i * pk.length / n), b = Math.max(a + 1, Math.floor((i + 1) * pk.length / n)), m = 0;
      for (var k = a; k < b && k < pk.length; k++) if (pk[k] > m) m = pk[k];
      var bh = Math.max(2 * dpr, Math.pow(m, 0.85) * (h - 2 * dpr)), x = i * (bw + gp), y = (h - bh) / 2;
      gb.fillRect(x, y, bw, bh); gd.fillRect(x, y, bw, bh);
    }
    return { bright: bright, dim: dim };
  }
  // Layout of the strip. In the slim bar it is only the two overview lanes. When the decks are open it has two parts:
  // zoomed lanes on top (the music scrolls past a fixed line in the middle) and the thin whole-song overview under them.
  var ZOOM_H = 58, ZOOM_WIN = 8;                      // css pixels for the zoomed part, seconds of music it shows
  function stripLayout() {
    var dpr = window.devicePixelRatio || 1, W = cvWave.width, H = cvWave.height;
    var zoom = root.classList.contains("open") && H >= 80 * dpr;
    var ovTop = zoom ? (ZOOM_H + 4) * dpr : 0, gap = (zoom ? 3 : 4) * dpr;
    return { W: W, H: H, dpr: dpr, zoom: zoom, zh: Math.floor((ZOOM_H * dpr - 4 * dpr) / 2), ovTop: ovTop, gap: gap, h: Math.floor((H - ovTop - gap) / 2) };
  }
  function drawOverview(L) {
    decks.forEach(function (d, i) {
      var y = L.ovTop + i * (L.h + L.gap), key = L.W + "x" + L.h;
      if (d.peaks && d.laneKey !== key) { d.lane = buildLane(d, L.W, L.h, L.dpr); d.laneKey = key; }
      if (!d.lane) { gWave.fillStyle = "rgba(255, 255, 255, 0.06)"; gWave.fillRect(0, y + L.h / 2 - L.dpr, L.W, 2 * L.dpr); return; }
      gWave.drawImage(d.lane.dim, 0, y);
      var px = Math.round(clamp(d.total ? d.shown / d.total : 0, 0, 1) * L.W);
      if (px > 0) gWave.drawImage(d.lane.bright, 0, 0, px, L.h, 0, y, px, L.h);
      if (d.dropAt && d.total) {                       // a small mark where the drop is
        gWave.fillStyle = "rgba(255, 255, 255, 0.4)";
        gWave.fillRect(Math.round(d.dropAt / d.total * L.W), y, L.dpr, L.h);
      }
      if (d.cueSet && d.total) {                       // the cue point: an orange mark with a small flag
        var cx = Math.round(clamp(d.cuePoint / d.total, 0, 1) * L.W);
        gWave.fillStyle = "#ffa31a";
        gWave.fillRect(cx, y, 2 * L.dpr, L.h);
        gWave.beginPath(); gWave.moveTo(cx, y); gWave.lineTo(cx + 7 * L.dpr, y); gWave.lineTo(cx, y + 6 * L.dpr); gWave.fill();
      }
      gWave.fillStyle = "#ffffff";
      gWave.fillRect(Math.min(L.W - 2 * L.dpr, px), y, 2 * L.dpr, L.h);
    });
  }
  // The zoomed lanes. Each deck's music scrolls under the same fixed line in the middle, with a mark on every beat.
  // When the beat marks of A and B line up on that line, the two songs are in time.
  function drawZoom(L) {
    var W = L.W, dpr = L.dpr, h = L.zh, mid = W / 2, bw = 2 * dpr, step = 3 * dpr;
    decks.forEach(function (d, i) {
      var y = i * (h + 4 * dpr), t = d.shown, k, x, pps = W / (ZOOM_WIN * d.rate);   // faster tempo: the music passes by faster
      gWave.fillStyle = "rgba(255, 255, 255, 0.035)";
      gWave.fillRect(0, y, W, h);
      if (d.zoomPk) {
        for (var pass = 0; pass < 2; pass++) {         // first the music that is coming (dim), then the part that has played (bright)
          gWave.fillStyle = pass ? d.color : d.dimColor;
          for (x = pass ? 0 : mid; x < (pass ? mid : W); x += step) {
            var tt = t + (x + bw / 2 - mid) / pps;
            if (tt < 0 || tt >= d.total) continue;
            var v = d.zoomPk[Math.floor(tt * 100)] / 255, bh = Math.max(2 * dpr, v * (h - 2 * dpr));
            gWave.fillRect(x, y + (h - bh) / 2, bw, bh);
          }
        }
      }
      if (d.bpm) {                                     // beat marks, a brighter one on every fourth beat
        var per = 60 / d.bpm, first = d.dropAt + d.kickAt;
        var k0 = Math.ceil((t - mid / pps - first) / per), k1 = Math.floor((t + (W - mid) / pps - first) / per);
        for (k = k0; k <= k1; k++) {                   // the grid also runs back through the riser, so every beat has a mark
          var bt = first + k * per;
          if (bt < 0 || bt > d.total) continue;
          x = Math.round(mid + (bt - t) * pps);
          var bar = ((k % 4) + 4) % 4 === 0;
          gWave.fillStyle = bar ? "rgba(255, 255, 255, 0.85)" : "rgba(255, 255, 255, 0.4)";
          gWave.fillRect(x, y, bar ? 2 * dpr : dpr, h);
        }
      }
      if (d.cueSet) {                                  // the cue point scrolls by with the music
        var cx = Math.round(mid + (d.cuePoint - t) * pps);
        if (cx > -8 * dpr && cx < W + 8 * dpr) {
          gWave.fillStyle = "#ffa31a";
          gWave.fillRect(cx, y, 2 * dpr, h);
          gWave.beginPath(); gWave.moveTo(cx, y); gWave.lineTo(cx + 9 * dpr, y); gWave.lineTo(cx, y + 8 * dpr); gWave.fill();
        }
      }
      gWave.fillStyle = "rgba(4, 7, 11, 0.8)"; gWave.fillRect(0, y, 16 * dpr, h);   // deck letter
      gWave.fillStyle = d.color; gWave.font = "bold " + 12 * dpr + "px 'Share Tech Mono', monospace";
      gWave.textBaseline = "middle"; gWave.fillText(d.name, 4 * dpr, y + h / 2);
    });
    gWave.fillStyle = "#ffffff";                       // the line that crosses both lanes
    gWave.fillRect(Math.round(mid - dpr), 0, 2 * dpr, ZOOM_H * dpr - 4 * dpr + 4 * dpr);
  }
  function drawWave() {
    var L = stripLayout();
    if (!L.W || !L.H) return;
    gWave.fillStyle = css("--ink");
    gWave.fillRect(0, 0, L.W, L.H);
    if (L.zoom) drawZoom(L);
    drawOverview(L);
  }
  var waveQueued = false, inTick = false;
  function queueWave() {
    if (waveQueued || raf || inTick) return;                     // while the loop runs it draws the waveform itself
    waveQueued = true;
    requestAnimationFrame(function () { waveQueued = false; sizeAll(); drawWave(); });
  }
  // click an overview lane to jump there
  cvWave.addEventListener("pointerdown", function (e) {
    var r = cvWave.getBoundingClientRect(), L = stripLayout(), y = e.clientY - r.top;
    if (L.zoom) { y -= L.ovTop / L.dpr; if (y < 0) return; }          // the zoomed lanes do not seek
    var ovH = r.height - (L.zoom ? L.ovTop / L.dpr : 0), d = y < ovH / 2 ? deckA : deckB;
    if (!ctx || !d.buf || d.state === "loading") return;
    d.seekTo((e.clientX - r.left) / r.width * d.total, d.state === "playing");
  });

  // Hands the 36 bar levels of the whole mix, plus its loudness, to the rest of the page.
  function shareLevels(freq, wave) {
    var bands = vitals.bands || (vitals.bands = new Array(BARS).fill(0)), hz = ctx.sampleRate / masterAn.fftSize;
    for (var b = 0; b < BARS; b++) {
      var r = binRange(b, hz), m = 0;
      for (var k = r[0]; k < r[1] && k < freq.length; k++) if (freq[k] > m) m = freq[k];
      bands[b] = Math.pow(m / 255, 1.35);
    }
    var sum = 0;
    for (var i = 0; i < wave.length; i += 4) { var dd = (wave[i] - 128) / 128; sum += dd * dd; }
    vitals.rms = Math.sqrt(sum / (wave.length / 4));
  }

  var mFreq = null, mWave = null;
  function loop() {
    idleFrames = 0;
    if (raf) return;
    sizeAll();
    raf = requestAnimationFrame(tick);
  }
  function tick() {
    raf = 0; inTick = true;
    var any = false, hot = false;
    sizeAll();
    decks.forEach(function (d) {
      if (d.jogDrag && d.jogDrag.mode === "scrub" && ctx) d.t0 = ctx.currentTime - d.jogDrag.pos;   // hold the clock still while the wheel is dragged
      if (d.state !== "playing") return;
      any = true;
      var t = d.elapsed();
      d.show(t);
      if (d.dropAt && t >= d.dropAt && !d.dropShown) {
        d.dropShown = true;
        d.stEls.forEach(function (e) { e.textContent = "DROP"; });
        root.classList.add("drop");
        clearTimeout(dropTimer);
        dropTimer = setTimeout(function () {
          root.classList.remove("drop");
          if (d.state === "playing") d.stEls.forEach(function (e) { e.textContent = "BEAT"; });
        }, 700);
      }
      if (d.dropAt && t >= d.dropAt && t < d.dropAt + 0.7) hot = true;
    });
    if (ctx) {
      if (!mFreq) { mFreq = new Uint8Array(masterAn.frequencyBinCount); mWave = new Uint8Array(masterAn.fftSize); }
      masterAn.getByteFrequencyData(mFreq);
      masterAn.getByteTimeDomainData(mWave);
      shareLevels(mFreq, mWave);                      // lets the glow on the page edges follow the same music
      drawScope(mWave, hot);
      decks.forEach(function (d) { d.an.getByteFrequencyData(d.fq); drawEq(d, d.fq); });
    }
    drawWave();
    inTick = false;
    // keep going while music plays, then a little longer so the meters can sink on their own
    if (any || idleFrames++ < 100) raf = requestAnimationFrame(tick);
    else drawIdle();
  }
  function drawIdle() {
    sizeAll();
    drawScope(null, false);
    decks.forEach(function (d) { d.eqPeaks.fill(0); drawEq(d, null); });
    drawWave();
  }

  /* ---------- open and close the decks, and keeping the page clear of the dock ---------- */
  // The page always keeps room for the whole dock, so the footer can be scrolled above the decks.
  function dockHeight() {
    document.documentElement.style.setProperty("--dock-h", root.offsetHeight + "px");
  }
  // shift is true when the visitor pressed the button: the page then slides up by the same amount
  // the dock grew, so what they were reading stays in view above the decks.
  function setOpen(open, shift) {
    var before = root.offsetHeight;
    root.classList.toggle("open", open);
    btnToggle.setAttribute("aria-expanded", open ? "true" : "false");
    btnToggle.textContent = open ? "HIDE DECKS" : "OPEN DECKS";
    if (navDj) { navDj.setAttribute("aria-expanded", open ? "true" : "false"); navDj.title = open ? "Hide the DJ decks" : "Open the DJ decks"; }
    try { sessionStorage.setItem("decksOpen", open ? "1" : "0"); } catch (e) { /* storage blocked */ }
    if (open) { decks.forEach(function (d) { d.prefetch().catch(function () { d.raw = null; }); }); if (typeof loadHi === "function") loadHi(); }
    dockHeight();
    if (shift && open) window.scrollBy(0, root.offsetHeight - before);   // closing needs no shift, the browser keeps the page in range itself
    requestAnimationFrame(function () { if (!raf) drawIdle(); dockHeight(); });
  }
  btnToggle.addEventListener("click", function () { setOpen(!root.classList.contains("open"), true); });
  if (navDj) navDj.addEventListener("click", function () {
    if (window.innerWidth >= 1100) { setOpen(!root.classList.contains("open"), true); return; }
    // small screens only have the slim bar: scroll to the DJ section and light the bar up for a moment
    var s = document.getElementById("audio");
    if (s) s.scrollIntoView({ behavior: "smooth", block: "start" });
    root.classList.remove("flash"); void root.offsetWidth; root.classList.add("flash");
    setTimeout(function () { root.classList.remove("flash"); }, 1700);
  });
  var saved = null;
  try { saved = sessionStorage.getItem("decksOpen"); } catch (e) { /* storage blocked */ }
  setOpen(saved === "1" && window.innerWidth >= 1100);

  window.addEventListener("resize", function () { dockHeight(); if (!raf) drawIdle(); });
  if (window.ResizeObserver) new ResizeObserver(dockHeight).observe(root);

  // the waveforms are small, so load them straight away. The songs themselves wait for a press.
  var peaksUrl = attr("data-peaks");
  if (peaksUrl) {
    fetch(peaksUrl).then(function (r) { return r.json(); }).then(function (p) {
      deckA.peaks = p.a; deckB.peaks = p.b;
      if (!raf) drawIdle();
    }).catch(function () { /* the lanes just stay empty */ });
  }

  var hiLoaded = false;
  function loadHi() {                                  // the detailed waveform for the zoomed lanes, only needed once the decks are open
    var u = attr("data-peaks-hi");
    if (hiLoaded || !u) return;
    hiLoaded = true;
    fetch(u).then(function (r) { return r.json(); }).then(function (p) {
      deckA.zoomPk = new Uint8Array(p.a); deckB.zoomPk = new Uint8Array(p.b);
      if (!raf) drawIdle();
    }).catch(function () { hiLoaded = false; });
  }
  if (root.classList.contains("open")) loadHi();

  decks.forEach(function (d) { d.setState("idle", "READY"); d.show(0); });
  drawIdle();
  dockHeight();
})();
