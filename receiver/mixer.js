// The CAF media element remains the transport clock. Only turn down its AAC
// track when the same song's seven parts can start together on this device.
(() => {
  'use strict';
  const LANES = 7, SPAN = 15, HANDLE = .2, OVERLAP = .060;
  const MAX = 16 << 20, LOOKAHEAD = 7;
  const events = ['pause', 'playing', 'seeking', 'seeked', 'waiting', 'ended',
    'emptied', 'error', 'ratechange', 'volumechange'];
  function check(ok) { if (!ok) throw Error('TV mixer unavailable'); }
  const level = v => Number.isFinite(v) && v >= 0 && v <= 1.5;
  function packInfo(p) {
    check(p && typeof p.base === 'string' && p.base.length < 96);
    const u = new URL(p.base);
    check(u.origin + u.pathname === p.base && u.protocol === 'http:' && +u.port >= 1024
      && /^\/[a-f0-9]{48}\/$/.test(u.pathname));
    const host = u.hostname.split('.').map(Number);
    check(host.length === 4 && host.every(n => Number.isInteger(n) && n >= 0 && n < 256)
      && (host[0] === 10 || (host[0] === 192 && host[1] === 168)
         || (host[0] === 172 && host[1] >= 16 && host[1] <= 31)));
    check(Number.isFinite(p.duration) && p.duration >= 1 && p.duration <= 3600
      && p.pages === Math.ceil(p.duration / SPAN) && p.gain > 0 && p.gain <= 2
      && Number.isFinite(p.gain));
    return { base: p.base, duration: p.duration, pages: p.pages, gain: p.gain };
  }
  async function readPage(url, signal) {
    const response = await fetch(url, { signal, mode:'cors', credentials:'omit', redirect:'error',
      cache:'no-store', referrerPolicy:'no-referrer' });
    const size = Number(response.headers.get('Content-Length'));
    check(response.status === 200 && !response.redirected && (!response.url || response.url === url)
      && response.headers.get('Content-Type') === 'application/octet-stream'
      && size >= 364 && size <= MAX);
    const bytes = await response.arrayBuffer();
    check(bytes.byteLength === size);
    return bytes;
  }
  async function decode(ctx, bytes, duration, signal) {
    // Match Pocket-v1's seven independently encoded, stereo Opus streams.
    check(bytes instanceof ArrayBuffer && bytes.byteLength >= 364 && bytes.byteLength <= MAX);
    const view = new DataView(bytes), parts = [], buffers = [];
    let pos = 28;
    for (let i = 0; i < LANES; ++i) {
      const n = view.getUint32(i * 4, true);
      check(n >= 48 && pos + n <= bytes.byteLength && view.getUint32(pos) === 0x4f676753);
      parts.push([pos, pos + n]);
      pos += n;
    }
    check(pos === bytes.byteLength);
    // Bound concurrent decoders even during a seek on a low-memory TV.
    for (let i = 0; i < LANES; i += 2) {
      check(!signal.aborted);
      const pair = await Promise.all(parts.slice(i, i + 2).map(async ([a,b]) => {
        const buffer = await ctx.decodeAudioData(bytes.slice(a,b));
        check(buffer.numberOfChannels === 2 && Math.abs(buffer.duration - duration) <= .010);
        return buffer;
      }));
      buffers.push(...pair);
    }
    return buffers;
  }
  function move(param, value, t) {
    // Faders are permanent. No new media load, new source or seek on input.
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    param.setTargetAtTime(value, t, .006);
  }
  class JamTvMixer {
    constructor(video, callback, reader = readPage) {
      this.video = video;
      this.report = callback;
      this.read = reader;
      this.pages = new Map();
      this.listen = e => this.event(e.type);
      JamTvMixer.current = this;
      events.forEach(e => video.addEventListener(e, this.listen));
    }
    status(state, detail) {
      if (state === this.state && detail === this.note) return;
      this.state = state; this.note = detail;
      this.report(state, detail);
    }
    configure(pack) {
      if (this.disposed) return false;
      let p;
      try { p = packInfo(pack); } catch (_) {
        this.reset(false);
        this.status('error', 'This recording has no usable seven-track mix.');
        return false;
      }
      const old = this.pack;
      if (old && old.base === p.base && old.duration === p.duration && old.gain === p.gain) return true;
      this.reset(false);
      this.pack = p;
      this.status('saved', 'Move a fader to mix live on TV.');
      return true;
    }
    graph() {
      if (this.ctx) return;
      const c = this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = c.createGain();
      const limit = c.createDynamicsCompressor();
      limit.threshold.value = -2; limit.knee.value = 1; limit.ratio.value = 20;
      limit.attack.value = .002; limit.release.value = .11;
      this.master.connect(limit);
      limit.connect(c.destination);
      // Measures what the graph sends to the TV's output. It can't tell whether the TV plays it.
      if (c.createAnalyser) { this.meter = c.createAnalyser(); limit.connect(this.meter); }
      this.faders = Array.from({length:LANES}, () => {
        const f = c.createGain(); f.connect(this.master); return f;
      });
    }
    warm() {
      if (!this.pack || this.armed) return;
      const i = Math.floor(this.video.currentTime / SPAN);
      if (!(i >= 0 && i < this.pack.pages)) return;
      try {
        this.graph();
        this.retain(i);
        this.request(i);
      } catch (_) { this.resetGraph(); }
    }
    set(levels, master) {
      if (this.disposed || !this.pack || !Array.isArray(levels) || levels.length !== LANES ||
          !level(master) || !Array.from(levels).every(level)) return false;
      try {
        this.graph();
        const c = this.ctx, now = c.currentTime;
        this.volume = master * this.pack.gain;
        if (this.armed) {
          this.faders.forEach((f,i) => move(f.gain, levels[i], now));
          move(this.master.gain, this.volume * this.video.volume, now);
          return true;
        }
        // Set the first mix before connecting any sources. A zeroed lead
        // or master must be silent even in the very first audio block.
        this.faders.forEach((f,i) => { f.gain.value = levels[i]; });
        this.master.gain.value = this.volume * this.video.volume;
        this.armed = true;
        this.status('loading','Preparing seven tracks on TV…');
        this.timer = setInterval(() => this.sync(), 50);
        if (c.state !== 'running') {
          this.wake = setTimeout(() => this.fail(), 3000);
          c.resume().then(() => {
            if (this.ctx !== c) return;
            clearTimeout(this.wake);
            if (c.state !== 'running') this.fail();
            else this.sync();
          }, () => { if (this.ctx === c) this.fail(); });
        }
        this.sync();
        return this.armed;
      } catch (_) { this.fail(); return false; }
    }
    event(name) {
      if (!this.armed) return;
      if (name === 'ended' || name === 'emptied' || name === 'error') {
        this.reset(); return;
      }
      if (name === 'waiting' || name === 'seeking' || name === 'pause') {
        this.hold = true;
        this.stop();
        this.status('saved', 'Live settings will resume with playback.');
        return;
      }
      if (name === 'playing' || name === 'seeked') this.hold = false;
      if (name === 'volumechange') {
        if (this.ownsMute && !this.video.muted) { this.fail(); return; }
        move(this.master.gain, this.volume * this.video.volume, this.ctx.currentTime);
      }
      this.sync();
    }
    retain(index) {
      for (const [i, entry] of this.pages) {
        if (i === index || i === index + 1) continue;
        this.pages.delete(i);
        clearTimeout(entry.timeout);
        entry.abort.abort();
      }
    }
    request(i) {
      const old = this.pages.get(i);
      if (old) return old;
      const p = this.pack, ctx = this.ctx;
      const base = Math.max(0, i * SPAN - HANDLE);
      const end = Math.min(p.duration, (i + 1) * SPAN + HANDLE);
      const page = { index:i, base, abort:new AbortController() };
      this.pages.set(i, page);
      const reject = () => {
        if (this.pages.get(i) !== page) return;
        clearTimeout(page.timeout);
        this.pages.delete(i);
        page.abort.abort();
        if (this.armed) this.fail();
      };
      page.timeout = setTimeout(reject, 12000);
      const signal = page.abort.signal;
      Promise.resolve().then(() => {
        check(!signal.aborted);
        return this.read(p.base + i + '.bin', signal);
      }).then(bytes => decode(ctx, bytes, end - base, signal)).then(buffers => {
        if (this.pages.get(i) !== page) return;
        clearTimeout(page.timeout);
        page.buffers = buffers;
        this.sync();
      }).catch(reject);
      return page;
    }
    sync() {
      if (!this.armed) return;
      try { this.follow(); } catch (_) { this.fail(); }
    }
    follow() {
      const v = this.video, c = this.ctx, p = this.pack, t = v.currentTime;
      if (v.error || v.ended) { this.reset(); return; }
      if (v.playbackRate !== 1 || (Number.isFinite(v.duration) && Math.abs(v.duration-p.duration) > .5)) {
        this.fail(); return;
      }
      if (c.state !== 'running' && this.run) { this.fail(); return; }
      if (v.paused || this.hold || v.seeking || v.readyState < 3 || !Number.isFinite(t) ||
          t < 0 || t >= p.duration || (v.muted && !this.ownsMute)) {
        this.stop();
        this.status('saved', 'Live settings will resume with playback.');
        return;
      }
      if (this.ownsMute && !v.muted) { this.fail(); return; }
      const i = Math.floor(t / SPAN);
      this.retain(i);
      const page = this.request(i);
      const upcoming = (i + 1) * SPAN - t;
      const now = c.currentTime;
      if (this.run) {
        // Some devices report running after losing the audio output. Never
        // leave a progressing TV picture muted against a stopped audio clock.
        if (this.run.tick !== now) {
          this.run.tick = now; this.run.advanced = performance.now();
        } else if (performance.now() - this.run.advanced > 500) {
          this.fail(); return;
        }
        const error = Math.abs(t - (now - this.run.zero - this.run.delay));
        this.run.drift = error > .065 ? this.run.drift + 1 : 0;
        if (error > .15 || this.run.drift >= 3 || i >= this.run.next) this.stop();
      }
      // Never let a frozen video continue its accompaniment indefinitely.
      if (t !== this.last) { this.last = t; this.motion = now; }
      if (now - this.motion > .16) {
        this.stop(); this.status('saved', 'Waiting for video playback.'); return;
      }
      if (!page.buffers || c.state !== 'running') {
        this.status('loading', 'Preparing seven tracks on TV…'); return;
      }
      const next = i + 1 < p.pages && upcoming < LOOKAHEAD ? this.request(i + 1) : null;
      if (!this.run) {
        // The compressor has a 6 ms lookahead. Advance the buffer offset to
        // match the picture when the first sample reaches the TV speakers.
        const delay = .006 + Math.min(.18, (c.baseLatency || 0) + (c.outputLatency || 0));
        const start = now + .018, from = t + .018 + delay;
        if (from + .02 >= p.duration || (next && (upcoming < .25 && !next.buffers || from >= (i+1)*SPAN))) {
          this.status('loading', 'Aligning tracks to video…'); return;
        }
        const run = this.run = { zero:start-from, next:i+1, delay, sources:new Set(), drift:0,
          tick:now, advanced:performance.now() };
        this.ownsMute = true;
        v.muted = true;
        check(v.muted);
        this.schedule(run, page, from, true);
        this.status('live', 'Live on TV');
      }
      const run = this.run;
      if (next && run && run.next === next.index) {
        const time = run.zero + next.index * SPAN;
        if (time <= c.currentTime + .004) {
          this.stop(); this.status('loading', 'Realigning tracks to video…');
        } else if (next.buffers) {
          this.schedule(run, next, next.index * SPAN, false);
          run.next++;
        }
      }
    }
    schedule(run, page, from, first) {
      const c = this.ctx, when = run.zero + from;
      const boundary = (page.index + 1) * SPAN;
      const end = Math.min(boundary + OVERLAP, this.pack.duration);
      check(when >= c.currentTime && end > from);
      for (let i = 0; i < LANES; ++i) {
        const source = c.createBufferSource(), fade = c.createGain();
        source.buffer = page.buffers[i];
        source.connect(fade);
        fade.connect(this.faders[i]);
        if (!first) {
          fade.gain.setValueAtTime(0, when);
          fade.gain.linearRampToValueAtTime(1, when + Math.min(OVERLAP, end-from));
        }
        if (boundary < end) {
          fade.gain.setValueAtTime(1, run.zero + boundary);
          fade.gain.linearRampToValueAtTime(0, run.zero + end);
        }
        run.sources.add(source);
        source.onended = () => {
          source.disconnect(); fade.disconnect(); run.sources.delete(source);
        };
        source.start(when, from - page.base, end - from);
      }
    }
    stop() {
      if (this.run) {
        for (const src of this.run.sources) {
          src.disconnect();
          try { src.stop(); } catch (_) {}
        }
        this.run = null;
      }
      if (this.ownsMute) {
        this.ownsMute = false;
        this.video.muted = false;
      }
    }
    resetGraph() {
      clearTimeout(this.wake);
      clearInterval(this.timer);
      this.armed = this.hold = false;
      this.last = this.motion = undefined;
      this.stop();
      this.retain(-2);
      if (this.ctx) this.ctx.close().catch(() => {});
      this.ctx = this.master = this.faders = this.meter = null;
    }
    probe() {
      const c = this.ctx;
      if (!c) return null;
      let peak = 0;
      if (this.meter) {
        const data = new Float32Array(this.meter.fftSize);
        this.meter.getFloatTimeDomainData(data);
        for (let i = 0; i < data.length; ++i) peak = Math.max(peak, Math.abs(data[i]));
      }
      return { state: c.state, rate: c.sampleRate, peak, latency: (c.baseLatency || 0) + (c.outputLatency || 0) };
    }
    fail() {
      this.resetGraph();
      this.status('error', 'TV is using the saved mix. Move a fader to retry.');
    }
    reset(notify = true) {
      this.resetGraph();
      this.pack = null;
      if (notify) this.status('saved', 'TV is using the saved mix.');
    }
    dispose() {
      this.disposed = true;
      this.reset(false);
      events.forEach(e => this.video.removeEventListener(e, this.listen));
    }
  }
  window.JamTvMixer = JamTvMixer;
})();
