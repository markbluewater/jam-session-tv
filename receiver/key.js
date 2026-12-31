// Song key for the TV mixer. stretch.js is the phone's own shifter, byte for byte. It loads when a
// key is first chosen, so a song in its original key costs a TV nothing.
// Three lanes, as on the phone: band, voices in their natural color, drums only delayed.
// A TV that is too slow for that gets band and voices in one pass, or keeps the original key.
(() => {
  'use strict';
  const FILE = new URL('stretch.js', document.currentScript.src).href;
  const LANE = [1,1,2,0,0,0,0], BLOCK = 128, AVERAGE = .4, PEAK = .7;
  const timed = (job, ms) => {
    let timer;
    return Promise.race([job, new Promise((_, no) => { timer = setTimeout(() => no(Error('timeout')), ms); })])
      .finally(() => clearTimeout(timer));
  };
  let script;
  const loads = {};
  function engine() {
    if (window.createJamPitch) return Promise.resolve();
    script = script || new Promise((yes, no) => {
      const s = document.createElement('script');
      s.src = FILE; s.onload = yes;
      s.onerror = () => { script = null; s.remove(); no(Error('stretch')); };
      document.head.append(s);
    });
    return script;
  }
  // How much of its time this TV would need: measured on noise, in pieces as long as its sound
  // buffer, with the song playing meanwhile. One result for the life of the page.
  async function trial(ctx, split) {
    const name = split ? 'full' : 'light';
    if (loads[name]) return loads[name];
    const rate = ctx.sampleRate, shifter = await window.createJamPitch(rate, 2, split);
    const piece = Math.max(2, Math.round(Math.min(.04, Math.max(.005, ctx.baseLatency || .01)) * rate / BLOCK));
    const budget = piece * BLOCK / rate * 1000, count = Math.ceil(600 / budget), used = [];
    const noise = Array.from({length:6}, () => Float32Array.from({length:BLOCK}, () => Math.random() * .4 - .2));
    for (let i = 0; i < count; i++) {
      const from = performance.now();
      for (let n = 0; n < piece; n++) shifter.process(noise, 0, BLOCK);
      if (i * budget > 150) used.push((performance.now() - from) / budget);
      if (i % 4 === 3) await new Promise(done => setTimeout(done));
    }
    used.sort((a, b) => a - b);
    return loads[name] = { average:used.reduce((a, b) => a + b, 0) / used.length,
      peak:used[Math.floor(used.length * .9)] };
  }
  const fits = load => load.average <= AVERAGE && load.peak <= PEAK;
  class JamTvKey {
    // null: this TV is too slow. An error: it could not be loaded, and may be tried again.
    static async open(ctx, out, light) {
      if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return null;
      await timed(engine(), 8000);
      let split = !light, load = await trial(ctx, split);
      if (split && !fits(load)) { split = false; load = await trial(ctx, false); }
      if (!fits(load)) return null;
      await timed(ctx.audioWorklet.addModule(FILE), 8000);
      const node = new AudioWorkletNode(ctx, 'jam-practice-pitch', { numberOfInputs:1, numberOfOutputs:1,
        outputChannelCount:[2], channelCount:split ? 6 : 2, channelCountMode:'explicit',
        channelInterpretation:'discrete', processorOptions:{split} });
      try {
        const samples = await timed(new Promise((yes, no) => {
          node.port.onmessage = ({data}) => data && data.latency ? yes(data.latency) : no(Error('stretch'));
          node.onprocessorerror = () => no(Error('stretch'));
        }), 8000);
        if (!(samples > 0 && samples < ctx.sampleRate)) throw Error('stretch');
        return new JamTvKey(ctx, out, node, split, samples / ctx.sampleRate, load);
      } catch (error) {
        node.port.postMessage('dispose'); node.disconnect();
        throw error;
      }
    }
    constructor(ctx, out, node, split, latency, load) {
      this.ctx = ctx; this.node = node; this.latency = latency;
      this.kind = split ? 'full' : 'light'; this.load = load.average;
      this.gate = ctx.createGain(); this.gate.gain.value = 0;
      this.gate.connect(out);
      node.connect(this.gate);
      this.parts = [node, this.gate];
      const stereo = () => {
        const g = ctx.createGain(); g.channelCount = 2; g.channelCountMode = 'explicit';
        this.parts.push(g); return g;
      };
      let lanes;
      if (split) {
        const merge = ctx.createChannelMerger(6);
        merge.connect(node); this.parts.push(merge);
        lanes = [0,1,2].map(lane => {
          const pair = stereo(), sides = ctx.createChannelSplitter(2);
          pair.connect(sides); this.parts.push(sides);
          sides.connect(merge, 0, lane * 2); sides.connect(merge, 1, lane * 2 + 1);
          return pair;
        });
      } else {
        const all = stereo(), drums = stereo(), wait = ctx.createDelay(1);
        all.connect(node);
        wait.delayTime.value = latency;
        drums.connect(wait); wait.connect(this.gate); this.parts.push(wait);
        lanes = [all, all, drums];
      }
      this.faders = LANE.map(lane => { const f = ctx.createGain(); f.connect(lanes[lane]); this.parts.push(f); return f; });
    }
    tune(key) { this.node.port.postMessage(key); }
    // Forget what is still inside. Only while the gate is closed.
    clear() { this.node.port.postMessage('reset'); }
    open(at, length) { this.ramp(0, 1, at, length); }
    shut(at, length) { this.ramp(1, 0, at, length); }
    ramp(from, to, at, length) {
      const g = this.gate.gain;
      g.cancelScheduledValues(0);
      g.setValueAtTime(from, at);
      g.linearRampToValueAtTime(to, at + length);
      if (from === 0) g.setValueAtTime(0, this.ctx.currentTime);
    }
    close() {
      this.node.onprocessorerror = null;
      this.node.port.postMessage('dispose');
      this.parts.forEach(n => n.disconnect());
    }
  }
  window.JamTvKey = JamTvKey;
})();
