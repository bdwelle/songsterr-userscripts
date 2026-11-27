// ==UserScript==
// @name         Songsterr Karaoke Lyrics
// @namespace    bowen.songsterr.lyrics
// @version      1.0
// @description  Shows karaoke-style synced lyrics in a strip at the top of Songsterr tabs, timed to the original (YouTube) audio. Lyrics come from LRCLIB (lrclib.net).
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
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyL') { toggleHidden(); e.preventDefault(); }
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

  function loop() {
    try { renderLyrics(); } catch (_) {}
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
