// The CAF media element remains the transport clock. A song whose seven tracks the
// phone offers plays from them from its first second: start() gets the first part
// ready and the element stays silent. Otherwise the element plays its own AAC track
// until the first fader move. Once the tracks have taken over they keep the song.
// The AAC track is the backup when the mixer can't go on.
(() => {
  'use strict';
  const LANES = 7, SPAN = 15, HANDLE = .2, OVERLAP = .060;
  const MAX = 16 << 20, LOOKAHEAD = 7, BLEND = .020;
  const BRIDGE = 2500, MISSES = 3, MOVED = .5, ALONE = 3;
  const REST = 10000, STRAIN = 20;
  const events = ['loadedmetadata', 'pause', 'playing', 'seeking', 'seeked', 'waiting', 'ended',
    'emptied', 'error', 'ratechange', 'volumechange'];
  function check(ok) { if (!ok) throw Error('TV mixer unavailable'); }
  const level = v => Number.isFinite(v) && v >= 0 && v <= 1.5;
  const semitones = v => Number.isInteger(v) && Math.abs(v) <= 6;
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
      this.cuts = 0; this.why = '';
      this.key = 0; this.keyState = '';
      this.listen = e => this.event(e.type);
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
      this.cuts = 0; this.why = '';
      this.status('saved', 'Move a fader to mix live on TV.');
      return true;
    }
    // Call before the song's media loads. The answer comes when the tracks can play from `at`,
    // or false: then the song has its own sound, as without tracks.
    start(pack, levels, master, at) {
      if (!this.configure(pack)) return Promise.resolve(false);
      const i = Math.floor((Number.isFinite(at) && at > 0 ? at : 0) / SPAN);
      if (at >= this.pack.duration || i >= this.pack.pages) return Promise.resolve(false);
      this.answer(false);
      const ready = new Promise(done => { this.waiting = done; });
      // The element still holds the previous song. Its events say nothing about this one.
      this.pending = i;
      this.owns = true;
      try { this.hush(true); } catch (_) { this.reset(false); return ready; }
      if (!this.set(levels, master)) this.reset(false);
      return ready;
    }
    answer(ok) {
      const done = this.waiting;
      this.waiting = null;
      if (done) done(ok);
    }
    // Silence the element's own sound, or give it back.
    hush(on) {
      if (on) { this.ownsMute = true; this.video.muted = true; check(this.video.muted); }
      else if (this.ownsMute) { this.ownsMute = false; this.video.muted = false; }
    }
    // Every time the sound had to start again within a song, with the reason. The phone shows it.
    cut(why) {
      ++this.cuts; this.why = why;
      this.report(this.state, this.note);
    }
    graph() {
      if (this.ctx && this.ctx.state !== 'closed') return;
      const c = this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = c.createGain();
      const limit = c.createDynamicsCompressor();
      limit.threshold.value = -2; limit.knee.value = 1; limit.ratio.value = 20;
      limit.attack.value = .002; limit.release.value = .11;
      this.master.connect(limit);
      limit.connect(c.destination);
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
        this.request(i, true);
      } catch (_) { this.resetGraph(true); }
    }
    // The key is heard within a fraction of a second, without a new source. The first change from the
    // original key loads the shifter; the song goes on in the original key until it is ready.
    tune(key) {
      if (key === this.key) return;
      this.key = key;
      clearTimeout(this.idleKey);
      if (this.tool) {
        if (key) this.tool.tune(key);
        // Kept for a moment: people try a key and come back.
        else this.idleKey = setTimeout(() => this.dropKey(), REST);
      }
      this.keyIs(!key ? '' : this.tool ? 'on' : this.slow ? 'slow' : 'loading');
      if (key && !this.tool && !this.slow) this.openKey();
    }
    keyIs(state) {
      if (state === this.keyState) return;
      this.keyState = state;
      this.report(this.state, this.note);
    }
    openKey() {
      if (this.opening) return;
      const c = this.ctx, turn = this.opening = {};
      const current = () => this.opening === turn && this.ctx === c;
      Promise.resolve().then(() => window.JamTvKey ? window.JamTvKey.open(c, this.master, this.light) : null).then(tool => {
        if (!current() || !this.key) { if (tool) tool.close(); if (current()) this.opening = null; return; }
        this.opening = null;
        if (!tool) { this.slow = true; this.keyIs('slow'); return; }
        this.tool = tool;
        tool.faders.forEach((f, i) => { f.gain.value = this.levels[i]; });
        tool.tune(this.key);
        this.strain = [];
        this.keyIs('on');
        this.sync();
      }).catch(() => {
        if (!current()) return;
        // Not loaded this time. The next key tries again; the shown key isn't what is heard.
        this.opening = null; this.key = 0; this.keyIs('failed');
      });
    }
    dropKey() {
      clearTimeout(this.idleKey);
      this.opening = null;
      if (this.tool) this.tool.close();
      this.tool = null;
    }
    // The sound fell behind again and again while it was shifted: less work, or the original key.
    strained(now) {
      this.strain = this.strain.filter(t => now - t < STRAIN).concat(now);
      if (this.strain.length < 3) return false;
      if (this.light || this.tool.kind === 'light') this.slow = true;
      this.light = true;
      return true;
    }
    set(levels, master, key = 0) {
      if (this.disposed || !this.pack || !Array.isArray(levels) || levels.length !== LANES ||
          !level(master) || !Array.from(levels).every(level) || !semitones(key)) return false;
      try {
        this.graph();
        const c = this.ctx, now = c.currentTime;
        this.volume = master * this.pack.gain;
        // The recording takes over at the same loudness when the tracks can't go on.
        this.video.volume = Math.min(1, master);
        this.levels = Array.from(levels);
        if (this.tool) this.tool.faders.forEach((f,i) => move(f.gain, levels[i], now));
        this.tune(key);
        if (this.armed) {
          this.faders.forEach((f,i) => move(f.gain, levels[i], now));
          move(this.master.gain, this.volume, now);
          return true;
        }
        // Set the first mix before connecting any sources. A zeroed lead
        // or master must be silent even in the very first audio block.
        // The graph stays open between songs: drop what the last one scheduled.
        this.faders.forEach((f,i) => { f.gain.cancelScheduledValues(0); f.gain.value = levels[i]; });
        this.master.gain.cancelScheduledValues(0);
        this.master.gain.value = this.volume;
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
      if (this.pending !== undefined) {
        if (name === 'volumechange') { this.keepQuiet(); return; }
        if (name !== 'loadedmetadata') return;
        this.pending = undefined;
      }
      if (name === 'ended' || name === 'emptied' || name === 'error') {
        this.reset(); return;
      }
      if (name === 'waiting' || name === 'seeking' || name === 'pause') {
        this.hold = true; this.held = this.video.currentTime;
        if (this.run && name === 'waiting') this.cut('waiting');
        this.stop();
        this.status('saved', 'Live settings will resume with playback.');
        return;
      }
      if (name === 'playing' || name === 'seeked') this.hold = false;
      if (name === 'volumechange' && !this.keepQuiet()) return;
      this.sync();
    }
    // Something else gave the element its sound back. Both at once would be heard.
    keepQuiet() {
      if (!this.ownsMute || this.video.muted) return true;
      if (this.owns && ++this.unmuted <= 5) { this.hush(true); return true; }
      this.fail('unmuted');
      return false;
    }
    retain(index) {
      for (const [i, entry] of this.pages) {
        if (i === index || i === index + 1) continue;
        this.pages.delete(i);
        clearTimeout(entry.timeout);
        entry.abort.abort();
        entry.bytes = entry.buffers = null;
      }
    }
    // A part is small as it arrives (about 1.7 MB) and 41 MB once decoded. `decoded` asks for the
    // second step too: only for the part that plays and, shortly before its turn, the next one.
    request(i, decoded) {
      const old = this.pages.get(i);
      if (old) { if (decoded) old.open(); return old; }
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
        if (!this.armed) return;
        // One lost part on a busy Wi-Fi is asked for again. The song goes on meanwhile.
        if (this.owns && ++this.missed < MISSES) { this.again = performance.now() + 400; return; }
        this.fail('missing');
      };
      page.timeout = setTimeout(reject, 12000);
      const signal = page.abort.signal;
      page.open = () => {
        page.wanted = true;
        const bytes = page.bytes;
        if (!bytes) return;
        page.bytes = null;
        page.timeout = setTimeout(reject, 12000);
        decode(ctx, bytes, end - base, signal).then(buffers => {
          if (this.pages.get(i) !== page) return;
          clearTimeout(page.timeout);
          page.buffers = buffers;
          this.missed = 0;
          this.sync();
        }).catch(reject);
      };
      page.wanted = !!decoded;
      Promise.resolve().then(() => {
        check(!signal.aborted);
        return this.read(p.base + i + '.bin', signal);
      }).then(bytes => {
        if (this.pages.get(i) !== page) return;
        clearTimeout(page.timeout);
        page.bytes = bytes;
        if (page.wanted) page.open();
      }).catch(reject);
      return page;
    }
    sync() {
      if (!this.armed) return;
      try { this.follow(); } catch (_) { this.fail(); }
    }
    follow() {
      const v = this.video, c = this.ctx, p = this.pack, t = v.currentTime;
      if (this.pending !== undefined) {
        const first = this.ask(this.pending, true);
        if (first && first.buffers && c.state === 'running') this.answer(true);
        return;
      }
      if (v.error || v.ended) { this.reset(); return; }
      if (v.playbackRate !== 1 || (Number.isFinite(v.duration) && Math.abs(v.duration-p.duration) > .5)) {
        this.fail('length'); return;
      }
      if (c.state !== 'running' && this.run) { this.fail('output'); return; }
      this.listenIn(v, t);
      if (v.paused || this.hold || v.seeking || v.readyState < 3 || !Number.isFinite(t) ||
          t < 0 || t >= p.duration || (v.muted && !this.ownsMute)) {
        this.stop();
        this.status('saved', 'Live settings will resume with playback.');
        return;
      }
      if (!this.keepQuiet()) return;
      const i = Math.floor(t / SPAN);
      this.retain(i);
      const page = this.ask(i, true) || {};
      const upcoming = (i + 1) * SPAN - t;
      const now = c.currentTime;
      let old = null;
      if (this.run) {
        // Some devices report running after losing the audio output. Never
        // leave a progressing TV picture muted against a stopped audio clock.
        if (this.run.tick !== now) {
          this.run.tick = now; this.run.advanced = performance.now();
        } else if (performance.now() - this.run.advanced > 500) {
          this.fail('output'); return;
        }
        const error = Math.abs(t - (now - this.run.zero - this.run.delay));
        this.run.drift = error > .15 ? this.run.drift + 2 : error > .065 ? this.run.drift + 1 : 0;
        if (i >= this.run.next) { this.stop(); this.cut('late'); }
        // Out of step: the same tracks start again at the right place, blended over the old ones.
        else if (this.run.drift >= 3) {
          old = this.run;
          if (old.wet && this.strained(now)) {
            const again = !this.slow;
            this.stop(); this.dropKey(); this.cut('key');
            this.keyIs(again ? 'loading' : 'slow');
            if (again) this.openKey();
            return;
          }
        }
        // To or from the original key: the shifter's own delay needs another alignment.
        else if (this.run.wet !== !!(this.key && this.tool)) old = this.run;
      }
      // Never let a frozen video continue its accompaniment indefinitely.
      if (t !== this.last) { this.last = t; this.motion = now; }
      if (now - this.motion > .16) {
        if (this.run) this.cut('frozen');
        this.stop(); this.status('saved', 'Waiting for video playback.'); return;
      }
      if (!page.buffers || c.state !== 'running') {
        this.status('loading', 'Preparing seven tracks on TV…');
        // A long wait with a moving picture: the song's own sound until the tracks are here.
        this.quiet = this.quiet || performance.now();
        if (this.ownsMute && performance.now() - this.quiet > BRIDGE) this.hush(false);
        return;
      }
      this.quiet = 0;
      const early = this.owns && this.run && now - this.run.began > 2;
      const next = i + 1 < p.pages && (early || upcoming < LOOKAHEAD) ?
        this.ask(i + 1, upcoming < LOOKAHEAD) : null;
      if (!this.run || old) {
        // The compressor has a 6 ms lookahead. Advance the buffer offset to
        // match the picture when the first sample reaches the TV speakers.
        const wet = !!(this.key && this.tool), before = !!(old && old.wet), turn = !!old && wet !== before;
        const shift = wet ? this.tool.latency : 0;
        const delay = shift + .006 + Math.min(.18, (c.baseLatency || 0) + (c.outputLatency || 0));
        // The shifter forgets the last sound first, on its own thread.
        const lead = wet && !before ? .06 : .018;
        const start = now + lead, from = t + lead + delay;
        if (from + .02 >= p.duration || (upcoming < LOOKAHEAD && i + 1 < p.pages &&
            (upcoming < .25 && !(next && next.buffers) || from >= (i+1)*SPAN))) {
          if (old) return;
          this.status('loading', 'Aligning tracks to video…'); return;
        }
        const run = this.run = { zero:start-from, next:i+1, delay, sources:new Set(), drift:0, wet,
          tick:now, advanced:performance.now(), began:now };
        if (wet && !before) { this.tool.clear(); this.tool.open(start + shift, old ? BLEND : .005); }
        if (before && !wet) this.tool.shut(start, BLEND);
        if (old) { this.fade(old, start + (wet && !before ? shift : 0)); if (!turn) this.cut('drift'); }
        else if (!this.ownsMute) {
          // The element's sound goes when the tracks reach the speakers, not before.
          run.mute = setTimeout(() => {
            if (this.run === run) try { this.hush(true); } catch (_) { this.fail('unmuted'); }
          }, (lead + delay) * 1000);
        }
        this.owns = true;
        this.schedule(run, page, from, !old, old ? BLEND : OVERLAP);
        this.status('live', 'Live on TV');
      }
      const run = this.run;
      if (next && run && run.next === next.index) {
        const time = run.zero + next.index * SPAN;
        if (time <= c.currentTime + .004) {
          this.stop(); this.cut('late'); this.status('loading', 'Realigning tracks to video…');
        } else if (next.buffers) {
          this.schedule(run, next, next.index * SPAN, false);
          run.next++;
        }
      }
    }
    // A part that isn't asked for yet. Not at once after a failure.
    ask(i, decoded) {
      if (!this.pages.has(i) && this.again && performance.now() < this.again) return null;
      return this.request(i, decoded);
    }
    // A moving picture must never stay without sound.
    listenIn(v, t) {
      // Some TVs say that the picture waits and never that it goes on. It moves: it goes on.
      if (this.hold && !v.paused && !v.seeking && Math.abs(t - this.held) > MOVED) this.hold = false;
      const mute = this.owns && this.ownsMute && !this.run && !v.paused && !v.seeking;
      if (!mute || this.since === undefined || t < this.since) this.since = mute ? t : undefined;
      else if (t - this.since > ALONE) {
        // Nothing got the tracks going: the song's own sound, until they play again.
        this.since = undefined;
        this.hush(false); this.cut('silent');
      }
    }
    schedule(run, page, from, first, blend = OVERLAP) {
      const c = this.ctx, when = run.zero + from;
      const boundary = (page.index + 1) * SPAN;
      const end = Math.min(boundary + OVERLAP, this.pack.duration);
      check(when >= c.currentTime && end > from);
      for (let i = 0; i < LANES; ++i) {
        const source = c.createBufferSource(), fade = c.createGain();
        source.buffer = page.buffers[i];
        source.connect(fade);
        fade.connect((run.wet ? this.tool.faders : this.faders)[i]);
        if (!first) {
          fade.gain.setValueAtTime(0, when);
          fade.gain.linearRampToValueAtTime(1, when + Math.min(blend, end-from));
        }
        if (boundary < end) {
          fade.gain.setValueAtTime(1, run.zero + boundary);
          fade.gain.linearRampToValueAtTime(0, run.zero + end);
        }
        source.fade = fade;
        run.sources.add(source);
        source.onended = () => {
          source.disconnect(); fade.disconnect(); run.sources.delete(source);
          // Let go of the part's 41 MB now, not when the nodes are cleaned up.
          source.buffer = null;
        };
        source.start(when, from - page.base, end - from);
      }
    }
    // The old alignment leaves while the new one comes in at `at`.
    fade(run, at) {
      clearTimeout(run.mute);
      for (const src of run.sources) {
        const gain = src.fade.gain, now = this.ctx.currentTime, value = gain.value;
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(value, now);
        gain.setValueAtTime(value, at);
        gain.linearRampToValueAtTime(0, at + BLEND);
        try { src.stop(at + BLEND + .005); } catch (_) {}
      }
    }
    // The tracks keep the song: the element stays silent while they stop for a moment.
    stop() {
      if (this.run) {
        clearTimeout(this.run.mute);
        for (const src of this.run.sources) {
          src.disconnect();
          try { src.stop(); } catch (_) {}
        }
        if (this.run.wet && this.tool) this.tool.shut(this.ctx.currentTime, .005);
        this.run = null;
        // The run's own mute may not have come yet.
        if (this.owns && !this.ownsMute) this.hush(true);
      }
      this.quiet = 0;
      if (!this.owns) this.hush(false);
    }
    resetGraph(close = false) {
      clearTimeout(this.wake);
      clearInterval(this.timer);
      this.armed = this.hold = this.owns = false;
      this.last = this.motion = this.pending = this.since = undefined;
      this.unmuted = this.missed = this.again = 0;
      this.stop();
      this.dropKey();
      this.key = 0; this.keyState = '';
      this.retain(-2);
      // One sound output for all songs. Only a failed one is replaced.
      if (this.ctx && close) {
        this.ctx.close().catch(() => {});
        this.ctx = this.master = this.faders = null;
      }
      this.answer(false);
    }
    fail(why = 'failed') {
      this.resetGraph(true);
      ++this.cuts; this.why = why;
      this.status('error', 'TV is using the saved mix. Move a fader to retry.');
    }
    reset(notify = true) {
      this.resetGraph();
      this.pack = null;
      if (notify) this.status('saved', 'TV is using the saved mix.');
    }
    // A song that plays its own sound gets the TV's sound output to itself.
    release() {
      this.pack = null;
      this.resetGraph(true);
      this.status('saved', 'TV is using the saved mix.');
    }
    dispose() {
      this.disposed = true;
      this.pack = null;
      this.resetGraph(true);
      events.forEach(e => this.video.removeEventListener(e, this.listen));
    }
  }
  window.JamTvMixer = JamTvMixer;
})();
