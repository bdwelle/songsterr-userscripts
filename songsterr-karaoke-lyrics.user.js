// ==UserScript==
// @name         Songsterr Karaoke Lyrics
// @namespace    bowen.songsterr.lyrics
// @version      1.3
// @description  Karaoke-style synced lyrics for Songsterr: in a strip at the top, and (for tabs with a vocal melody track) under the tab, each word on the note it's sung on. Timed to the original (YouTube) audio; lyrics from LRCLIB (lrclib.net).
// @match        https://www.songsterr.com/*
// @homepageURL  https://github.com/bdwelle/songsterr-userscripts
// @updateURL    https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-karaoke-lyrics.user.js
// @downloadURL  https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-karaoke-lyrics.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/*
 * Songsterr has no lyrics for many songs, so this fetches timestamped lyrics
 * from LRCLIB (lrclib.net, a free public lyrics database) and shows the
 * previous, current and next line in a strip at the top of the page. The
 * current line fills in green as it's sung.
 *
 * Timing comes from the YouTube player Songsterr uses for "ORIG." audio, so
 * switch to ORIG. for the lyrics to follow along (the synth audio has no clock
 * this script can read). Slowed-down playback is handled.
 *
 *   − / +   nudge the lyrics earlier / later (remembered per song)
 *   ×       hide the strip; Alt+L (Option+L) shows/hides it
 *
 * For tabs that include the vocal melody as its own track, the words are also
 * written under the tab, each on the vocal note it's sung on, and turn green
 * as they're sung. See "Lyrics under the tab" below for how. Alt+K (Option+K)
 * shows/hides them.
 *
 * Works alongside the "Songsterr Tab-Only Zoom" script: the strip stays the
 * same size when you use browser zoom.
 */
(function () {
  'use strict';

  // Browser zoom level, so the strip can stay a constant size.
  const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
  function browserZoom() {
    const raw = window.outerWidth / window.innerWidth;
    if (!isFinite(raw) || raw <= 0) return 1;
    let best = 1;
    for (const s of STEPS) if (Math.abs(s - raw) < Math.abs(best - raw)) best = s;
    return best;
  }
  let zoom = browserZoom();
  window.addEventListener('resize', () => { zoom = browserZoom(); });

  const LYRICS_STEP = 0.25;   // seconds per − / + click

  // Playback clock from the YouTube player's own status messages.
  const yt = { t: 0, at: 0, rate: 1, state: -1, dur: 0, seen: false };
  function ytNow() {
    return yt.state === 1 ? yt.t + ((performance.now() - yt.at) / 1000) * yt.rate : yt.t;
  }
  window.addEventListener('message', (e) => {
    if (!/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return;
    let d = e.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) { return; } }
    const info = d && d.info;
    if (!info || typeof info !== 'object') return;
    yt.seen = true;
    const now = performance.now();
    if (typeof info.playerState === 'number' && info.playerState !== yt.state) {
      yt.t = ytNow(); yt.at = now; yt.state = info.playerState;
    }
    if (typeof info.currentTime === 'number') { yt.t = info.currentTime; yt.at = now; }
    if (typeof info.playbackRate === 'number' && info.playbackRate > 0) { yt.t = ytNow(); yt.at = now; yt.rate = info.playbackRate; }
    if (typeof info.duration === 'number' && info.duration > 0) yt.dur = info.duration;
  });

  // Lyrics for the song on the page.
  const lyr = { key: null, candidates: [], lines: [], chosenFor: 0, status: '' };

  function songOnPage() {
    const t = document.getElementById('song-ttl')?.textContent.trim();
    const a = document.getElementById('song-artist')?.textContent.trim();
    return t && a ? { title: t, artist: a } : null;
  }

  function parseLrc(text) {
    const out = [];
    for (const raw of text.split('\n')) {
      const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      if (!stamps.length) continue;
      const words = raw.replace(/\[[^\]]*\]/g, '').trim();
      for (const s of stamps) out.push({ t: +s[1] * 60 + +s[2], text: words });
    }
    return out.sort((x, y) => x.t - y.t);
  }

  async function search(title, artist) {
    const u = 'https://lrclib.net/api/search?track_name=' + encodeURIComponent(title) +
      '&artist_name=' + encodeURIComponent(artist);
    const r = await fetch(u);
    if (!r.ok) return [];
    return (await r.json()).filter((x) => x.syncedLyrics);
  }

  async function loadLyrics(song) {
    const key = song.artist + ' — ' + song.title;
    lyr.key = key; lyr.candidates = []; lyr.lines = []; lyr.chosenFor = 0;
    lyr.status = 'Looking up lyrics…';
    try {
      let c = await search(song.title, song.artist);
      // Retry without "(2016 Remaster)"-style suffixes.
      const bare = song.title.replace(/\s*[([].*?[)\]]\s*/g, ' ').trim();
      if (!c.length && bare !== song.title) c = await search(bare, song.artist);
      if (lyr.key !== key) return;   // user moved to another song meanwhile
      lyr.candidates = c;
      lyr.status = c.length ? '' : 'No synced lyrics found on LRCLIB for this song';
      pickCandidate();
    } catch (_) {
      if (lyr.key === key) lyr.status = 'Couldn’t reach LRCLIB for lyrics';
    }
  }

  // Prefer the version whose length matches the YouTube audio.
  function pickCandidate() {
    if (!lyr.candidates.length) return;
    const dur = yt.dur || 0;
    if (lyr.lines.length && lyr.chosenFor === dur) return;
    let best = lyr.candidates[0];
    if (dur) {
      for (const c of lyr.candidates) {
        if (Math.abs((c.duration || 0) - dur) < Math.abs((best.duration || 0) - dur)) best = c;
      }
    }
    lyr.lines = parseLrc(best.syncedLyrics);
    lyr.chosenFor = dur;
  }

  function offsetKey() { return 'tzLyricsOffset:' + lyr.key; }
  function getOffset() { return parseFloat(localStorage.getItem(offsetKey())) || 0; }
  function setOffset(v) { localStorage.setItem(offsetKey(), String(Math.round(v * 100) / 100)); }

  // The strip.
  let strip = null, elPrev, elCur, elNext, elMsg, elOff;
  let hidden = localStorage.getItem('tzLyricsHidden') === '1';

  function buildStrip() {
    const css = document.createElement('style');
    css.textContent = `
      #tz-lyrics { position: fixed; top: 6px; left: 50%; z-index: 2147483646;
        transform-origin: 50% 0; max-width: 86vw; min-width: 320px;
        background: rgba(20,20,24,.82); color: #fff; border-radius: 12px;
        padding: 6px 64px 6px 16px; font: 15px/1.3 system-ui, sans-serif; text-align: center;
        box-shadow: 0 4px 16px rgba(0,0,0,.25); pointer-events: auto; }
      #tz-lyrics .tz-prev, #tz-lyrics .tz-next { opacity: .45; font-size: 13px;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-height: 1.3em; }
      #tz-lyrics .tz-cur { font-size: 21px; font-weight: 700; min-height: 1.3em;
        -webkit-background-clip: text; background-clip: text; color: transparent; }
      #tz-lyrics .tz-msg { font-size: 13px; opacity: .8; }
      #tz-lyrics .tz-ctl { position: absolute; right: 6px; top: 6px; display: flex;
        flex-direction: column; align-items: center; gap: 2px; font-size: 11px; opacity: .7; }
      #tz-lyrics .tz-ctl:hover { opacity: 1; }
      #tz-lyrics .tz-ctl div { display: flex; gap: 3px; }
      #tz-lyrics button { all: unset; cursor: pointer; background: rgba(255,255,255,.15);
        border-radius: 4px; width: 20px; height: 18px; text-align: center; line-height: 18px; }
      #tz-lyrics button:hover { background: rgba(255,255,255,.3); }`;
    document.head.appendChild(css);

    strip = document.createElement('div');
    strip.id = 'tz-lyrics';
    strip.innerHTML = `<div class="tz-prev"></div><div class="tz-cur"></div><div class="tz-next"></div>
      <div class="tz-msg"></div>
      <div class="tz-ctl"><div><button data-a="minus" title="Lyrics earlier">−</button>
      <button data-a="plus" title="Lyrics later">+</button>
      <button data-a="hide" title="Hide lyrics (Alt+L)">×</button></div><span class="tz-off"></span></div>`;
    [elPrev, elCur, elNext, elMsg, elOff] =
      ['.tz-prev', '.tz-cur', '.tz-next', '.tz-msg', '.tz-off'].map((s) => strip.querySelector(s));
    strip.addEventListener('click', (e) => {
      const a = e.target.dataset && e.target.dataset.a;
      if (a === 'minus') setOffset(getOffset() - LYRICS_STEP);
      else if (a === 'plus') setOffset(getOffset() + LYRICS_STEP);
      else if (a === 'hide') toggleHidden();
      e.stopPropagation();
    });
    document.body.appendChild(strip);
  }

  function toggleHidden() {
    hidden = !hidden;
    localStorage.setItem('tzLyricsHidden', hidden ? '1' : '0');
  }
  window.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyL') { toggleHidden(); e.preventDefault(); e.stopPropagation(); }
  }, true);

  function setText(el, s) { if (el.textContent !== s) el.textContent = s; }

  function renderLyrics() {
    const song = songOnPage();
    if (!song) { if (strip) strip.style.display = 'none'; return; }
    if (!strip) buildStrip();
    const key = song.artist + ' — ' + song.title;
    if (key !== lyr.key) loadLyrics(song);
    if (yt.dur && lyr.chosenFor !== yt.dur) pickCandidate();

    strip.style.display = hidden ? 'none' : '';
    strip.style.transform = `translateX(-50%) scale(${1 / zoom})`;
    if (hidden) return;

    const off = getOffset();
    setText(elOff, off ? (off > 0 ? '+' : '') + off.toFixed(2) + 's' : '');

    let msg = lyr.status;
    if (!msg && !lyr.lines.length) msg = 'Looking up lyrics…';
    if (!msg && !yt.seen) msg = 'Lyrics follow the original audio: switch to ORIG. and press play';
    setText(elMsg, msg);
    elMsg.style.display = msg ? '' : 'none';
    if (msg && !lyr.lines.length) { setText(elPrev, ''); setText(elCur, ''); setText(elNext, ''); return; }

    const t = ytNow() - off;
    const L = lyr.lines;
    let i = -1;
    for (let k = 0; k < L.length && L[k].t <= t; k++) i = k;
    const cur = i >= 0 ? L[i] : null;
    setText(elPrev, i > 0 ? L[i - 1].text : '');
    setText(elCur, cur ? (cur.text || '♪') : '');
    setText(elNext, i + 1 < L.length ? L[i + 1].text || '♪' : '');

    // Karaoke fill across the current line until the next one starts.
    let p = 0;
    if (cur) {
      const end = i + 1 < L.length ? L[i + 1].t : cur.t + 4;
      p = Math.max(0, Math.min(1, (t - cur.t) / Math.max(0.5, end - cur.t)));
    }
    const pct = (p * 100).toFixed(1) + '%';
    elCur.style.backgroundImage = `linear-gradient(90deg, #4ade80 ${pct}, #ffffff ${pct})`;
  }

  // ---- Lyrics under the tab, on the vocal track's notes ------------------
  // Only for tabs that include the vocal melody as its own track. Each sung
  // syllable is a note in that track, so instead of guessing where words fall
  // we put them on those notes:
  //   1. Songsterr's bar timings for the YouTube video give each vocal note a
  //      time; each lyric line takes the notes between its timestamp and the
  //      next line's.
  //   2. The line's syllables go onto those notes in order; each word is
  //      written under the note of its first syllable. If the syllable count
  //      and note count differ (the syllable count is a guess from spelling),
  //      it fills from the start of the line, so only the last word or two
  //      can be off by a note.
  //   3. The note's rhythmic position is placed against the drawn bass beats
  //      in that bar (Songsterr doesn't space beats evenly), so each word
  //      sits under the bass note played at the same moment.
  // Words turn green as they're sung. Alt+K (Option+K) shows/hides them.
  // Assumes bars are played in written order (no repeat signs).
  const inl = { key: null, status: '', tracks: null, points: null, vocal: -1 };
  let inlineHidden = localStorage.getItem('tzVocalLyricsHidden') === '1';

  window.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyK') {
      inlineHidden = !inlineHidden;
      localStorage.setItem('tzVocalLyricsHidden', inlineHidden ? '1' : '0');
      e.preventDefault(); e.stopPropagation();   // keep Songsterr's own K (transpose) out of it
    }
  }, true);

  function resourceUrls(re) {
    return performance.getEntriesByType('resource').map((e) => e.name.split('?')[0]).filter((u) => re.test(u));
  }

  // Load all of this revision's track files and its video bar timings.
  async function loadTabData(trackBase, pointsUrl) {
    const key = trackBase + '|' + pointsUrl;
    inl.key = key; inl.tracks = null; inl.points = null; inl.vocal = -1;
    try {
      const tracks = [];
      for (let i = 0; i < 32; i++) {
        const r = await fetch(trackBase + i + '.json');
        if (!r.ok) break;
        tracks.push(await r.json());
      }
      const pts = await (await fetch(pointsUrl)).json();
      if (inl.key !== key) return;
      inl.tracks = tracks;
      inl.points = (Array.isArray(pts) ? pts : [pts]).filter((v) => Array.isArray(v.points) && v.points.length > 1);
      // The vocal melody track: named or described as vocals/voice, with notes.
      inl.vocal = tracks.findIndex((t) => /vocal|voice|voz|chant/i.test((t.name || '') + ' ' + (t.instrument || '')) &&
        t.measures.some((m) => m.voices?.[0]?.beats?.some((b) => !b.rest && b.notes?.some((n) => !n.rest))));
    } catch (_) { /* no inline lyrics */ }
  }

  function currentVideoId() {
    for (const f of document.querySelectorAll('iframe')) {
      const m = (f.src || '').match(/youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,})/);
      if (m) return m[1];
    }
    return null;
  }
  // Bar start times for the video in use (or Songsterr's main video).
  function barTimes() {
    if (!inl.points || !inl.points.length) return null;
    const id = currentVideoId();
    const v = (id && inl.points.find((x) => x.videoId === id)) ||
      inl.points.find((x) => !x.feature) || inl.points[0];
    return v.points.map(Number);
  }

  const tupletFactor = (n) => (n ? Math.pow(2, Math.floor(Math.log2(n))) / n : 1);
  const beatLen = (b) => (b.duration[0] / b.duration[1]) * tupletFactor(b.tuplet);
  const isSounding = (b) => !b.rest && b.notes && b.notes.some((n) => !n.rest);

  // Onsets of notes in a measure, as fractions of the measure.
  function onsets(measure, { skipTies } = {}) {
    const beats = measure?.voices?.[0]?.beats || [];
    const len = beats.reduce((a, b) => a + beatLen(b), 0) || 1;
    const out = [];
    let t = 0;
    for (const b of beats) {
      if (isSounding(b) && !(skipTies && b.notes.every((n) => n.tie))) out.push(t / len);
      t += beatLen(b);
    }
    return out;
  }

  // Rough English syllable count, for matching words to notes.
  function syllables(word) {
    let w = word.toLowerCase().replace(/[^a-z']/g, '').replace(/'/g, '');
    if (!w) return 0;
    if (w.length <= 3) return 1;
    w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
    const m = w.match(/[aeiouy]{1,2}/g);
    return Math.max(1, m ? m.length : 1);
  }

  // Every lyric word -> the vocal note it starts on: { bar, frac, time }.
  let placedCache = { sig: '', words: [] };
  function placeWords(P, off) {
    const L = lyr.lines;
    const sig = inl.key + '|' + lyr.key + '|' + L.length + '|' + off + '|' + P[0] + '|' + P.length;
    if (placedCache.sig === sig) return placedCache.words;
    const vocal = inl.tracks[inl.vocal];
    const notes = [];
    vocal.measures.forEach((m, i) => {
      if (i >= P.length) return;
      const span = (i + 1 < P.length ? P[i + 1] : P[i] + (P[i] - P[i - 1] || 2)) - P[i];
      for (const f of onsets(m, { skipTies: true })) notes.push({ bar: i + 1, frac: f, time: P[i] + f * span });
    });
    const words = [];
    const lead = 0.25;   // lyric timestamps tend to come just before the sung note
    for (let i = 0; i < L.length; i++) {
      if (!L[i].text) continue;
      const t0 = L[i].t + off - lead;
      const t1 = (i + 1 < L.length ? L[i + 1].t : L[i].t + 8) + off - lead;
      const ln = notes.filter((n) => n.time >= t0 && n.time < t1);
      if (!ln.length) continue;
      let s = 0;
      for (const w of L[i].text.split(/\s+/).filter(Boolean)) {
        const note = ln[Math.min(s, ln.length - 1)];
        words.push({ word: w, line: i, bar: note.bar, frac: note.frac, time: note.time });
        s += syllables(w) || 1;
      }
    }
    placedCache = { sig, words };
    return words;
  }

  const inlineCss = document.createElement('style');
  inlineCss.textContent = `
    .tz-inl-wrap { padding-bottom: var(--tz-inl-pad, 1.6em) !important; }
    .tz-inl { position: absolute; left: 0; right: 0; bottom: 0; height: var(--tz-inl-pad, 1.6em);
      pointer-events: none; }
    .tz-inl span { position: absolute; bottom: .25em; white-space: nowrap;
      font: 600 1em/1.2 system-ui, sans-serif; color: #8a8a8a; transition: color .1s; }
    .tz-inl span.tz-on { color: #16a34a; }
    html.tz-inl-hidden .tz-inl { display: none; }
    html.tz-inl-hidden .tz-inl-wrap { padding-bottom: 0 !important; }`;
  (document.head || document.documentElement).appendChild(inlineCss);

  let inlineWords = [];   // { el, time, line } for highlighting
  let lastInlineBuild = 0;

  // Where each bass beat in a bar is drawn, from the stems in the rhythm notation.
  function beatAnchors(svg, bars, shown) {
    const paths = [...svg.querySelectorAll('path[class*="voice"]')].map((p) => {
      const ms = [...(p.getAttribute('d') || '').matchAll(/M\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);
      if (!ms.length) return [];
      const minY = Math.min(...ms.map((m) => m[1]));
      return [...new Set(ms.filter((m) => Math.abs(m[1] - minY) < 0.6).map((m) => Math.round(m[0] * 2) / 2))].sort((a, b) => a - b);
    });
    const out = new Map();
    bars.forEach((b, k) => {
      const x1 = k + 1 < bars.length ? bars[k + 1].x : Infinity;
      const ons = onsets(shown?.measures?.[b.n - 1]);
      for (const xs of paths) {
        const inBar = xs.filter((x) => x >= b.x && x < x1);
        if (inBar.length && inBar.length === ons.length) {
          out.set(b.n, ons.map((f, i) => ({ f, x: inBar[i] })));
          break;
        }
      }
    });
    return out;
  }

  function xForFrac(anchors, f, barX, barEnd) {
    const pad = 43;   // Songsterr's gap between a bar line and its first beat
    const a = anchors && anchors.length ? anchors : [{ f: 0, x: barX + pad }];
    const pts = [...(a[0].f > 0 ? [{ f: 0, x: Math.min(a[0].x, barX + pad) }] : []), ...a, { f: 1, x: barEnd }];
    for (let i = 0; i + 1 < pts.length; i++) {
      if (f <= pts[i + 1].f) {
        const s = (f - pts[i].f) / Math.max(1e-6, pts[i + 1].f - pts[i].f);
        return pts[i].x + s * (pts[i + 1].x - pts[i].x);
      }
    }
    return barEnd;
  }

  function buildInline() {
    const tab = document.getElementById('tablature');
    document.documentElement.classList.toggle('tz-inl-hidden', inlineHidden);
    inlineWords = [];
    if (!tab || inlineHidden || !lyr.lines.length || !inl.tracks || inl.vocal < 0) return;
    const P = barTimes();
    if (!P) return;
    const off = getOffset();
    const words = placeWords(P, off);
    if (!words.length) return;
    const byBar = new Map();
    for (const w of words) { if (!byBar.has(w.bar)) byBar.set(w.bar, []); byBar.get(w.bar).push(w); }

    for (const svg of tab.querySelectorAll('svg[class*="multiTrackLineGroup"]')) {
      const wrap = svg.parentElement;
      const r = svg.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const vb = svg.viewBox && svg.viewBox.baseVal;
      const scale = vb && vb.width ? r.width / vb.width : 1;
      const vbx = vb ? vb.x : 0, vbw = vb && vb.width ? vb.width : r.width;
      const bars = [...svg.querySelectorAll('text[class*="number"]')]
        .map((n) => ({ n: +n.textContent, x: +n.getAttribute('x') }))
        .filter((b) => b.n > 0).sort((a, b) => a.x - b.x);
      if (!bars.length) continue;
      // Which track this line shows (normally the bass), via Songsterr's part id.
      const partId = svg.querySelector('[data-part-id]')?.getAttribute('data-part-id');
      const sig = placedCache.sig + '|' + bars.map((b) => b.n).join(',') + '|' + Math.round(r.width) + '|' + partId;
      let layer = wrap.querySelector(':scope > .tz-inl');
      if (layer && layer.dataset.sig === sig) {
        for (const s of layer.children) inlineWords.push({ el: s, time: +s.dataset.time, line: +s.dataset.line });
        continue;
      }
      wrap.classList.add('tz-inl-wrap');
      if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
      if (!layer) { layer = document.createElement('div'); layer.className = 'tz-inl'; wrap.appendChild(layer); }
      layer.dataset.sig = sig;
      layer.textContent = '';
      layer.style.fontSize = (12 * scale).toFixed(1) + 'px';
      wrap.style.setProperty('--tz-inl-pad', (1.7 * 12 * scale).toFixed(1) + 'px');

      // The track being shown (normally the bass) tells us where beats are drawn.
      const shown = partId != null ? inl.tracks.find((t) => String(t.partId) === partId) : null;
      const anchors = shown ? beatAnchors(svg, bars, shown) : new Map();
      let prevEnd = -Infinity;
      bars.forEach((b, k) => {
        const barEnd = k + 1 < bars.length ? bars[k + 1].x : vbx + vbw - 4;
        for (const w of byBar.get(b.n) || []) {
          const xv = xForFrac(anchors.get(b.n), w.frac, b.x, barEnd);
          const s = document.createElement('span');
          s.textContent = w.word;
          s.dataset.time = w.time;
          s.dataset.line = w.line;
          s.title = lyr.lines[w.line].text;
          layer.appendChild(s);
          // Keep words readable: if one would overlap the previous, nudge it right.
          const px = Math.max((xv - vbx) * scale, prevEnd + 3 * scale);
          s.style.left = px.toFixed(1) + 'px';
          prevEnd = px + s.offsetWidth;
          inlineWords.push({ el: s, time: w.time, line: w.line });
        }
      });
    }
  }

  // Words of the line being sung turn green as each is reached.
  function highlightInline() {
    if (!inlineWords.length) return;
    const now = ytNow();
    const playing = yt.state === 1 || yt.t > 0;
    const t = now - getOffset();
    let line = -1;
    for (let k = 0; k < lyr.lines.length && lyr.lines[k].t <= t + 0.25; k++) line = k;
    for (const w of inlineWords) {
      const on = playing && w.line === line && w.time <= now + 0.05;
      if (w.el.classList.contains('tz-on') !== on) w.el.classList.toggle('tz-on', on);
    }
  }

  function renderInline() {
    const tb = resourceUrls(/cloudfront\.net\/\d+\/\d+\/[^/]+\/\d+\.json$/).pop();
    const pu = resourceUrls(/\/api\/video-points\/\d+\/\d+\/list$/).pop();
    if (tb && pu) {
      const base = tb.replace(/\d+\.json$/, '');
      if (base + '|' + pu !== inl.key) loadTabData(base, pu);
    }
    const now = performance.now();
    if (now - lastInlineBuild > 250) { lastInlineBuild = now; buildInline(); }
    highlightInline();
  }

  function loop() {
    try { renderLyrics(); } catch (_) {}
    try { renderInline(); } catch (_) {}
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
