// From the Desktop TV screen, for every TV view. The finest dust on the idle screen: it drifts slowly and lights up in the lamp's rays. Too many specks for
// elements of their own, so they are drawn. Nothing is drawn while the screen shows anything else.
(() => {
  'use strict';
  // Measured in picture heights: the picture is 1.778 wide and 1 high, and the canvas covers its right 70%.
  const WIDE = 16 / 9, LEFT = WIDE * .3, LAMP = [WIDE * .985, -.03], COUNT = 140;
  const RAYS = [[38, 9, 1], [53, 6, .7], [24, 6, .75]];   // Direction and width in degrees, strength.
  const any = (a, b) => a + Math.random() * (b - a);
  const speck = (o, age) => Object.assign(o, {x: any(LEFT, WIDE), y: any(-.05, .92), size: any(.0012, .0027), light: any(.55, 1),
    sway: any(.5, 1.5), a: any(0, 6.3), b: any(0, 6.3), blink: any(.7, 2.2), life: any(9, 20), age});

  function soft() {
    const dot = document.createElement('canvas'), g = dot.getContext('2d');
    dot.width = dot.height = 32;
    const light = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    light.addColorStop(0, '#fff6e0');
    light.addColorStop(.35, '#ffe6b8c0');
    light.addColorStop(1, '#ffdca000');
    g.fillStyle = light;
    g.fillRect(0, 0, 32, 32);
    return dot;
  }

  // The layers for a box with the picture's shape: glow() lies on the picture, light() and dust() over it.
  const box = (name, count, ray) => {
    const e = document.createElement('div');
    e.className = name;
    e.append(...Array.from({length: count}, () => { const i = document.createElement(ray ? 'div' : 'i'); if (ray) i.className = 'tvRay'; return i; }));
    return e;
  };
  const canvas = () => { const c = document.createElement('canvas'); c.id = 'tvAir'; return c; };
  window.JamAir = {glow: () => box('tvGlow', 12), light: () => box('tvLight', 3, true), dust: () => box('tvDust', 15), canvas,
    run: (...all) => window.tvAir(...all)};

  // `idle` says whether the screen shows the picture now, and `watched` is the element whose attributes say so.
  window.tvAir = (canvas, idle = () => document.body.dataset.view === 'idle', watched = document.body) => {
    const g = canvas.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)'), dot = soft();
    const dust = Array.from({length: COUNT}, () => { const o = speck({}, 0); o.age = any(0, o.life); return o; });
    let frame = 0, last = 0, clock = 0, high = 0, slow = 0;
    function size() {
      const box = canvas.getBoundingClientRect(), scale = Math.min(devicePixelRatio || 1, 1440 / Math.max(1, box.height));
      high = Math.round(box.height * scale);
      canvas.height = high;
      canvas.width = Math.round(box.width * scale);
    }
    function draw(now) {
      frame = requestAnimationFrame(draw);
      const step = Math.max(0, Math.min(.05, (now - last) / 1000));
      // A TV that can't draw it ten times a second leaves it out. The rest of the picture still moves.
      if (now - last > 100 && ++slow > 30) { slow = -1e9; canvas.dataset.on = ''; cancelAnimationFrame(frame); g.clearRect(0, 0, canvas.width, canvas.height); return; }
      last = now;
      clock += step;
      g.clearRect(0, 0, canvas.width, canvas.height);
      for (const o of dust) {
        o.age += step;
        if (o.age > o.life || o.y > 1 || o.x < LEFT - .02 || o.x > WIDE + .03) speck(o, 0);
        o.x += step * (-.009 + .024 * Math.sin(o.y * 5 + clock * .27) + .017 * o.sway * Math.sin(clock * .9 + o.a));
        o.y += step * (.01 + .019 * Math.sin(o.x * 4 - clock * .33) + .013 * o.sway * Math.cos(clock * .7 + o.b));
        const dx = LAMP[0] - o.x, dy = o.y - LAMP[1], turn = Math.atan2(dx, dy) * 57.3, far = Math.hypot(dx, dy);
        let lit = .16;
        for (const [at, wide, strong] of RAYS) lit += strong * Math.exp(-(((turn - at) / wide) ** 2));
        const fade = Math.min(1, o.age / 2, (o.life - o.age) / 2.5);
        g.globalAlpha = Math.max(0, Math.min(1, lit * Math.max(.25, 1.15 - far * .55) * o.light * fade * (.68 + .32 * Math.sin(clock * o.blink + o.a))));
        const r = o.size * high;
        g.drawImage(dot, (o.x - LEFT) * high - r, o.y * high - r, 2 * r, 2 * r);
      }
    }
    function wake() {
      cancelAnimationFrame(frame);
      frame = 0;
      // What was drawn last must not stand still on a screen that shows something else.
      if (canvas.dataset.on) g.clearRect(0, 0, canvas.width, canvas.height);
      canvas.dataset.on = '';
      if (!idle() || document.hidden || still.matches || slow < 0) return;
      canvas.dataset.on = 'yes';
      size();
      last = performance.now();
      frame = requestAnimationFrame(draw);
    }
    new MutationObserver(wake).observe(watched, {attributes: true, attributeFilter: ['data-view', 'class', 'hidden']});
    addEventListener('resize', wake);
    document.addEventListener('visibilitychange', wake);
    still.addEventListener('change', wake);
    wake();
  };
})();
