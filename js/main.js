(function () {
  "use strict";

  /* ---------- 1. Project galleries: click a thumbnail to change the feed ---------- */
  document.querySelectorAll("[data-gallery]").forEach(function (box) {
    var main = box.querySelector("img.main");
    var cap = box.querySelector(".cap");
    var thumbs = box.querySelectorAll(".thumbs button");
    thumbs.forEach(function (btn) {
      btn.addEventListener("click", function () {
        main.src = btn.dataset.src;
        main.alt = btn.dataset.alt;
        cap.textContent = btn.dataset.cap;
        thumbs.forEach(function (b) { b.setAttribute("aria-pressed", b === btn ? "true" : "false"); });
      });
    });
  });

  /* ---------- 1b. Video gallery: one player, click a thumbnail to switch clips ---------- */
  document.querySelectorAll("[data-video-gallery]").forEach(function (box) {
    var video = box.querySelector("video.main-video");
    var cap = box.querySelector(".cap");
    var thumbs = box.querySelectorAll(".thumbs button");
    thumbs.forEach(function (btn) {
      btn.addEventListener("click", function () {
        video.pause();
        video.poster = btn.dataset.poster;
        video.src = btn.dataset.src;
        video.setAttribute("aria-label", btn.dataset.cap);
        cap.textContent = btn.dataset.cap;
        thumbs.forEach(function (b) { b.setAttribute("aria-pressed", b === btn ? "true" : "false"); });
        var p = video.play();
        if (p && p.catch) { p.catch(function () {}); }
      });
    });
  });

  /* ---------- 1c. Footer: keep the copyright year current ---------- */
  var yearEl = document.getElementById("year");
  if (yearEl) {
    var now = new Date().getFullYear();
    yearEl.textContent = now > 2026 ? "2026 to " + now : "2026";
  }

  /* ---------- 1d. DJ videos: press play and the clip plays where it sits, only one at a time ---------- */
  var reels = document.querySelectorAll(".reel");
  reels.forEach(function (reel) {
    var video = reel.querySelector("video");
    var btn = reel.querySelector(".reel-play");
    if (!video || !btn) return;
    btn.addEventListener("click", function () { video.play(); });
    video.addEventListener("play", function () {
      reel.classList.add("playing");
      reels.forEach(function (other) {
        if (other !== reel) { var v = other.querySelector("video"); if (v) v.pause(); }
      });
    });
    video.addEventListener("pause", function () { reel.classList.remove("playing"); });
    video.addEventListener("ended", function () { reel.classList.remove("playing"); });
  });

  /* ---------- 2. Skill pack: a grid of items, red cells are skills I do not have yet ---------- */
  var SKILLS = [
    { code: "C++", name: "C++", type: "Language",
      body: "The language I use for all of my gameplay and engine code.",
      used: ["Alpha Wing EX Remake: rendering, physics, collision, enemies, weapons", "Cube: world, player, multiplayer, HUD"] },
    { code: "UE5", name: "Unreal Engine 5", type: "Engine",
      body: "Cube runs on UE 5.7 with C++ only. The Fake OS project used Blueprints.",
      used: ["Cube", "Fake OS Desktop Simulation (Blueprints)"] },
    { code: "OpenGL", name: "OpenGL", type: "Graphics API",
      body: "The graphics pipeline behind Alpha Wing.",
      used: ["Alpha Wing EX Remake"] },
    { code: "GLSL", name: "GLSL", type: "Shader language",
      body: "Vertex and fragment shaders for Alpha Wing.",
      used: ["Alpha Wing EX Remake: alphaWingVert.glsl and alphaWingFrag.glsl"] },
    { code: "HLSL", name: "HLSL", type: "Shader language",
      body: "The northern lights in Cube are drawn on the GPU by one HLSL shader.",
      used: ["Cube: aurora sky material"] },
    { code: "SDL", name: "SDL", type: "Window and input",
      body: "Window management for Alpha Wing.",
      used: ["Alpha Wing EX Remake"] },
    { code: "ImGui", name: "Dear ImGui", type: "Debug and tool UI",
      body: "Panels and tools inside Alpha Wing.",
      used: ["Alpha Wing EX Remake"] },
    { code: "Git", name: "Git and GitHub", type: "Version control",
      body: "Branches per feature, merged when the step works.",
      used: ["Alpha Wing EX Remake: 135 commits", "Cube: one branch per step"] },
    { code: "Blender", name: "Blender", type: "3D modeling",
      body: "About 200 hours. I made the ships, enemies and the spider boss.",
      used: ["Alpha Wing EX Remake: every 3D model"] },
    { code: "Ableton", name: "Ableton Live 12", type: "Audio",
      body: "Original music and sound design.",
      used: ["Alpha Wing EX Remake"] },
    { code: "Slate", name: "Slate UI", type: "Unreal UI in C++",
      body: "The heartbeat panel and HUD in Cube are written in C++, with no Blueprint widgets.",
      used: ["Cube: heartbeat panel, HUD"] },
    { code: "Net", name: "Multiplayer", type: "Networking",
      body: "The server decides and every player is told. Block edits, item drops, vitals and the day and night clock all go through the server.",
      used: ["Cube: up to 4 players, one hosts, Steam sessions"] },
    { code: "Vulkan", name: "Vulkan", type: "Graphics API", want: true,
      body: "Not used yet. A modern graphics API is on my list for the next year.",
      used: ["Not used in any project yet"] },
    { code: "D3D12", name: "Direct3D 12", type: "Graphics API", want: true,
      body: "Not used yet. Working toward it alongside Vulkan.",
      used: ["Not used in any project yet"] },
    { code: "GPU Prof", name: "GPU profiling", type: "Tools (RenderDoc, Unreal Insights)", want: true,
      body: "Not used yet. Learning to read a frame and find what costs time.",
      used: ["Not used in any project yet"] },
    { code: "FMOD", name: "FMOD", type: "Game audio engine", want: true,
      body: "I have not used it myself yet. A teammate used it for the audio in Alpha Wing EX Remake. I am learning it now and I plan to use it in Cube.",
      used: ["Alpha Wing EX Remake: used by a teammate", "Cube: planned, I am learning it for this"] }
  ];
  var TOTAL_CELLS = 32;

  var grid = document.getElementById("grid");
  var detail = document.getElementById("detail");
  var dName = document.getElementById("d-name");
  var dType = document.getElementById("d-type");
  var dBody = document.getElementById("d-body");
  var dList = document.getElementById("d-list");
  var dLabel = document.getElementById("d-label");
  var cells = [];

  function show(i) {
    var s = SKILLS[i];
    dName.textContent = s.name;
    dType.textContent = s.type;
    dBody.textContent = s.body;
    dLabel.textContent = s.want ? "STATUS" : "USED IN";
    dList.innerHTML = "";
    s.used.forEach(function (u) { var li = document.createElement("li"); li.textContent = u; dList.appendChild(li); });
    detail.classList.toggle("want", !!s.want);
    cells.forEach(function (c, n) { c.setAttribute("aria-pressed", n === i ? "true" : "false"); });
  }

  for (var n = 0; n < TOTAL_CELLS; n++) {
    var b = document.createElement("button");
    b.type = "button";
    if (n < SKILLS.length) {
      b.className = "cell" + (SKILLS[n].want ? " want" : "");
      b.textContent = SKILLS[n].code;
      b.setAttribute("aria-label", SKILLS[n].name + (SKILLS[n].want ? ", not used yet" : ""));
      b.setAttribute("aria-pressed", "false");
      (function (idx) { b.addEventListener("click", function () { show(idx); }); })(n);
      cells.push(b);
    } else {
      b.className = "cell empty";
      b.disabled = true;
      b.setAttribute("aria-hidden", "true");
      b.tabIndex = -1;
    }
    grid.appendChild(b);
  }
  document.getElementById("cells").textContent = "CELLS " + SKILLS.length + " / " + TOTAL_CELLS;
  show(0);

  /* ---------- 3. Header heartbeat: a ring buffer of samples, same idea as Cube's ECG line ---------- */
  /* Three states:
       CALM     no music. The heart rate drifts up and down slowly, like breathing.
       SYNCING  music is playing. The heart rate glides toward the tempo of the music, taking its time.
       SYNCED   it has reached the tempo of the music and holds it, with each beat landing on a kick,
                until the music stops. Then it relaxes back to CALM.
     The tempo comes from the music player (window.siteVitals.bpm, set by player.js). */
  var vitals = window.siteVitals = window.siteVitals || {};
  var canvas = document.getElementById("ecg");
  var ctx = canvas.getContext("2d");
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var W = canvas.width, H = canvas.height;
  canvas.width = W * dpr; canvas.height = H * dpr;
  ctx.scale(dpr, dpr);

  var elBpm = document.getElementById("bpm");
  var elWrap = document.querySelector(".vitals");
  var elLabel = document.querySelector(".bpm i");

  var N = 90;                               // samples kept, newest overwrites oldest
  var ring = new Array(N).fill(0);
  var head = 0;
  var DT = 1 / 60;                          // 60 samples a second
  var REST = 72;                            // resting heart rate
  var R_AT = 0.245;                         // where the tall spike sits inside one heartbeat
  var phase = 0;                            // 0 to 1 through the current heartbeat
  var base = REST;                          // heart rate without the breathing wobble
  var bpm = REST, clock = 0, lockTime = 0, synced = false, music = 0;

  function tri(p, a, b, c, h) {             // a small triangle spike between a and c, peak at b
    if (p < a || p > c) return 0;
    return p < b ? h * (p - a) / (b - a) : h * (c - p) / (c - b);
  }
  function beat(p) {                        // p runs 0..1 through one heartbeat
    var v = 0;
    if (p < 0.12) v += 0.10 * Math.sin(Math.PI * p / 0.12);                 // P wave
    v += tri(p, 0.17, 0.19, 0.21, -0.18);                                   // Q
    v += tri(p, 0.21, R_AT, 0.28, 1.0);                                     // R spike
    v += tri(p, 0.28, 0.31, 0.34, -0.3);                                    // S
    if (p > 0.45 && p < 0.65) v += 0.24 * Math.sin(Math.PI * (p - 0.45) / 0.2); // T wave
    return v;
  }
  function step() {                         // one sample, 1/60 of a second
    clock += DT;
    music = vitals.bpm || 0;

    if (music) {
      base += (music - base) * (1 - Math.exp(-DT / (synced ? 0.4 : 2.4)));  // a slow glide, then it settles
      lockTime = Math.abs(music - base) < 0.4 ? Math.min(lockTime + DT, 2) : 0;
      synced = lockTime > 0.6;               // close enough for a moment: it counts as synced
    } else {
      base += (REST - base) * (1 - Math.exp(-DT / 2.6));
      lockTime = 0; synced = false;
    }

    // the breathing wobble fades out as the heart rate closes in on the music
    var closeness = music ? Math.max(0, Math.min(1, 1 - Math.abs(music - base) / Math.max(1, music - REST))) : 0;
    var breath = Math.sin(2 * Math.PI * clock / 5.5);                        // one breath about every 5.5 s
    var wobble = (3.2 * breath + 1.2 * Math.sin(2 * Math.PI * clock / 13.1)) * (1 - closeness * closeness);
    bpm = synced ? music : base + wobble;

    phase += bpm / 3600;                    // beats per sample
    if (synced && vitals.time) {
      // line each heartbeat up with a kick: nudge the phase toward where the kick says it should be
      var tm = vitals.time();
      if (tm >= 0) {
        var kick = ((tm - vitals.grid) * music / 60) % 1;
        if (kick < 0) kick += 1;
        var err = (kick + R_AT) % 1 - phase % 1;
        err -= Math.round(err);              // shortest way around the circle
        phase += err * 0.03;
        vitals.phaseError = err;
      }
    }
    phase -= Math.floor(phase);

    var size = 1 + 0.07 * breath * (1 - closeness);                          // the spike swells a little with each breath
    ring[head] = beat(phase) * size + 0.05 * breath * (1 - closeness);       // and the baseline rises and falls
    head = (head + 1) % N;
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = synced ? "#62f0a8" : music ? "#f0b040" : "#4fd8f0";    // green when locked, amber while syncing
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (var i = 0; i < N; i++) {
      var v = ring[(head + i) % N];
      var x = (i / (N - 1)) * W;
      var y = H * 0.74 - v * H * 0.5;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  function updateReadout() {
    var shown = Math.round(bpm);
    if (elBpm.textContent !== String(shown)) elBpm.textContent = shown;
    var word = synced ? "SYNCED" : music ? "SYNCING" : "CALM";
    if (elLabel.textContent !== word) elLabel.textContent = word;
    elWrap.classList.toggle("is-syncing", !synced && !!music);
    elWrap.classList.toggle("is-synced", synced);
  }

  for (var k = 0; k < N + 20; k++) step();
  draw();
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduce) {
    var last = performance.now(), acc = 0, readoutAt = 0;
    (function loop(now) {
      acc += Math.min(now - last, 100); last = now;
      while (acc >= 1000 / 60) { step(); acc -= 1000 / 60; }
      if (now - readoutAt > 200) { updateReadout(); readoutAt = now; }
      draw();
      requestAnimationFrame(loop);
    })(last);
  }
})();
