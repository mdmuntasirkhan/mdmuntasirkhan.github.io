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
      used: ["Not used in any project yet"] }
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
  var canvas = document.getElementById("ecg");
  var ctx = canvas.getContext("2d");
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var W = canvas.width, H = canvas.height;
  canvas.width = W * dpr; canvas.height = H * dpr;
  ctx.scale(dpr, dpr);

  var N = 90;                               // samples kept, newest overwrites oldest
  var ring = new Array(N).fill(0);
  var head = 0;
  var SAMPLES_PER_BEAT = 50;
  var tick = 0;

  function tri(p, a, b, c, h) {             // a small triangle spike between a and c, peak at b
    if (p < a || p > c) return 0;
    return p < b ? h * (p - a) / (b - a) : h * (c - p) / (c - b);
  }
  function beat(p) {                        // p runs 0..1 through one heartbeat
    var v = 0;
    if (p < 0.12) v += 0.10 * Math.sin(Math.PI * p / 0.12);                 // P wave
    v += tri(p, 0.17, 0.19, 0.21, -0.18);                                   // Q
    v += tri(p, 0.21, 0.245, 0.28, 1.0);                                    // R spike
    v += tri(p, 0.28, 0.31, 0.34, -0.3);                                    // S
    if (p > 0.45 && p < 0.65) v += 0.24 * Math.sin(Math.PI * (p - 0.45) / 0.2); // T wave
    return v;
  }
  function push() {
    ring[head] = beat((tick % SAMPLES_PER_BEAT) / SAMPLES_PER_BEAT);
    head = (head + 1) % N;
    tick++;
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = "#4fd8f0";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (var i = 0; i < N; i++) {
      var v = ring[(head + i) % N];
      var x = (i / (N - 1)) * W;
      var y = H * 0.72 - v * H * 0.6;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  for (var k = 0; k < N + 20; k++) push();
  draw();
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduce) {
    var last = performance.now(), acc = 0;
    (function loop(now) {
      acc += now - last; last = now;
      while (acc >= 1000 / 60) { push(); acc -= 1000 / 60; }   // 60 samples a second, 50 per beat is about 72 BPM
      draw();
      requestAnimationFrame(loop);
    })(last);
  }
})();
