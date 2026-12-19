/* Steezridez glow layer.
   Adds a lightweight overlay above the game canvas: speed streaks, edge
   atmosphere and HUD glow that follows the ride. Reads only the HUD text. */
(function () {
  'use strict';

  var fx = document.getElementById('fx');
  if (!fx || !fx.getContext) return;
  var ctx = fx.getContext('2d');
  var app = document.getElementById('app');
  var hud = document.getElementById('hud');
  if (!app || !hud) return;

  var speedEl = document.getElementById('speed');
  var unitEl = document.getElementById('speedunit');
  var wdistEl = document.getElementById('wdist');
  var multEl = document.getElementById('mult');
  var screens = document.querySelectorAll('.screen');

  var reduce = false;
  try { reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}

  var W = 1, H = 1, cx = 0.5, cy = 0.54, R = 1;
  var level = 0;   // smoothed speed intensity, 0..1
  var drew = false;
  var last = 0;
  var flags = { wheelie: false, flow: false };

  function resize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    W = fx.clientWidth || window.innerWidth || 1;
    H = fx.clientHeight || window.innerHeight || 1;
    fx.width = Math.max(1, Math.round(W * dpr));
    fx.height = Math.max(1, Math.round(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx = W / 2;
    cy = H * 0.54;
    R = Math.hypot(W, H) * 0.5;
  }
  resize();
  window.addEventListener('resize', resize, { passive: true });

  function hash(n) {
    var x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }
  function num(el) {
    if (!el) return 0;
    var v = parseFloat(String(el.textContent).replace(/[^0-9.]/g, ''));
    return isFinite(v) ? v : 0;
  }
  function screensOpen() {
    for (var i = 0; i < screens.length; i++) {
      if (!screens[i].hidden) return true;
    }
    return false;
  }
  function setFlag(name, on) {
    if (flags[name] === on) return;
    flags[name] = on;
    hud.classList.toggle(name === 'wheelie' ? 'is-wheelie' : 'has-flow', on);
  }

  function draw(now) {
    var t = now / 1000;
    ctx.clearRect(0, 0, W, H);

    // Soft edge falloff, stronger as speed rises.
    var g = ctx.createRadialGradient(cx, cy, R * 0.44, cx, cy, R * 1.02);
    g.addColorStop(0, 'rgba(6,8,14,0)');
    g.addColorStop(0.72, 'rgba(6,8,14,' + (0.08 * level).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(4,6,12,' + (0.36 * level).toFixed(3) + ')');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // Radial speed streaks that rush in from the sides.
    ctx.save();
    ctx.lineCap = 'round';
    ctx.globalCompositeOperation = 'lighter';
    for (var i = 0; i < 22; i++) {
      var side = i % 2 === 0 ? 0 : Math.PI;
      var ang = side + (hash(i + 1) - 0.5) * (0.72 + 0.5 * hash(i + 7));
      var phase = (t * (0.55 + 0.95 * hash(i + 3)) + hash(i + 11)) % 1;
      var near = 0.46 + 0.3 * hash(i + 5);
      var r0 = R * (0.34 + phase * (near - 0.2));
      var len = R * (0.05 + 0.2 * phase) * (0.5 + 0.8 * hash(i + 9));
      var alpha = Math.pow(Math.sin(Math.PI * phase), 1.6) * level * 0.4;
      if (alpha < 0.01) continue;
      var ca = Math.cos(ang);
      var sa = Math.sin(ang) * 0.62;
      ctx.strokeStyle = 'rgba(255,244,228,' + alpha.toFixed(3) + ')';
      ctx.lineWidth = 1 + phase * 1.7;
      ctx.beginPath();
      ctx.moveTo(cx + ca * r0, cy + sa * r0);
      ctx.lineTo(cx + ca * (r0 + len), cy + sa * (r0 + len));
      ctx.stroke();
    }
    ctx.restore();
  }

  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;

    var playing = !hud.hidden && !hud.classList.contains('edit') && !screensOpen();
    var target = 0;
    if (playing) {
      var v = num(speedEl);
      var metric = unitEl && /km/i.test(unitEl.textContent || '');
      target = metric ? (v - 34) / 62 : (v - 21) / 39;
      target = Math.max(0, Math.min(1, target));
      if (reduce) target = 0;
    }
    level += (target - level) * Math.min(1, dt * (target > level ? 2.6 : 4.5));
    if (level < 0.004 && target === 0) level = 0;

    setFlag('wheelie', playing && num(wdistEl) > 2.5);
    setFlag('flow', playing && num(multEl) > 1.05);

    if (level <= 0.004) {
      if (drew) {
        ctx.clearRect(0, 0, W, H);
        drew = false;
      }
      return;
    }
    drew = true;
    draw(now);
  }

  requestAnimationFrame(frame);
})();
