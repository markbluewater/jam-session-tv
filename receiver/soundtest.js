// TEMPORARY sound test for one TV. It turns itself off on UNTIL and then changes nothing.
// It answers three questions by ear: is the TV's own sound (Web Audio) heard with no song loaded,
// is it heard on top of a playing song, and is the live mix heard. The box on the screen says when
// to listen and what the page measured, so a photo of it is the whole report.
(() => {
  'use strict';
  const UNTIL = Date.UTC(2027, 0, 1);
  const video = document.getElementById('movie');
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!video || !Context || Date.now() >= UNTIL) return;
  const delays = window.JamSoundTestDelays || { first: 4000, over: 10000 };

  const box = document.createElement('div');
  box.id = 'soundTest';
  box.style.cssText = 'position:fixed;left:2vw;bottom:2vh;z-index:99;max-width:86vw;padding:1.2vh 1.2vw;' +
    'background:rgba(0,0,0,.78);color:#fff;font:2.5vh/1.45 sans-serif;border-radius:.8vh;white-space:pre-wrap';
  const lines = ['TV sound test', device(), '1  Chime with no song: waiting', '2  Chime over a song: waiting',
    '3  Live mix: move a fader during a song'];
  function draw() { box.textContent = lines.join('\n'); }
  function device() {
    const ua = navigator.userAgent;
    const part = re => (ua.match(re) || [''])[0];
    return ['TV:', part(/\([^)]*\)/), part(/Chrome\/[\d.]+/), part(/CrKey\/[\d.]+/), part(/DeviceType\/\w+/)]
      .filter(Boolean).join(' ').slice(0, 200);
  }
  const clock = () => new Date().toTimeString().slice(0, 8);
  function peak(meter) {
    const data = new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(data);
    let top = 0;
    for (let i = 0; i < data.length; ++i) top = Math.max(top, Math.abs(data[i]));
    return top;
  }

  // Six seconds of rising notes: long enough for a TV or sound bar that wakes up slowly.
  function chime(line, label) {
    let c;
    try { c = new Context(); } catch (_) { lines[line] = label + ': this TV has no Web Audio'; draw(); return Promise.resolve(); }
    const out = c.createGain(), meter = c.createAnalyser();
    out.gain.value = .25;
    out.connect(meter); out.connect(c.destination);
    const t0 = c.currentTime + .1;
    [523.25, 659.25, 783.99, 1046.5].forEach((pitch, n) => {
      for (let round = 0; round < 3; ++round) {
        const tone = c.createOscillator(), shape = c.createGain(), at = t0 + round * 2 + n * .4;
        tone.frequency.value = pitch;
        shape.gain.setValueAtTime(0, at);
        shape.gain.linearRampToValueAtTime(1, at + .02);
        shape.gain.exponentialRampToValueAtTime(.001, at + .38);
        tone.connect(shape); shape.connect(out);
        tone.start(at); tone.stop(at + .4);
      }
    });
    lines[line] = label + ': CHIME NOW, listen';
    draw();
    const began = c.currentTime;
    let top = 0;
    const watch = setInterval(() => { top = Math.max(top, peak(meter)); }, 100);
    if (c.state !== 'running' && c.resume) c.resume().catch(() => {});
    return new Promise(done => setTimeout(() => {
      clearInterval(watch);
      const ran = c.currentTime - began;
      lines[line] = label + ': played at ' + clock() + ' · ' + c.state + ' · ' + c.sampleRate + ' Hz · clock ran ' +
        ran.toFixed(1) + ' s · signal ' + top.toFixed(2);
      draw();
      c.close().catch(() => {});
      done();
    }, 6500));
  }

  let busy = true, over = false, since = 0;
  function start() {
    document.body.appendChild(box);
    draw();
    setTimeout(() => chime(2, '1  Chime with no song').then(() => { busy = false; }), delays.first);
    setInterval(tick, 250);
  }
  let top = 0, shown = 0;
  function tick() {
    const mixer = window.JamTvMixer && window.JamTvMixer.current;
    const mixing = !!(mixer && mixer.armed);
    // Once, when a song has played with its own sound for a while and the mixer is untouched.
    const plain = !video.paused && !video.muted && !video.ended && video.readyState >= 3 && !mixing;
    if (!plain) since = 0;
    else if (!since) since = Date.now();
    if (!over && !busy && plain && Date.now() - since >= delays.over) {
      over = busy = true;
      chime(3, '2  Chime over a song').then(() => { busy = false; });
    }
    const probe = mixer && mixer.probe && mixer.probe();
    if (!probe) return;
    top = Math.max(top, probe.peak);
    if (Date.now() - shown < 1000) return;
    shown = Date.now();
    lines[4] = '3  Live mix: ' + (mixer.state || 'off') + ' at ' + clock() + ' · ' + probe.state + ' · ' + probe.rate +
      ' Hz · song sound ' + (video.muted ? 'muted' : 'on') + ' · signal ' + top.toFixed(2) +
      ' · delay ' + Math.round(probe.latency * 1000) + ' ms';
    top = 0;
    draw();
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
