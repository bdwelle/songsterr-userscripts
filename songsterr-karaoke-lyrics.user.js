// ==UserScript==
// @name         Songsterr Karaoke Lyrics
// @namespace    bowen.songsterr.lyrics
// @version      1.7
// @description  Karaoke-style lyrics for Songsterr: a synced strip at the top, and lyrics under the tab that turn green as they're sung (Songsterr's own lyrics where it has them; otherwise LRCLIB lyrics placed on the vocal track's notes). Timed to the original (YouTube) audio.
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
 * Under the tab:
 *   - If Songsterr has its own lyrics for the tab (e.g. Roxanne), each of its
 *     words turns green as it's sung. Nothing else is drawn.
 *   - Otherwise, if the tab has a vocal melody track (e.g. The Guns of
 *     Brixton), the LRCLIB lyrics are written under the tab on the vocal notes
 *     and turn green as they're sung. Word placement there is approximate.
 *   - If there's no vocal track at all (e.g. Moving in Stereo), an optional,
 *     rougher mode writes each LRCLIB line once under the beat where its
 *     timestamp says it starts. Off by default. LRCLIB timestamps usually run a
 *     little ahead of the audio, by an amount that varies by song, so the
 *     script measures it per song (the shift that puts most lines on a bar
 *     line) and applies it to these lines and the strip.
 *   See "Lyrics under the tab" below for how.
 *
 * The ♪ button (top right) switches the strip and the under-tab lyrics on and
 * off. Alt+L (Option+L) and Alt+K (Option+K) do the same; on a tab with no
 * vocal track, Alt+K switches the line-by-line option.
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

    const off = lyricOffset();
    const manual = getOffset();
    setText(elOff, manual ? (manual > 0 ? '+' : '') + manual.toFixed(2) + 's' : '');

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

  // ---- Lyrics under the tab -----------------------------------------------
  // Two cases, both timed by Songsterr's own bar timings for the YouTube video
  // ("video points"), and both assuming the tab is played straight through
  // (no repeat signs):
  //
  //  A. Songsterr already has lyrics for this tab. Its own words appear under
  //     the tab, each placed on its note by the tab's author. We draw nothing;
  //     each of Songsterr's words turns green as it's sung. A word's time comes
  //     from where Songsterr drew it: its position in the bar (measured against
  //     the drawn bass beats) is snapped to the nearest vocal note there.
  //
  //  B. No Songsterr lyrics, but the tab has a vocal melody track. We write the
  //     LRCLIB lyrics under the tab on the vocal notes: each lyric line takes
  //     the vocal notes between its timestamp and the next line's, and its
  //     syllables go onto those notes in order. Syllables are counted from
  //     spelling, so a line can end up a note or so off.
  //
  // The ♪ button (top right) switches the strip and the under-tab lyrics on and
  // off; Alt/Option+L and Alt/Option+K do the same.
  const inl = { key: null, tracks: null, points: null, vocals: [], songsterrLyrics: false, pickup: 0 };
  let inlineHidden = localStorage.getItem('tzVocalLyricsHidden') === '1';
  function setInlineHidden(v) {
    inlineHidden = v;
    localStorage.setItem('tzVocalLyricsHidden', v ? '1' : '0');
  }

  // Case C (no vocal track): each LRCLIB line written once under the beat where
  // it starts. Off by default; it's only a rough guide.
  let linesOn = localStorage.getItem('tzLyricLinesOn') === '1';
  function setLinesOn(v) {
    linesOn = v;
    localStorage.setItem('tzLyricLinesOn', v ? '1' : '0');
  }
  const lineMode = () => !!inl.tracks && !inl.vocals.length;

  window.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyK') {
      if (lineMode()) setLinesOn(!linesOn); else setInlineHidden(!inlineHidden);
      e.preventDefault(); e.stopPropagation();   // keep Songsterr's own K (transpose) out of it
    }
  }, true);

  function resourceUrls(re) {
    return performance.getEntriesByType('resource').map((e) => e.name.split('?')[0]).filter((u) => re.test(u));
  }

  const hasNotes = (t) => t.measures.some((m) => m.voices?.[0]?.beats?.some((b) => !b.rest && b.notes?.some((n) => !n.rest)));
  const hasSongsterrLyrics = (t) => Array.isArray(t.newLyrics) && t.newLyrics.some((l) => (l.text || '').replace(/[\s_-]/g, ''));

  // Load all of this revision's track files and its video bar timings.
  async function loadTabData(trackBase, pointsUrl) {
    const key = trackBase + '|' + pointsUrl;
    inl.key = key; inl.tracks = null; inl.points = null; inl.vocals = []; inl.songsterrLyrics = false; inl.pickup = 0;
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
      inl.songsterrLyrics = tracks.some(hasSongsterrLyrics);
      // A song that starts with a pickup (a first bar shorter than its time
      // signature) has that bar unnumbered: displayed bar 1 is the data's 2nd bar.
      const m0 = tracks[0]?.measures?.[0];
      const sig = m0?.signature || [4, 4];
      const len0 = (m0?.voices?.[0]?.beats || []).filter((b) => !b.graceNote).reduce((a, b) => a + beatLen(b), 0);
      inl.pickup = m0 && len0 > 0 && len0 < sig[0] / sig[1] - 1e-6 ? 1 : 0;
      // Vocal tracks: named or described as vocals/voice, or carrying lyrics.
      inl.vocals = tracks.map((t, i) => i).filter((i) => hasNotes(tracks[i]) &&
        (/vocal|voice|voz|chant/i.test((tracks[i].name || '') + ' ' + (tracks[i].instrument || '')) || hasSongsterrLyrics(tracks[i])));
    } catch (_) { /* no under-tab lyrics */ }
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
  // Displayed bar number <-> index into the track data / bar timings.
  const barIdx = (n) => n - 1 + inl.pickup;
  const barNum = (i) => i + 1 - inl.pickup;
  const barSpan = (P, i) => (i + 1 < P.length ? P[i + 1] : P[i] + (P[i] - P[i - 1] || 2)) - P[i];

  const tupletFactor = (n) => (n ? Math.pow(2, Math.floor(Math.log2(n))) / n : 1);
  const beatLen = (b) => (b.duration[0] / b.duration[1]) * tupletFactor(b.tuplet);
  const isSounding = (b) => !b.rest && b.notes && b.notes.some((n) => !n.rest);

  // Onsets of notes in a measure, as fractions of the measure. Grace notes take
  // no time and are skipped.
  function onsets(measure, { skipTies } = {}) {
    const beats = (measure?.voices?.[0]?.beats || []).filter((b) => !b.graceNote);
    const len = beats.reduce((a, b) => a + beatLen(b), 0) || 1;
    const out = [];
    let t = 0;
    for (const b of beats) {
      if (isSounding(b) && !(skipTies && b.notes.every((n) => n.tie))) out.push(t / len);
      t += beatLen(b);
    }
    return out;
  }

  // Sung notes of all vocal tracks, in time order: { bar, frac, time }.
  let notesCache = { sig: '', notes: [] };
  function vocalNotes(P) {
    const sig = inl.key + '|' + P[0] + '|' + P.length + '|' + inl.vocals.join(',') + '|' + inl.pickup;
    if (notesCache.sig === sig) return notesCache.notes;
    const notes = [];
    for (const vi of inl.vocals) {
      inl.tracks[vi].measures.forEach((m, i) => {
        if (i >= P.length) return;
        for (const f of onsets(m, { skipTies: true })) notes.push({ bar: barNum(i), frac: f, time: P[i] + f * barSpan(P, i) });
      });
    }
    notes.sort((a, b) => a.time - b.time);
    notesCache = { sig, notes };
    return notes;
  }

  // Rough English syllable count, for matching words to notes (case B).
  function syllables(word) {
    let w = word.toLowerCase().replace(/[^a-z']/g, '').replace(/'/g, '');
    if (!w) return 0;
    if (w.length <= 3) return 1;
    w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
    const m = w.match(/[aeiouy]{1,2}/g);
    return Math.max(1, m ? m.length : 1);
  }

  // Case B: every LRCLIB word -> the vocal note it starts on: { bar, frac, time }.
  let placedCache = { sig: '', words: [] };
  function placeWords(P, off) {
    const L = lyr.lines;
    const sig = inl.key + '|' + lyr.key + '|' + L.length + '|' + off + '|' + P[0] + '|' + P.length;
    if (placedCache.sig === sig) return placedCache.words;
    const notes = vocalNotes(P);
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
    .tz-inl span { position: absolute; bottom: .25em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      font: 600 1em/1.2 system-ui, sans-serif; color: #8a8a8a; transition: color .1s; }
    .tz-inl span.tz-on { color: #16a34a; }
    text.tz-sung { fill: #16a34a !important; font-weight: 700; }
    html.tz-inl-hidden .tz-inl { display: none; }
    html.tz-inl-hidden .tz-inl-wrap { padding-bottom: 0 !important; }
    #tz-lyr-toggle { position: fixed; top: 8px; right: 8px; z-index: 2147483646; transform-origin: 100% 0;
      font: 13px/1.2 system-ui, sans-serif; color: #fff; }
    #tz-lyr-toggle > button { all: unset; cursor: pointer; display: block; margin-left: auto; width: 30px; height: 30px;
      border-radius: 50%; background: rgba(20,20,24,.75); text-align: center; line-height: 30px; font-size: 16px;
      box-shadow: 0 2px 8px rgba(0,0,0,.25); }
    #tz-lyr-toggle > button:hover { background: rgba(20,20,24,.95); }
    #tz-lyr-toggle .tz-menu { display: none; margin-top: 6px; padding: 8px 12px; border-radius: 10px;
      background: rgba(20,20,24,.9); box-shadow: 0 4px 16px rgba(0,0,0,.3); white-space: nowrap; }
    #tz-lyr-toggle.open .tz-menu { display: block; }
    #tz-lyr-toggle label { display: flex; align-items: center; gap: 8px; padding: 3px 0; cursor: pointer; }
    #tz-lyr-toggle .tz-note { opacity: .6; font-size: 11px; padding-top: 4px; }`;
  (document.head || document.documentElement).appendChild(inlineCss);

  let inlineWords = [];   // case B: { el, time, line }
  let sungTokens = [];    // case A: { el, time }
  let lastInlineBuild = 0;

  // Where each beat of the shown track (normally the bass) is drawn in a bar,
  // from the stems in its rhythm notation: [{ f, x }] per bar number.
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
      const ons = onsets(shown?.measures?.[barIdx(b.n)]);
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

  // Piecewise-linear map between position in the bar (fraction) and x.
  function barCurve(anchors, barX, barEnd) {
    const pad = 43;   // Songsterr's gap between a bar line and its first beat
    const a = anchors && anchors.length ? anchors : [{ f: 0, x: barX + pad }];
    return [...(a[0].f > 0 ? [{ f: 0, x: Math.min(a[0].x, barX + pad) }] : []), ...a, { f: 1, x: barEnd }];
  }
  function xForFrac(pts, f) {
    for (let i = 0; i + 1 < pts.length; i++) {
      if (f <= pts[i + 1].f) {
        const s = (f - pts[i].f) / Math.max(1e-6, pts[i + 1].f - pts[i].f);
        return pts[i].x + s * (pts[i + 1].x - pts[i].x);
      }
    }
    return pts[pts.length - 1].x;
  }
  function fracForX(pts, x) {
    if (x <= pts[0].x) return pts[0].f;
    for (let i = 0; i + 1 < pts.length; i++) {
      if (x <= pts[i + 1].x) {
        const s = (x - pts[i].x) / Math.max(1e-6, pts[i + 1].x - pts[i].x);
        return pts[i].f + s * (pts[i + 1].f - pts[i].f);
      }
    }
    return 1;
  }

  // Lines of the tab on screen, with what we need to position things on them.
  function tabLines(tab) {
    const out = [];
    for (const svg of tab.querySelectorAll('svg[class*="multiTrackLineGroup"]')) {
      const r = svg.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const vb = svg.viewBox && svg.viewBox.baseVal;
      const bars = [...svg.querySelectorAll('text[class*="number"]')]
        .map((n) => ({ n: +n.textContent, x: +n.getAttribute('x') }))
        .filter((b) => b.n > 0).sort((a, b) => a.x - b.x);
      if (!bars.length) continue;
      const partId = svg.querySelector('[data-part-id]')?.getAttribute('data-part-id');
      const shown = partId != null ? inl.tracks.find((t) => String(t.partId) === partId) : null;
      const vbx = vb ? vb.x : 0, vbw = vb && vb.width ? vb.width : r.width;
      out.push({ svg, r, bars, partId, shown, vbx, vbw, scale: vb && vb.width ? r.width / vb.width : 1 });
    }
    return out;
  }

  // Case A: Songsterr's own lyric words, each given the time it's sung.
  let lyricClass = null;
  function buildSongsterrHighlight(tab, P) {
    sungTokens = [];
    const notes = vocalNotes(P);
    const lines = tabLines(tab);
    // Songsterr's lyric text style: the most common text style below the staff
    // that isn't a bar number or an effect label.
    if (!lyricClass) {
      const counts = {};
      for (const { svg } of lines) {
        for (const t of svg.querySelectorAll('text')) {
          const c = t.className.baseVal || '';
          if (!c || /number|marker/i.test(c) || t.closest('[data-effect-run]') || !(+t.getAttribute('y') > 0)) continue;
          counts[c] = (counts[c] || 0) + 1;
        }
      }
      lyricClass = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || null;
      if (!lyricClass) return;
    }
    for (const ln of lines) {
      const anchors = ln.shown ? beatAnchors(ln.svg, ln.bars, ln.shown) : new Map();
      const curves = ln.bars.map((b, k) => barCurve(anchors.get(b.n), b.x, k + 1 < ln.bars.length ? ln.bars[k + 1].x : ln.vbx + ln.vbw - 4));
      const lineBars = new Set(ln.bars.map((b) => b.n));
      // Where each vocal note on this line would be drawn.
      const cands = notes.filter((n) => lineBars.has(n.bar)).map((n) => {
        const k = ln.bars.findIndex((b) => b.n === n.bar);
        return { x: xForFrac(curves[k], n.frac), time: n.time };
      });
      const toks = [...ln.svg.getElementsByClassName(lyricClass)]
        .filter((t) => t.tagName.toLowerCase() === 'text' && /[\p{L}\p{N}]/u.test(t.textContent));
      const items = toks.map((t) => {
        let cx;
        try {
          const bb = t.getBBox();
          cx = bb.x + bb.width / 2;
        } catch (_) { cx = +t.getAttribute('x'); }
        return { t, cx };
      }).sort((a, b) => a.cx - b.cx);
      cands.sort((a, b) => a.x - b.x);
      // Match words to vocal notes one-to-one, in order along the line, keeping
      // each word as close as possible to its note (Songsterr nudges crowded
      // words sideways, so plain nearest-note matching can double up).
      const I = items.length, J = cands.length, SKIP_WORD = 30;
      const D = Array.from({ length: I + 1 }, () => new Float64Array(J + 1).fill(Infinity));
      const B = Array.from({ length: I + 1 }, () => new Int8Array(J + 1));
      for (let j = 0; j <= J; j++) D[0][j] = 0;
      for (let i = 1; i <= I; i++) {
        D[i][0] = D[i - 1][0] + SKIP_WORD; B[i][0] = 1;
        for (let j = 1; j <= J; j++) {
          let best = D[i][j - 1], b = 2;                                     // note without a word
          const sw = D[i - 1][j] + SKIP_WORD; if (sw < best) { best = sw; b = 1; }   // word not on a note
          const d = Math.abs(items[i - 1].cx - cands[j - 1].x);
          const mt = D[i - 1][j - 1] + (d < 30 ? d : Infinity); if (mt < best) { best = mt; b = 0; }
          D[i][j] = best; B[i][j] = b;
        }
      }
      const noteFor = new Array(I).fill(null);
      for (let i = I, j = J; i > 0;) {
        const b = j === 0 ? 1 : B[i][j];
        if (b === 0) { noteFor[i - 1] = cands[j - 1]; i--; j--; } else if (b === 1) i--; else j--;
      }
      items.forEach(({ t, cx }, k) => {
        let time;
        if (noteFor[k]) time = noteFor[k].time;
        else {
          // Not on a vocal note: work the time out from its position.
          let kb = ln.bars.length - 1;
          while (kb > 0 && cx < ln.bars[kb].x) kb--;
          const bi = barIdx(ln.bars[kb].n);
          if (bi < 0 || bi >= P.length) return;
          time = P[bi] + fracForX(curves[kb], cx) * barSpan(P, bi);
        }
        sungTokens.push({ el: t, time });
      });
    }
    sungTokens.sort((a, b) => a.time - b.time);
  }

  // Case B: write the LRCLIB words under the tab.
  // Case C: each LRCLIB line -> the bar (and spot in it) where it starts.
  // Lyric timestamps mark the moment just before a line is sung, so a line that
  // starts on a bar line can land at the end of the previous bar (or previous
  // tab line). Allow for that lead, then snap to the nearest beat if it's close,
  // since sung lines nearly always start on a beat.
  const LINE_LEAD = 0.25, BEAT_SNAP = 0.3;

  // How far ahead of Songsterr's audio this song's lyric timestamps run, found
  // by trying shifts of up to ±1.5 s and keeping the one that puts the most
  // lines on a bar line (sung lines mostly start on a downbeat). Only used when
  // most lines agree; otherwise 0, and placement falls back to LINE_LEAD.
  let autoCache = { sig: '', shift: 0 };
  function autoShift() {
    if (!lineMode() || !lyr.lines.length) return 0;
    const P = barTimes();
    if (!P) return 0;
    const sig = lyr.key + '|' + lyr.lines.length + '|' + P[0] + '|' + P.length;
    if (autoCache.sig === sig) return autoCache.shift;
    const T = lyr.lines.filter((l) => l.text).map((l) => l.t);
    const distToBar = (t) => {
      let d = Infinity;
      for (const p of P) { const x = Math.abs(t - p); if (x < d) d = x; }
      return d;
    };
    let best = 0, bestCost = Infinity;
    for (let sh = -1.5; sh <= 1.5001; sh += 0.02) {
      let c = 0;
      for (const t of T) c += Math.min(distToBar(t + sh), 0.5);
      if (c < bestCost - 1e-9) { bestCost = c; best = sh; }
    }
    const close = T.filter((t) => distToBar(t + best) < 0.15).length;
    const shift = T.length >= 4 && close >= 0.6 * T.length ? Math.round(best * 100) / 100 : 0;
    autoCache = { sig, shift };
    return shift;
  }
  // Lyric time + lyricOffset() = time in the audio.
  function lyricOffset() { return getOffset() + autoShift(); }
  function beatsInBar(i) {
    let sig = [4, 4];
    const ms = inl.tracks?.[0]?.measures || [];
    for (let k = 0; k <= i && k < ms.length; k++) if (ms[k].signature) sig = ms[k].signature;
    return Math.max(1, Math.round(sig[0] * (4 / sig[1])));   // quarter-note beats
  }
  function placeLines(P, off) {
    const out = [];
    lyr.lines.forEach((l, i) => {
      if (!l.text) return;
      const t = l.t + off + (autoShift() ? 0 : LINE_LEAD);
      for (let b = 0; b < P.length; b++) {
        const span = barSpan(P, b);
        if (t >= P[b] && t < P[b] + span) {
          let bar = b, frac = (t - P[b]) / span;
          const n = beatsInBar(b), snapped = Math.round(frac * n) / n;
          if (Math.abs(snapped - frac) * span <= BEAT_SNAP) frac = snapped;
          if (frac >= 1 && bar + 1 < P.length) { bar += 1; frac = 0; }
          out.push({ word: l.text, line: i, bar: barNum(bar), frac: Math.min(frac, 0.999), time: l.t + off });   // off includes autoShift()
          break;
        }
      }
    });
    return out;
  }

  // Cases B and C: write words (or whole lines) under the tab.
  function buildInline(tab, P, words, sigBase) {
    inlineWords = [];
    if (!words.length) { clearInline(tab); return; }
    const byBar = new Map();
    for (const w of words) { if (!byBar.has(w.bar)) byBar.set(w.bar, []); byBar.get(w.bar).push(w); }

    const used = new Set();
    for (const ln of tabLines(tab)) {
      const { svg, r, bars, scale, vbx, vbw } = ln;
      const wrap = svg.parentElement;
      used.add(wrap);
      const sig = sigBase + '|' + bars.map((b) => b.n).join(',') + '|' + Math.round(r.width) + '|' + ln.partId;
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

      const anchors = ln.shown ? beatAnchors(svg, bars, ln.shown) : new Map();
      let prevEnd = -Infinity;
      bars.forEach((b, k) => {
        const curve = barCurve(anchors.get(b.n), b.x, k + 1 < bars.length ? bars[k + 1].x : vbx + vbw - 4);
        for (const w of byBar.get(b.n) || []) {
          const xv = xForFrac(curve, w.frac);
          const s = document.createElement('span');
          s.textContent = w.word;
          s.dataset.time = w.time;
          s.dataset.line = w.line;
          s.title = lyr.lines[w.line].text;
          layer.appendChild(s);
          // Keep words readable: if one would overlap the previous, nudge it right.
          const px = Math.max((xv - vbx) * scale, prevEnd + 3 * scale);
          s.style.left = px.toFixed(1) + 'px';
          // Don't run past the end of the tab line (the full text is in the tooltip).
          s.style.maxWidth = Math.max(20, r.width - px - 2 * scale).toFixed(1) + 'px';
          prevEnd = px + s.offsetWidth;
          inlineWords.push({ el: s, time: w.time, line: w.line });
        }
      });
    }
    // Songsterr only keeps the tab lines near the screen and reuses their
    // containers; drop any lyric layer whose tab line has gone.
    for (const l of tab.querySelectorAll('.tz-inl')) {
      if (!used.has(l.parentElement)) {
        l.parentElement.classList.remove('tz-inl-wrap');
        l.remove();
      }
    }
  }

  function clearInline(tab) {
    for (const l of tab.querySelectorAll('.tz-inl')) l.remove();
    for (const w of tab.querySelectorAll('.tz-inl-wrap')) w.classList.remove('tz-inl-wrap');
    inlineWords = [];
  }
  function clearSung() {
    for (const t of sungTokens) t.el.classList.remove('tz-sung');
    sungTokens = [];
  }

  function highlight() {
    const now = ytNow();
    const playing = yt.state === 1 || yt.t > 0;
    // Case A: a phrase's words turn green as they're sung and stay green until
    // the next phrase starts (a gap of over 1.2 s between words ends a phrase).
    if (sungTokens.length) {
      let cur = -1;
      for (let k = 0; k < sungTokens.length && sungTokens[k].time <= now + 0.03; k++) cur = k;
      let start = cur;
      while (start > 0 && sungTokens[start].time - sungTokens[start - 1].time <= 1.2) start--;
      const nextGap = cur >= 0 && cur + 1 < sungTokens.length ? sungTokens[cur + 1].time - sungTokens[cur].time : Infinity;
      const phraseOver = cur >= 0 && nextGap > 1.2 && now - sungTokens[cur].time > 1.2;
      sungTokens.forEach((t, k) => {
        const on = playing && cur >= 0 && !phraseOver && k >= start && k <= cur;
        if (t.el.classList.contains('tz-sung') !== on) t.el.classList.toggle('tz-sung', on);
      });
    }
    // Case B: words of the line being sung turn green as each is reached.
    if (inlineWords.length) {
      const t = now - lyricOffset();
      let line = -1;
      for (let k = 0; k < lyr.lines.length && lyr.lines[k].t <= t + 0.25; k++) line = k;
      for (const w of inlineWords) {
        const on = playing && w.line === line && w.time <= now + 0.05;
        if (w.el.classList.contains('tz-on') !== on) w.el.classList.toggle('tz-on', on);
      }
    }
  }

  function renderInline() {
    const tb = resourceUrls(/cloudfront\.net\/\d+\/\d+\/[^/]+\/\d+\.json$/).pop();
    const pu = resourceUrls(/\/api\/video-points\/\d+\/\d+\/list$/).pop();
    if (tb && pu) {
      const base = tb.replace(/\d+\.json$/, '');
      if (base + '|' + pu !== inl.key) { lyricClass = null; loadTabData(base, pu); }
    }
    const now = performance.now();
    if (now - lastInlineBuild > 250) {
      lastInlineBuild = now;
      const tab = document.getElementById('tablature');
      const off = !lineMode() ? inlineHidden : !linesOn;
      document.documentElement.classList.toggle('tz-inl-hidden', off);
      const P = inl.tracks ? barTimes() : null;
      if (!tab || off || !P) {
        if (tab) { clearSung(); clearInline(tab); }
      } else if (inl.songsterrLyrics) {
        clearInline(tab);
        buildSongsterrHighlight(tab, P);
      } else if (inl.vocals.length) {
        clearSung();
        if (lyr.lines.length) buildInline(tab, P, placeWords(P, getOffset()), placedCache.sig); else clearInline(tab);
      } else {
        clearSung();
        const o = lyricOffset();
        if (lyr.lines.length) buildInline(tab, P, placeLines(P, o), 'lines|' + lyr.key + '|' + o + '|' + P[0]); else clearInline(tab);
      }
    }
    highlight();
  }

  // ---- On/off switches -----------------------------------------------------
  let toggle = null;
  function renderToggle() {
    if (!songOnPage()) { if (toggle) toggle.style.display = 'none'; return; }
    if (!toggle) {
      toggle = document.createElement('div');
      toggle.id = 'tz-lyr-toggle';
      toggle.innerHTML = `<button title="Lyrics options">♪</button><div class="tz-menu">
        <label><input type="checkbox" data-o="strip"> Lyrics strip <span class="tz-note">Option+L</span></label>
        <label><input type="checkbox" data-o="inline"> <span class="tz-inl-label">Lyrics under the tab</span> <span class="tz-note">Option+K</span></label>
        <div class="tz-note tz-inl-note"></div></div>`;
      toggle.querySelector('button').addEventListener('click', (e) => { toggle.classList.toggle('open'); e.stopPropagation(); });
      toggle.addEventListener('change', (e) => {
        const o = e.target.dataset.o;
        if (o === 'strip') { if (e.target.checked === hidden) toggleHidden(); }
        else if (o === 'inline') { if (lineMode()) setLinesOn(e.target.checked); else setInlineHidden(!e.target.checked); }
      });
      toggle.addEventListener('click', (e) => e.stopPropagation());
      document.addEventListener('click', () => toggle.classList.remove('open'));
      document.body.appendChild(toggle);
    }
    toggle.style.display = '';
    toggle.style.transform = `scale(${1 / zoom})`;
    const [cbStrip, cbInline] = toggle.querySelectorAll('input');
    if (cbStrip.checked === hidden) cbStrip.checked = !hidden;
    const inlineOn = lineMode() ? linesOn : !inlineHidden;
    if (cbInline.checked !== inlineOn) cbInline.checked = inlineOn;
    const label = inl.songsterrLyrics ? 'Highlight Songsterr’s lyrics'
      : lineMode() ? 'Lyric lines under the tab (rough)' : 'Lyrics under the tab';
    const note = !inl.tracks ? ''
      : lineMode() ? 'No vocal track on this tab: each line is placed where its timing says it starts. A rough guide; use − / + on the strip to adjust.'
      : inl.songsterrLyrics ? 'Songsterr has lyrics for this tab; they turn green as they’re sung.' : '';
    const lab = toggle.querySelector('.tz-inl-label'), nt = toggle.querySelector('.tz-inl-note');
    if (lab.textContent !== label) lab.textContent = label;
    if (nt.textContent !== note) nt.textContent = note;
  }

  function loop() {
    try { renderLyrics(); } catch (_) {}
    try { renderInline(); } catch (_) {}
    try { renderToggle(); } catch (_) {}
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
