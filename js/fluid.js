/* Mouse glow
   A small fluid simulation drawn on a canvas behind the page.
   Moving the mouse pushes coloured smoke around. Stopping the mouse lets it
   settle and fade. It stops running by itself when nothing is moving.
   Skipped for people who ask for less motion, for touch screens, and when
   WebGL 2 is not available. */
(function () {
  'use strict';

  var canvas = document.getElementById('fx');
  if (!canvas) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (window.matchMedia('(hover: none)').matches) return;

  var gl = canvas.getContext('webgl2', {
    alpha: true, premultipliedAlpha: true, antialias: false,
    depth: false, stencil: false, powerPreference: 'low-power'
  });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return;

  /* ---- Settings you can tweak ---- */
  var C = {
    SIM: 128,                  // physics grid size
    DYE: 512,                  // colour grid size
    CANVAS_SCALE: 0.5,         // canvas size compared to the window
    DENSITY_DISSIPATION: 0.9,  // higher = colour fades faster
    VELOCITY_DISSIPATION: 0.6, // higher = movement settles faster
    PRESSURE: 0.8,
    ITERATIONS: 20,
    CURL: 30,                  // swirliness
    RADIUS: 0.12,              // size of the cloud
    FORCE: 6000,               // how hard the mouse pushes
    BRIGHT: 0.09,              // how much colour each move adds
    SHOW: 2.8,                 // overall brightness on screen
    MAX_ALPHA: 0.65,           // the glow never gets brighter than this, so text stays readable
    IDLE_MS: 6000              // stop drawing after this long without movement
  };

  /* ---- Shaders ---- */
  var VS = '#version 300 es\nprecision highp float;\n' +
    'in vec2 aPosition;\nout vec2 vUv, vL, vR, vT, vB;\nuniform vec2 texelSize;\n' +
    'void main(){ vUv = aPosition * 0.5 + 0.5;\n' +
    ' vL = vUv - vec2(texelSize.x, 0.0); vR = vUv + vec2(texelSize.x, 0.0);\n' +
    ' vT = vUv + vec2(0.0, texelSize.y); vB = vUv - vec2(0.0, texelSize.y);\n' +
    ' gl_Position = vec4(aPosition, 0.0, 1.0); }';

  var FS_HEAD = '#version 300 es\nprecision highp float;\nprecision highp sampler2D;\n' +
    'in vec2 vUv, vL, vR, vT, vB;\nout vec4 o;\n';

  var SRC = {
    splat: 'uniform sampler2D uTarget; uniform float aspectRatio; uniform vec3 color; uniform vec2 point; uniform float radius;\n' +
      'void main(){ vec2 p = vUv - point; p.x *= aspectRatio;\n' +
      ' vec3 s = exp(-dot(p, p) / radius) * color;\n' +
      ' o = vec4(texture(uTarget, vUv).rgb + s, 1.0); }',

    advect: 'uniform sampler2D uVelocity; uniform sampler2D uSource; uniform vec2 texelSize; uniform float dt; uniform float dissipation;\n' +
      'void main(){ vec2 coord = vUv - dt * texture(uVelocity, vUv).xy * texelSize;\n' +
      ' o = texture(uSource, coord) / (1.0 + dissipation * dt); }',

    divergence: 'uniform sampler2D uVelocity;\n' +
      'void main(){ float L = texture(uVelocity, vL).x; float R = texture(uVelocity, vR).x;\n' +
      ' float T = texture(uVelocity, vT).y; float B = texture(uVelocity, vB).y;\n' +
      ' vec2 Cn = texture(uVelocity, vUv).xy;\n' +
      ' if (vL.x < 0.0) L = -Cn.x; if (vR.x > 1.0) R = -Cn.x;\n' +
      ' if (vT.y > 1.0) T = -Cn.y; if (vB.y < 0.0) B = -Cn.y;\n' +
      ' o = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0); }',

    curl: 'uniform sampler2D uVelocity;\n' +
      'void main(){ float L = texture(uVelocity, vL).y; float R = texture(uVelocity, vR).y;\n' +
      ' float T = texture(uVelocity, vT).x; float B = texture(uVelocity, vB).x;\n' +
      ' o = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0); }',

    vorticity: 'uniform sampler2D uVelocity; uniform sampler2D uCurl; uniform float curl; uniform float dt;\n' +
      'void main(){ float L = texture(uCurl, vL).x; float R = texture(uCurl, vR).x;\n' +
      ' float T = texture(uCurl, vT).x; float B = texture(uCurl, vB).x; float Cn = texture(uCurl, vUv).x;\n' +
      ' vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));\n' +
      ' force /= length(force) + 0.0001; force *= curl * Cn; force.y *= -1.0;\n' +
      ' vec2 v = texture(uVelocity, vUv).xy + force * dt;\n' +
      ' o = vec4(clamp(v, -1000.0, 1000.0), 0.0, 1.0); }',

    pressure: 'uniform sampler2D uPressure; uniform sampler2D uDivergence;\n' +
      'void main(){ float L = texture(uPressure, vL).x; float R = texture(uPressure, vR).x;\n' +
      ' float T = texture(uPressure, vT).x; float B = texture(uPressure, vB).x;\n' +
      ' float d = texture(uDivergence, vUv).x;\n' +
      ' o = vec4((L + R + B + T - d) * 0.25, 0.0, 0.0, 1.0); }',

    gradient: 'uniform sampler2D uPressure; uniform sampler2D uVelocity;\n' +
      'void main(){ float L = texture(uPressure, vL).x; float R = texture(uPressure, vR).x;\n' +
      ' float T = texture(uPressure, vT).x; float B = texture(uPressure, vB).x;\n' +
      ' vec2 v = texture(uVelocity, vUv).xy - vec2(R - L, T - B);\n' +
      ' o = vec4(v, 0.0, 1.0); }',

    clear: 'uniform sampler2D uTexture; uniform float value;\n' +
      'void main(){ o = value * texture(uTexture, vUv); }',

    display: 'uniform sampler2D uTexture; uniform float strength; uniform float cap;\n' +
      'void main(){ vec3 c = texture(uTexture, vUv).rgb * strength;\n' +
      ' c = clamp(c - 0.004, 0.0, 1.0) * cap;\n' +
      ' o = vec4(c, max(c.r, max(c.g, c.b))); }'
  };

  /* ---- WebGL helpers ---- */
  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn(gl.getShaderInfoLog(s)); return null; }
    return s;
  }
  function program(body) {
    var v = compile(gl.VERTEX_SHADER, VS), f = compile(gl.FRAGMENT_SHADER, FS_HEAD + body);
    if (!v || !f) return null;
    var p = gl.createProgram();
    gl.attachShader(p, v); gl.attachShader(p, f);
    gl.bindAttribLocation(p, 0, 'aPosition');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(p)); return null; }
    var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p: p, u: u };
  }

  var P = {};
  for (var key in SRC) { P[key] = program(SRC[key]); if (!P[key]) return; }

  gl.bindVertexArray(gl.createVertexArray());
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.BLEND);

  function use(prog) { gl.useProgram(prog.p); return prog.u; }
  function blit(target) {
    if (target) { gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo); gl.viewport(0, 0, target.w, target.h); }
    else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height); }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function makeFBO(w, h) {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    var fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return {
      tex: tex, fbo: fbo, w: w, h: h, texel: [1 / w, 1 / h],
      bind: function (unit) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); return unit; },
      clear: function () { gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    };
  }
  function makeDouble(w, h) {
    var a = makeFBO(w, h), b = makeFBO(w, h);
    return {
      texel: a.texel,
      get read() { return a; },
      get write() { return b; },
      swap: function () { var t = a; a = b; b = t; },
      clear: function () { a.clear(); b.clear(); }
    };
  }

  function gridSize(res) {
    var aspect = canvas.width / canvas.height;
    if (aspect < 1) aspect = 1 / aspect;
    var lo = Math.round(res), hi = Math.round(res * aspect);
    return canvas.width > canvas.height ? { w: hi, h: lo } : { w: lo, h: hi };
  }

  var dye, vel, pressure, divergence, curl;
  function initBuffers() {
    var s = gridSize(C.SIM), d = gridSize(C.DYE);
    dye = makeDouble(d.w, d.h);
    vel = makeDouble(s.w, s.h);
    pressure = makeDouble(s.w, s.h);
    divergence = makeFBO(s.w, s.h);
    curl = makeFBO(s.w, s.h);
  }
  function sizeCanvas() {
    canvas.width = Math.max(2, Math.round(window.innerWidth * C.CANVAS_SCALE));
    canvas.height = Math.max(2, Math.round(window.innerHeight * C.CANVAS_SCALE));
    initBuffers();
  }
  sizeCanvas();

  /* ---- One step of the simulation ---- */
  function step(dt) {
    var u;
    u = use(P.curl);
    gl.uniform2f(u.texelSize, vel.texel[0], vel.texel[1]);
    gl.uniform1i(u.uVelocity, vel.read.bind(0));
    blit(curl);

    u = use(P.vorticity);
    gl.uniform2f(u.texelSize, vel.texel[0], vel.texel[1]);
    gl.uniform1i(u.uVelocity, vel.read.bind(0));
    gl.uniform1i(u.uCurl, curl.bind(1));
    gl.uniform1f(u.curl, C.CURL);
    gl.uniform1f(u.dt, dt);
    blit(vel.write); vel.swap();

    u = use(P.divergence);
    gl.uniform2f(u.texelSize, vel.texel[0], vel.texel[1]);
    gl.uniform1i(u.uVelocity, vel.read.bind(0));
    blit(divergence);

    u = use(P.clear);
    gl.uniform1i(u.uTexture, pressure.read.bind(0));
    gl.uniform1f(u.value, C.PRESSURE);
    blit(pressure.write); pressure.swap();

    u = use(P.pressure);
    gl.uniform2f(u.texelSize, vel.texel[0], vel.texel[1]);
    gl.uniform1i(u.uDivergence, divergence.bind(0));
    for (var i = 0; i < C.ITERATIONS; i++) {
      gl.uniform1i(u.uPressure, pressure.read.bind(1));
      blit(pressure.write); pressure.swap();
    }

    u = use(P.gradient);
    gl.uniform2f(u.texelSize, vel.texel[0], vel.texel[1]);
    gl.uniform1i(u.uPressure, pressure.read.bind(0));
    gl.uniform1i(u.uVelocity, vel.read.bind(1));
    blit(vel.write); vel.swap();

    u = use(P.advect);
    gl.uniform2f(u.texelSize, vel.texel[0], vel.texel[1]);
    gl.uniform1i(u.uVelocity, vel.read.bind(0));
    gl.uniform1i(u.uSource, vel.read.bind(0));
    gl.uniform1f(u.dt, dt);
    gl.uniform1f(u.dissipation, C.VELOCITY_DISSIPATION);
    blit(vel.write); vel.swap();

    gl.uniform1i(u.uVelocity, vel.read.bind(0));
    gl.uniform1i(u.uSource, dye.read.bind(1));
    gl.uniform1f(u.dissipation, C.DENSITY_DISSIPATION);
    blit(dye.write); dye.swap();
  }

  function render() {
    var u = use(P.display);
    gl.uniform1i(u.uTexture, dye.read.bind(0));
    gl.uniform1f(u.strength, C.SHOW);
    gl.uniform1f(u.cap, C.MAX_ALPHA);
    blit(null);
  }

  function hsv(h, s, v) {
    var i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    switch (i % 6) {
      case 0: return [v, t, p]; case 1: return [q, v, p]; case 2: return [p, v, t];
      case 3: return [p, q, v]; case 4: return [t, p, v]; default: return [v, p, q];
    }
  }

  function splat(x, y, dx, dy, color, speed) {
    var aspect = canvas.width / canvas.height;
    var r = (C.RADIUS / 100) * (0.55 + Math.min(1, speed * 25) * 0.9);   // faster = bigger cloud
    if (aspect > 1) r *= aspect;

    var u = use(P.splat);
    gl.uniform1f(u.aspectRatio, aspect);
    gl.uniform2f(u.point, x, y);
    gl.uniform1f(u.radius, r);
    gl.uniform1i(u.uTarget, vel.read.bind(0));
    gl.uniform3f(u.color, dx, dy, 0);
    blit(vel.write); vel.swap();

    gl.uniform1i(u.uTarget, dye.read.bind(0));
    gl.uniform3f(u.color, color[0], color[1], color[2]);
    blit(dye.write); dye.swap();
  }

  /* ---- Mouse ---- */
  var ptr = { x: 0, y: 0, dx: 0, dy: 0, moved: false, seen: false };
  window.addEventListener('pointermove', function (e) {
    if (e.pointerType === 'touch') return;
    var w = window.innerWidth, h = window.innerHeight;
    var x = e.clientX / w, y = 1 - e.clientY / h;
    if (ptr.seen) {
      var dx = x - ptr.x, dy = y - ptr.y, aspect = w / h;
      if (aspect < 1) dx *= aspect;
      if (aspect > 1) dy /= aspect;
      ptr.dx += dx; ptr.dy += dy;
      if (dx !== 0 || dy !== 0) ptr.moved = true;
    }
    ptr.x = x; ptr.y = y; ptr.seen = true;
    if (ptr.moved) wake();
  }, { passive: true });

  /* ---- Loop that starts on movement and stops when things go quiet ---- */
  var running = false, lastT = 0, idleSince = 0;
  function frame(t) {
    if (!running) return;
    var dt = Math.min((t - lastT) / 1000, 1 / 30) || 1 / 60;
    lastT = t;
    if (ptr.moved) {
      var speed = Math.sqrt(ptr.dx * ptr.dx + ptr.dy * ptr.dy);
      var hue = Math.random();
      var col = hsv(hue, 1, 1).map(function (c) { return c * C.BRIGHT; });
      splat(ptr.x, ptr.y, ptr.dx * C.FORCE, ptr.dy * C.FORCE, col, speed);
      ptr.dx = ptr.dy = 0; ptr.moved = false; idleSince = t;
    }
    step(dt);
    render();
    if (document.hidden || t - idleSince > C.IDLE_MS) { stop(); return; }
    requestAnimationFrame(frame);
  }
  function wake() {
    if (running) return;
    running = true; lastT = performance.now(); idleSince = lastT;
    requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    dye.clear(); vel.clear(); pressure.clear();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  var resizeTimer;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(sizeCanvas, 150);
  });
})();
