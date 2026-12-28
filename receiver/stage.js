/* The receiver supplies playback time in seconds. No second clock or timers. */
(function () {
  'use strict';

  function el(parent, name, value) {
    const node = document.createElement('div');
    node.className = 'jam-' + name;
    if (value) node.textContent = value;
    parent.appendChild(node);
    return node;
  }

  function clean(s) {
    return typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : '';
  }

  // A duet marks each line with its singer: 1 or 2, or 3 for both. The two names ride on the first line.
  const singer = cue => cue.s === 1 || cue.s === 2 || cue.s === 3 ? cue.s : 0;
  function names(input) {
    const given = input[0] && input[0].voices;
    const fair = Array.isArray(given) && given.length === 2 && given.every(n => clean(n));
    return fair ? given.map(n => clean(n).slice(0, 40)) : ['Singer 1', 'Singer 2'];
  }
  function tint(node, cue, voices) {
    const s = cue ? cue.s : 0;
    if (s) {
      node.dataset.s = s;
      node.dataset.who = s === 3 ? 'Both' : voices[s - 1];
    } else {
      delete node.dataset.s;
      delete node.dataset.who;
    }
  }

  function prepare(input) {
    if (!Array.isArray(input)) return [];
    const cues = [];
    cues.voices = names(input);
    for (const cue of input) {
      if (!cue || !Number.isFinite(cue.t)) continue;
      const text = clean(cue.text);
      if (!text) continue;
      const words = Array.isArray(cue.words) ? cue.words : [];
      // An edited line may still have its previous word map. Keep every
      // character and fall back to line timing when that map no longer fits.
      const timed = words.length && words.every((w, i) =>
        w && clean(w.text) && Number.isFinite(w.t) && (!i || w.t >= words[i - 1].t)) &&
        words.map(w => clean(w.text)).join(' ') === text;
      cues.push({ t: cue.t, text, words: timed ? words : [], s: singer(cue) });
    }
    return cues.sort((a, b) => a.t - b.t);
  }

  // Both forward playback and jumps back land on the right cue immediately.
  function lastStarted(list, time) {
    let a = 0, b = list.length;
    while (a < b) {
      const k = (a + b) >>> 1;
      if (list[k].t <= time) a = k + 1;
      else b = k;
    }
    return a - 1;
  }

  // Lay out only on a new line, font load or display resize. Keep the baseline
  // stable, leaving space for two rows each of current and upcoming text.
  function fit(node, maxHeight, rows) {
    if (!node.textContent || !node.clientWidth) return;
    node.style.fontSize = '';
    const font = getComputedStyle(node);
    const size = parseFloat(font.fontSize);
    const leading = parseFloat(font.lineHeight) / size;
    const limit = Math.min(maxHeight, rows * leading * size);
    const fits = () => node.scrollHeight <= limit + 1 && node.scrollWidth <= node.clientWidth + 1;
    if (fits()) return;
    let lo = 1, hi = size;
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      node.style.fontSize = mid + 'px';
      if (fits()) lo = mid;
      else hi = mid;
    }
    node.style.fontSize = lo + 'px';
  }

  class JamStage {
    constructor(root) {
      root.textContent = '';
      this.root = root;
      root.classList.add('jam-stage');
      const brand = el(root, 'brand');
      const mark = el(brand, 'mark');
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', 'JAM');
      el(brand, 'session', 'Session');
      this.track = el(root, 'track');
      this.title = el(this.track, 'title');
      this.artist = el(this.track, 'artist');
      this.verse = el(root, 'verse');
      this.line = el(this.verse, 'line');
      this.next = el(this.verse, 'next');
      this.count = el(this.verse, 'count');
      [this.title, this.artist, this.line, this.next].forEach(n => n.dir = 'auto');
      this.clear();
      const reflow = () => this.fit();
      window.addEventListener('resize', reflow);
      if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', reflow);
    }

    clear() {
      this.mode = 'idle';
      this.cues = [];
      this.root.dataset.mode = 'idle';
      this.root.dataset.view = 'idle';
      this.title.textContent = this.artist.textContent = '';
      this.erase();
    }

    erase() {
      this.line.textContent = this.next.textContent = this.count.textContent = '';
      this.line.classList.toggle('lit', false);
      tint(this.line);
      tint(this.next);
      this.index = -1;
      this.word = -1;
      this.inSeconds = 0;
    }

    set(song) {
      this.clear();
      if (!song) return;
      const mode = ['both', 'lyrics', 'video', 'audio'].includes(song.mode) ? song.mode : 'lyrics';
      this.mode = mode;
      this.root.dataset.mode = mode;
      if (mode === 'video') return;
      this.title.textContent = clean(song.title) || 'JAM Session';
      this.artist.textContent = clean(song.artist);
      if (mode !== 'audio') this.cues = prepare(song.cues);
      this.paint(0);
    }

    fit() {
      const h = this.root.clientHeight;
      if (!h) return;
      if (this.root.dataset.view === 'track') {
        fit(this.title, h * 0.39, 3);
        fit(this.artist, h * 0.13, 2);
      } else if (this.root.dataset.view === 'sing') {
        const video = this.mode === 'both';
        // A singer's name above the line takes a little over half a row.
        fit(this.line, h * (video ? 0.21 : 0.28), this.line.dataset.who ? 2.6 : 2);
        fit(this.next, h * (video ? 0.102 : 0.18), 2);
      }
    }

    paint(seconds) {
      if (this.mode === 'idle' || this.mode === 'video' || !Number.isFinite(seconds)) return;
      const t = Math.max(seconds, 0);
      const i = lastStarted(this.cues, t);
      const current = this.cues[i], next = this.cues[i + 1];
      const end = !current ? -Infinity : current.words.length ?
        current.words[current.words.length - 1].t : current.t + 4;
      // Follow Mobile's break and count-in thresholds. Never extrapolate
      // timings while paused or guess word times for plain LRC lines.
      const gap = !current || ((!next || next.t - end > 6) && t > end + 2.4);
      if (gap && (!next || next.t - t > 4)) {
        const view = this.mode === 'both' ? 'clean' : 'track';
        if (this.root.dataset.view !== view) {
          this.erase();
          this.root.dataset.view = view;
          this.fit();
        }
        return;
      }

      const index = gap ? i + 1 : i;
      const cue = this.cues[index];
      const countdown = gap ? Math.ceil(next.t - t) : 0;
      if (index !== this.index || gap !== (this.inSeconds > 0)) {
        this.erase();
        this.root.dataset.view = 'sing';
        this.index = index;
        if (cue.words.length) {
          const line = document.createDocumentFragment();
          cue.words.forEach((w, k) => {
            if (k) line.appendChild(document.createTextNode(' '));
            const part = document.createElement('span');
            part.textContent = clean(w.text);
            line.appendChild(part);
          });
          this.line.appendChild(line);
        } else {
          this.line.textContent = cue.text;
        }
        this.line.classList.toggle('lit', !gap && !cue.words.length);
        tint(this.line, cue, this.cues.voices);
        if (!gap && next) {
          this.next.textContent = next.text;
          tint(this.next, next, this.cues.voices);
        }
        this.fit();
      }
      if (countdown !== this.inSeconds) {
        this.count.textContent = countdown ? 'In ' + countdown + '…' : '';
        this.inSeconds = countdown;
      }
      const word = gap ? -1 : lastStarted(cue.words, t);
      if (word !== this.word) {
        const parts = this.line.children;
        for (let k = 0; k < parts.length; k++) {
          parts[k].classList.toggle('lit', k <= word);
          parts[k].classList.toggle('active', k === word);
        }
        this.word = word;
      }
    }
  }

  window.JamStage = JamStage;
})();
