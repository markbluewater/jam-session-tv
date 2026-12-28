// TEMPORARY sound test for one TV. It turns itself off on UNTIL and then changes nothing.
// It finds out by ear where the TV's own sound (Web Audio) is heard: with no song loaded, over a
// playing song, with the song muted (what the live mix does), with the song's volume at zero, and
// through an audio element instead of the page's direct output. Test N plays N beeps, twice, so the
// answer is "I heard 1, 2 and 5". The box on the screen says what the page measured: a photo of it
// is the whole report.
(() => {
  'use strict';
  const UNTIL = Date.UTC(2027, 0, 1);
  const video = document.getElementById('movie');
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!video || !Context || Date.now() >= UNTIL) return;
  const delays = window.JamSoundTestDelays || { first: 4000, over: 10000 };
  const TESTS = [
    { beeps: 1, name: 'no song loaded', rounds: 4 },
    { beeps: 2, name: 'over the song' },
    { beeps: 3, name: 'song muted', song: 'muted' },
    { beeps: 4, name: 'song volume 0', song: 'zero' },
    { beeps: 5, name: 'through an audio element, song muted', song: 'muted', element: true },
  ];
  const FIRST = 2, MIX = FIRST + TESTS.length;

  const box = document.createElement('div');
  box.id = 'soundTest';
  box.style.cssText = 'position:fixed;left:2vw;bottom:2vh;z-index:99;max-width:90vw;padding:1.2vh 1.2vw;' +
    'background:rgba(0,0,0,.8);color:#fff;font:2.2vh/1.4 sans-serif;border-radius:.8vh;white-space:pre-wrap';
  const label = t => t.beeps + (t.beeps === 1 ? ' beep' : ' beeps') + ' · ' + t.name;
  const lines = ['TV sound test 2', device()].concat(TESTS.map(t => label(t) + ': waiting'),
    ['Live mix: move a fader during a song']);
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
  const mixing = () => !!(window.JamTvMixer && window.JamTvMixer.current && window.JamTvMixer.current.armed);

  function run(index) {
    const test = TESTS[index], line = FIRST + index, name = label(test);
    let c, element = null, trouble = '';
    try { c = new Context(); } catch (_) { lines[line] = name + ': this TV has no Web Audio'; draw(); return Promise.resolve(); }
    const out = c.createGain(), meter = c.createAnalyser();
    out.gain.value = .3;
    out.connect(meter);
    try {
      if (test.element) {
        const stream = c.createMediaStreamDestination();
        out.connect(stream);
        element = new Audio();
        element.srcObject = stream.stream;
        const playing = element.play();
        if (playing && playing.catch) playing.catch(e => { trouble = ' · element: ' + (e && e.name || 'refused'); });
      } else out.connect(c.destination);
    } catch (e) { trouble = ' · ' + (e && e.name || 'error'); }
    const rounds = test.rounds || 2, step = .32, round = test.beeps * step + .9;
    const t0 = c.currentTime + .15;
    for (let r = 0; r < rounds; ++r) {
      for (let n = 0; n < test.beeps; ++n) {
        const tone = c.createOscillator(), shape = c.createGain(), at = t0 + r * round + n * step;
        tone.frequency.value = 880;
        shape.gain.setValueAtTime(0, at);
        shape.gain.linearRampToValueAtTime(1, at + .015);
        shape.gain.setValueAtTime(1, at + .18);
        shape.gain.linearRampToValueAtTime(0, at + .22);
        tone.connect(shape); shape.connect(out);
        tone.start(at); tone.stop(at + .23);
      }
    }
    // The song's own sound is changed only for this test and put back after it.
    const before = { muted: video.muted, volume: video.volume };
    if (test.song === 'muted') video.muted = true;
    if (test.song === 'zero') video.volume = 0;
    lines[line] = name + ': NOW, listen';
    draw();
    const began = c.currentTime;
    let top = 0;
    const watch = setInterval(() => { top = Math.max(top, peak(meter)); }, 60);
    if (c.state !== 'running' && c.resume) c.resume().catch(() => {});
    return new Promise(done => setTimeout(() => {
      clearInterval(watch);
      if (test.song === 'zero') video.volume = before.volume;
      if (test.song === 'muted' && !mixing()) video.muted = before.muted;
      lines[line] = name + ': played at ' + clock() + ' · ' + c.state + ' · ' + c.sampleRate + ' Hz · clock ran ' +
        (c.currentTime - began).toFixed(1) + ' s · signal ' + top.toFixed(2) + trouble;
      draw();
      if (element) { element.pause(); element.srcObject = null; }
      c.close().catch(() => {});
      done();
    }, (rounds * round + .5) * 1000));
  }

  let busy = true, over = false, since = 0;
  // A song that plays with its own sound and an untouched mixer.
  const plain = () => !video.paused && !video.muted && !video.ended && video.readyState >= 3 && !mixing();
  const pause = ms => new Promise(done => setTimeout(done, ms));
  async function songTests() {
    for (let i = 1; i < TESTS.length; ++i) {
      if (!plain()) {
        for (let k = i; k < TESTS.length; ++k) lines[FIRST + k] = label(TESTS[k]) + ': skipped, the song stopped or the mixer was used';
        draw();
        return;
      }
      await run(i);
      await pause(1200);
    }
  }
  function start() {
    document.body.appendChild(box);
    draw();
    setTimeout(() => run(0).then(() => { busy = false; }), delays.first);
    setInterval(tick, 250);
  }
  let top = 0, shown = 0;
  function tick() {
    if (!busy) {
      if (!plain()) since = 0;
      else if (!since) since = Date.now();
      // Once, when a song has played for a while.
      if (!over && since && Date.now() - since >= delays.over) {
        over = busy = true;
        songTests().then(() => { busy = false; since = 0; });
      }
    }
    const mixer = window.JamTvMixer && window.JamTvMixer.current;
    const probe = mixer && mixer.probe && mixer.probe();
    if (!probe) return;
    top = Math.max(top, probe.peak);
    if (Date.now() - shown < 1000) return;
    shown = Date.now();
    lines[MIX] = 'Live mix: ' + (mixer.state || 'off') + ' at ' + clock() + ' · ' + probe.state + ' · ' + probe.rate +
      ' Hz · song sound ' + (video.muted ? 'muted' : 'on') + ' · signal ' + top.toFixed(2) +
      ' · delay ' + Math.round(probe.latency * 1000) + ' ms';
    top = 0;
    draw();
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
