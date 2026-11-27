// ==UserScript==
// @name         Songsterr Karaoke Lyrics
// @namespace    bowen.songsterr.lyrics
// @version      1.1
// @description  Karaoke-style synced lyrics for Songsterr: written under the matching bars of the tab, plus a strip at the top, timed to the original (YouTube) audio. Lyrics come from LRCLIB (lrclib.net).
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
 * The lyrics are also written under the tab itself, each word placed at the
 * point in the bar where it's sung, using Songsterr's own bar timings for the
 * YouTube video. The line being sung turns green. This assumes the tab is
 * played straight through in written order (no repeat signs); word positions
 * within a line are estimated, because the lyrics only time whole lines.
 *
 *   − / +   nudge the lyrics earlier / later (remembered per song; moves both)
 *   ×       hide the strip; Alt+L (Option+L) shows/hides it
 *   Alt+K   (Option+K) shows/hides the lyrics under the tab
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

  // ---- Inline lyrics under the tab --------------------------------------
  // Songsterr stores, for each YouTube video, the time at which every bar
  // starts (it uses this to sync the original audio). Combining that with the
  // lyrics' timestamps tells us which bar, and how far into it, each lyric
  // line starts, so we can write it under that bar.
  // Assumes bars are played in written order (no repeat signs).
  // Alt+K (Option+K) shows/hides the inline lyrics.
  const vp = { key: null, list: [], status: '' };
  let inlineHidden = localStorage.getItem('tzInlineHidden') === '1';

  window.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyK') {
      inlineHidden = !inlineHidden;
      localStorage.setItem('tzInlineHidden', inlineHidden ? '1' : '0');
      e.preventDefault(); e.stopPropagation();   // keep Songsterr's own K (transpose) out of it
    }
  }, true);

  // Find Songsterr's bar-timing data for this song revision.
  function videoPointsUrl() {
    const hit = performance.getEntriesByType('resource').map((e) => e.name)
      .filter((u) => /\/api\/video-points\/\d+\/\d+\/list/.test(u)).pop();
    return hit ? hit.split('?')[0] : null;
  }
  async function loadVideoPoints(url) {
    vp.key = url; vp.list = [];
    try {
      const j = await (await fetch(url)).json();
      if (vp.key === url) vp.list = (Array.isArray(j) ? j : [j]).filter((v) => Array.isArray(v.points) && v.points.length > 1);
    } catch (_) { /* inline lyrics just won't show */ }
  }
  function currentVideoId() {
    for (const f of document.querySelectorAll('iframe')) {
      const m = (f.src || '').match(/youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,})/);
      if (m) return m[1];
    }
    return null;
  }
  function barTimes() {
    if (!vp.list.length) return null;
    const id = currentVideoId();
    // The video actually loaded if there is one; otherwise Songsterr's main
    // video (the entry with no "backing"/"alternative" feature label).
    const v = (id && vp.list.find((x) => x.videoId === id)) ||
      vp.list.find((x) => !x.feature) || vp.list[0];
    return v.points.map(Number);
  }

  // Lyric line -> { bar (1-based), frac (0..1 within the bar) }.
  function locate(points, t) {
    if (t < points[0]) return null;
    for (let i = 0; i < points.length; i++) {
      const start = points[i];
      const end = i + 1 < points.length ? points[i + 1] : start + (points[i] - points[i - 1] || 2);
      if (t < end) return { bar: i + 1, frac: (t - start) / (end - start) };
    }
    return null;
  }

  const inlineCss = document.createElement('style');
  inlineCss.textContent = `
    .tz-inl-wrap { padding-bottom: var(--tz-inl-pad, 1.6em) !important; }
    .tz-inl { position: absolute; left: 0; right: 0; bottom: 0; height: var(--tz-inl-pad, 1.6em);
      pointer-events: none; }
    .tz-inl span { position: absolute; bottom: .25em; white-space: nowrap; overflow: hidden;
      text-overflow: ellipsis; font: 600 1em/1.2 system-ui, sans-serif; color: #8a8a8a;
      transition: color .15s; }
    .tz-inl span.tz-on { color: #16a34a; }
    html.tz-inl-hidden .tz-inl { display: none; }
    html.tz-inl-hidden .tz-inl-wrap { padding-bottom: 0 !important; }`;
  (document.head || document.documentElement).appendChild(inlineCss);

  let inlineLabels = [];   // { el, t } for highlighting
  let lastInlineBuild = 0;

  function buildInline() {
    const tab = document.getElementById('tablature');
    const points = barTimes();
    const L = lyr.lines;
    document.documentElement.classList.toggle('tz-inl-hidden', inlineHidden);
    if (!tab || !points || !L.length || inlineHidden) return;
    const off = getOffset();
    const sig0 = lyr.key + '|' + off + '|' + points.length + '|' + points[0];

    // Place every word: the lyrics only time whole lines, so spread each
    // line's words across the time it's sung (estimated from its length,
    // capped by when the next line starts). Then work out which bar, and how
    // far into it, each word falls.
    const placed = [];
    for (let i = 0; i < L.length; i++) {
      const text = L[i].text;
      if (!text) continue;
      const gap = i + 1 < L.length ? L[i + 1].t - L[i].t : 4;
      const dur = Math.max(0.5, Math.min(gap - 0.1, Math.max(1.5, text.length * 0.13)));
      const words = text.split(/\s+/);
      let chars = 0;
      for (const w of words) {
        const tw = L[i].t + (chars / text.length) * dur;
        chars += w.length + 1;
        const loc = locate(points, tw + off);
        if (loc) placed.push({ ...loc, t: L[i].t, line: i, word: w });
      }
    }

    const labels = [];
    for (const svg of tab.querySelectorAll('svg[class*="multiTrackLineGroup"]')) {
      const wrap = svg.parentElement;
      const r = svg.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // Bar starts on this line, from Songsterr's bar-number labels.
      const bars = [...svg.querySelectorAll('text[class*="number"]')]
        .map((n) => ({ n: +n.textContent, x: n.getBoundingClientRect().left - r.left }))
        .filter((b) => b.n > 0).sort((a, b) => a.x - b.x);
      if (!bars.length) continue;
      const sig = sig0 + '|' + bars.map((b) => b.n).join(',') + '|' + Math.round(r.width);
      let layer = wrap.querySelector(':scope > .tz-inl');
      if (layer && layer.dataset.sig === sig) {
        for (const s of layer.children) labels.push({ el: s, t: +s.dataset.t });
        continue;
      }
      wrap.classList.add('tz-inl-wrap');
      if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
      if (!layer) { layer = document.createElement('div'); layer.className = 'tz-inl'; wrap.appendChild(layer); }
      layer.dataset.sig = sig;
      layer.textContent = '';
      // Text size follows the tab's own scale.
      const vb = svg.viewBox && svg.viewBox.baseVal;
      const scale = vb && vb.width ? r.width / vb.width : 1;
      layer.style.fontSize = (12 * scale).toFixed(1) + 'px';
      wrap.style.setProperty('--tz-inl-pad', (1.7 * 12 * scale).toFixed(1) + 'px');

      const lineEnd = r.width - 4 * scale;
      const xs = [];
      for (const p of placed) {
        const k = bars.findIndex((b) => b.n === p.bar);
        if (k < 0) continue;
        const x0 = bars[k].x, x1 = k + 1 < bars.length ? bars[k + 1].x : lineEnd;
        xs.push({ x: x0 + p.frac * (x1 - x0), p });
      }
      // Words from the same lyric line that land on this tab line become one
      // label, starting where its first word falls.
      const chunks = [];
      for (const o of xs) {
        const last = chunks[chunks.length - 1];
        if (last && last.line === o.p.line) last.words.push(o.p.word);
        else chunks.push({ x: o.x, line: o.p.line, t: o.p.t, words: [o.p.word] });
      }
      chunks.sort((a, b) => a.x - b.x);
      chunks.forEach((c, j) => {
        const s = document.createElement('span');
        s.textContent = c.words.join(' ');
        s.dataset.t = c.t;
        s.style.left = c.x.toFixed(1) + 'px';
        // Don't run into the next lyric on the same line.
        const next = j + 1 < chunks.length ? chunks[j + 1].x : r.width;
        s.style.maxWidth = Math.max(20, next - c.x - 6 * scale).toFixed(1) + 'px';
        s.title = L[c.line].text;
        layer.appendChild(s);
        labels.push({ el: s, t: c.t });
      });
    }
    inlineLabels = labels;
  }

  function highlightInline() {
    if (!inlineLabels.length) return;
    const t = ytNow() - getOffset();
    const L = lyr.lines;
    let cur = -1;
    for (let k = 0; k < L.length && L[k].t <= t; k++) cur = L[k].t;
    const playing = yt.state === 1 || yt.t > 0;
    for (const { el, t: lt } of inlineLabels) {
      const on = playing && lt === cur;
      if (el.classList.contains('tz-on') !== on) el.classList.toggle('tz-on', on);
    }
  }

  function renderInline() {
    const url = videoPointsUrl();
    if (url && url !== vp.key) loadVideoPoints(url);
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
