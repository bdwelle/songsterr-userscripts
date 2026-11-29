// ==UserScript==
// @name         Songsterr Adaptive Speed
// @namespace    bowen.songsterr.adaptivespeed
// @version      1.1
// @description  Plays the busy bars of a Songsterr tab at one speed and the rest at another (e.g. 50% for busy bars, 75% elsewhere), switching automatically as the song plays.
// @match        https://www.songsterr.com/*
// @homepageURL  https://github.com/bdwelle/songsterr-userscripts
// @updateURL    https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-adaptive-speed.user.js
// @downloadURL  https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-adaptive-speed.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/*
 * How it works:
 *  - Counts the notes in each bar of the part you're viewing (from the tab's
 *    own data). Bars with at least N notes are "busy"; N is picked per song
 *    and can be changed. Busy bars get a thin orange mark above them.
 *  - While the song plays, it watches Songsterr's playback cursor to see which
 *    bar is playing, and just before a busy stretch starts it switches to your
 *    busy speed; after it, back to your calm speed. A single calm bar between
 *    busy ones counts as busy, so the speed doesn't flip back and forth, and by
 *    default a lone busy bar (a fill) stays at the calm speed; only busy
 *    stretches of two or more bars switch.
 *  - Speeds are set the way you would: with Songsterr's Option+number
 *    shortcuts for the presets (15, 25, 50, 75, 100, 125, 150, 175%), or its
 *    speed slider for anything in between.
 *  - With original (YouTube) audio, Songsterr restarts the video (a ~3 s
 *    stop) whenever its speed goes from below 50% to 50% or above. So when
 *    one of your speeds is under 50% and the other isn't, Songsterr's speed
 *    stays at the lower one and the video's own speed is switched for the
 *    faster bars; the cursor follows the video, so it stays in sync.
 *  - It only changes speed while the song is playing, so you can still set
 *    the speed by hand while paused. Turn it on and set it up with the ⏱
 *    button (top right).
 *
 * Works with original (YouTube) and synth audio, and alongside the other
 * Songsterr userscripts. Assumes the tab is played straight through (no
 * repeat signs).
 */
(function () {
  'use strict';

  // ---- Settings -------------------------------------------------------------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('tzSpeed:' + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem('tzSpeed:' + k, JSON.stringify(v)); } catch (_) {} },
  };
  let enabled = store.get('enabled', false);
  let calmSpeed = store.get('calm', 75);
  let busySpeed = store.get('busy', 50);
  let includeSingles = store.get('singles', false);   // treat lone busy bars (fills) as busy too

  const PRESETS = { 15: 1, 25: 2, 50: 3, 75: 4, 100: 5, 125: 6, 150: 7, 175: 8 };   // speed -> Option+digit

  // ---- Browser zoom (to keep the panel a constant size) ---------------------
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

  // ---- Tab data ---------------------------------------------------------------
  const tab = { key: null, tracks: null, pickup: 0 };
  const tupletFactor = (n) => (n ? Math.pow(2, Math.floor(Math.log2(n))) / n : 1);
  const beatLen = (b) => (b.duration[0] / b.duration[1]) * tupletFactor(b.tuplet);

  async function loadTab(base) {
    tab.key = base; tab.tracks = null; tab.pickup = 0;
    try {
      const tracks = [];
      for (let i = 0; i < 32; i++) {
        const r = await fetch(base + i + '.json');
        if (!r.ok) break;
        tracks.push(await r.json());
      }
      if (tab.key !== base) return;
      // A first bar shorter than its time signature is an unnumbered pickup.
      const m0 = tracks[0]?.measures?.[0];
      const sig = m0?.signature || [4, 4];
      const len0 = (m0?.voices?.[0]?.beats || []).filter((b) => !b.graceNote).reduce((a, b) => a + beatLen(b), 0);
      tab.pickup = m0 && len0 > 0 && len0 < sig[0] / sig[1] - 1e-6 ? 1 : 0;
      tab.tracks = tracks;
    } catch (_) { /* nothing to do without the data */ }
  }

  const barIdx = (n) => n - 1 + tab.pickup;

  // Notes played in a bar (new notes only: no tied continuations or grace notes).
  function notesInBar(track, n) {
    const m = track?.measures?.[barIdx(n)];
    if (!m) return 0;
    let c = 0;
    for (const v of m.voices || []) {
      for (const b of v.beats || []) {
        if (b.rest || b.graceNote || !b.notes) continue;
        if (b.notes.some((x) => !x.rest) && !b.notes.every((x) => x.tie)) c++;
      }
    }
    return c;
  }

  // The part on screen, and per-bar note counts and busy flags for it.
  let plan = { sig: '', counts: [], busy: [], threshold: 0, track: null };
  function shownTrack() {
    const pid = document.querySelector('#tablature [data-part-id]')?.getAttribute('data-part-id');
    return pid != null && tab.tracks ? tab.tracks.find((t) => String(t.partId) === pid) : null;
  }
  function songKey() {
    const t = document.getElementById('song-ttl')?.textContent.trim() || '';
    const a = document.getElementById('song-artist')?.textContent.trim() || '';
    const p = document.querySelector('#tablature [data-part-id]')?.getAttribute('data-part-id') || '';
    return a + ' — ' + t + ' #' + p;
  }
  function autoThreshold(counts) {
    const played = counts.filter((c) => c > 0).sort((a, b) => a - b);
    if (!played.length) return 1;
    const median = played[Math.floor(played.length / 2)];
    return Math.max(median + 2, Math.ceil(median * 1.5));
  }
  function getThreshold(counts) {
    const saved = store.get('threshold:' + songKey(), null);
    return Number.isFinite(saved) && saved > 0 ? saved : autoThreshold(counts);
  }
  function buildPlan() {
    const track = shownTrack();
    if (!track) return plan;
    const nBars = track.measures.length - tab.pickup;
    const counts = [0];
    for (let n = 1; n <= nBars; n++) counts.push(notesInBar(track, n));
    const threshold = getThreshold(counts);
    const sig = tab.key + '|' + track.partId + '|' + threshold + '|' + includeSingles;
    if (plan.sig === sig) return plan;
    let raw = counts.map((c) => c >= threshold);
    // A single calm bar between busy ones counts as busy, to avoid flip-flopping.
    raw = raw.map((b, n) => b || (n > 0 && !!raw[n - 1] && !!raw[n + 1]));
    // By default only busy stretches of 2+ bars count; a lone busy bar (a fill)
    // keeps the calm speed.
    const busy = includeSingles ? raw : raw.map((b, n) => b && (!!raw[n - 1] || !!raw[n + 1]));
    plan = { sig, counts, busy, threshold, track };
    return plan;
  }

  // ---- Where playback is --------------------------------------------------------
  function tabLines() {
    const out = [];
    for (const svg of document.querySelectorAll('#tablature svg[class*="multiTrackLineGroup"]')) {
      const bars = [...svg.querySelectorAll('text[class*="number"]')]
        .map((n) => ({ n: +n.textContent, x: +n.getAttribute('x') }))
        .filter((b) => b.n > 0).sort((a, b) => a.x - b.x);
      if (bars.length) out.push({ svg, bars });
    }
    return out;
  }
  // { bar, frac } from the visible playback cursor, or null.
  function cursorPosition() {
    for (const { svg, bars } of tabLines()) {
      const ph = svg.querySelector('use[class*="playhead"]');
      if (!ph || getComputedStyle(ph).visibility !== 'visible') continue;
      const m = (ph.getAttribute('transform') || '').match(/translate\(\s*(-?[\d.]+)/);
      if (!m) continue;
      const x = +m[1];
      const vb = svg.viewBox && svg.viewBox.baseVal;
      const lineEnd = vb && vb.width ? vb.x + vb.width : x + 1;
      let k = bars.length - 1;
      while (k > 0 && x < bars[k].x) k--;
      const x0 = bars[k].x, x1 = k + 1 < bars.length ? bars[k + 1].x : lineEnd;
      return { bar: bars[k].n, frac: Math.max(0, Math.min(1, (x - x0) / Math.max(1, x1 - x0))), x, svg };
    }
    return null;
  }

  // ---- Reading and setting Songsterr's speed --------------------------------------
  function currentSpeed() {
    const m = (document.getElementById('control-speed')?.getAttribute('aria-label') || '').match(/(\d+)\s*%/);
    return m ? +m[1] : null;
  }
  // The slider runs 0–100: from 25% up, value = speed / 1.75; below that, 0 → 15%, 14.29 → 25%.
  const sliderValue = (pct) => (pct >= 25 ? pct / 1.75 : ((pct - 15) / 10) * (25 / 1.75));
  let busySetting = false;
  async function setSpeed(pct) {
    if (busySetting) return;
    busySetting = true;
    try {
      if (PRESETS[pct]) {
        const d = PRESETS[pct];
        document.dispatchEvent(new KeyboardEvent('keydown', { key: String(d), code: 'Digit' + d, altKey: true, bubbles: true, cancelable: true }));
      } else {
        const btn = document.getElementById('control-speed');
        if (!btn) return;
        btn.click();
        await new Promise((r) => setTimeout(r, 60));
        const range = document.querySelector('input[type="range"][aria-label="Speed"]');
        if (range) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(range, String(sliderValue(pct)));
          range.dispatchEvent(new Event('input', { bubbles: true }));
          range.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 30));
        }
        if (document.querySelector('input[type="range"][aria-label="Speed"]')) btn.click();   // close the popup
      }
    } finally {
      setTimeout(() => { busySetting = false; }, 250);
    }
  }

  // ---- Original (YouTube) audio: setting the video's own speed ---------------------------
  // Songsterr rebuilds the YouTube player whenever its speed goes from under 50% to 50%+,
  // which stops playback for ~3 s. Changing the video's rate directly doesn't.
  let ytRate = null, ytOverride = false, ytLastSend = 0;
  window.addEventListener('message', (e) => {
    if (!/youtube/.test(e.origin || '')) return;
    try {
      const d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      if (d && d.info && typeof d.info.playbackRate === 'number') ytRate = d.info.playbackRate;
    } catch (_) {}
  });
  const ytFrame = () => [...document.querySelectorAll('iframe')].find((f) => /youtube/.test(f.src || ''));
  function originalAudio() {
    // The source button offers to switch to the synth ("Songsterr Engine") while original audio plays.
    const lbl = document.getElementById('control-source')?.getAttribute('aria-label') || '';
    return /Songsterr Engine/i.test(lbl) && !!ytFrame();
  }
  const ytStep = (pct) => Math.floor(pct / 5 + 1e-6) * 0.05;   // YouTube speeds go in 0.05 steps
  function setVideoRate(pct) {
    const f = ytFrame();
    if (!f || !f.contentWindow) return;
    f.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'setPlaybackRate', args: [ytStep(pct)], id: 1, channel: 'widget' }), '*');
    ytLastSend = performance.now();
  }
  // True when the calm and busy speeds sit on both sides of 50% with original audio.
  const straddles = () => originalAudio() && Math.min(calmSpeed, busySpeed) < 50 && Math.max(calmSpeed, busySpeed) >= 50;
  function endOverride() {
    if (!ytOverride) return;
    ytOverride = false;
    const cur = currentSpeed();
    if (cur != null && ytFrame()) setVideoRate(cur);   // hand the video back to Songsterr's speed
  }

  // ---- Playback control loop --------------------------------------------------------
  const LOOKAHEAD = 0.9;   // switch when this far through the bar before a change
  let lastCursor = null, lastMove = 0;
  function control() {
    if (!enabled || !tab.tracks) { endOverride(); return; }
    const p = buildPlan();
    if (!p.counts.length) return;
    const c = cursorPosition();
    const now = performance.now();
    if (c) {
      const key = c.bar + ':' + c.x.toFixed(1);
      if (key !== lastCursor) { lastCursor = key; lastMove = now; }
    }
    const playing = c && now - lastMove < 600;
    if (!playing) return;
    const target = c.frac >= LOOKAHEAD ? c.bar + 1 : c.bar;
    const want = p.busy[target] ? busySpeed : calmSpeed;
    const cur = currentSpeed();
    if (straddles()) {
      // Keep Songsterr at the lower speed (going down across 50% is smooth) and set the video's rate.
      const low = Math.min(calmSpeed, busySpeed);
      if (cur != null && Math.abs(cur - low) >= 1) { setSpeed(low); return; }
      ytOverride = true;
      if ((ytRate == null || Math.abs(ytRate - ytStep(want)) > 0.01) && now - ytLastSend > 300) setVideoRate(want);
      return;
    }
    endOverride();
    if (cur != null && Math.abs(cur - want) >= 1) setSpeed(want);
  }

  // ---- Busy-bar marks on the tab -------------------------------------------------------
  const css = document.createElement('style');
  css.textContent = `
    .tzs-marks { position: absolute; left: 0; right: 0; top: 0; height: 0; pointer-events: none; }
    .tzs-marks i { position: absolute; height: 4px; border-radius: 2px; background: rgba(249,115,22,.75); }
    #tzs-toggle { position: fixed; top: 8px; right: 46px; z-index: 2147483646; transform-origin: 100% 0;
      font: 13px/1.3 system-ui, sans-serif; color: #fff; }
    #tzs-toggle > button { all: unset; cursor: pointer; display: block; margin-left: auto; width: 30px; height: 30px;
      border-radius: 50%; background: rgba(20,20,24,.75); text-align: center; line-height: 30px; font-size: 15px;
      box-shadow: 0 2px 8px rgba(0,0,0,.25); }
    #tzs-toggle.on > button { background: rgba(234,88,12,.9); }
    #tzs-toggle .tzs-menu { display: none; margin-top: 6px; padding: 10px 12px; border-radius: 10px; min-width: 250px;
      background: rgba(20,20,24,.92); box-shadow: 0 4px 16px rgba(0,0,0,.3); }
    #tzs-toggle.open .tzs-menu { display: block; }
    #tzs-toggle .row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 4px 0; }
    #tzs-toggle select, #tzs-toggle input[type=number] { font: inherit; width: 70px; }
    #tzs-toggle .note { opacity: .65; font-size: 11px; padding-top: 6px; }
    #tzs-toggle .step button { all: unset; cursor: pointer; width: 20px; text-align: center; border-radius: 4px; background: rgba(255,255,255,.15); }
    #tzs-toggle .swatch { display: inline-block; width: 14px; height: 4px; border-radius: 2px; background: rgba(249,115,22,.9); vertical-align: middle; }`;
  (document.head || document.documentElement).appendChild(css);

  let lastMarks = 0;
  function drawMarks() {
    const tabEl = document.getElementById('tablature');
    if (!tabEl) return;
    const used = new Set();
    if (enabled && tab.tracks) {
      const p = buildPlan();
      for (const { svg, bars } of tabLines()) {
        const wrap = svg.parentElement;
        used.add(wrap);
        const r = svg.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
        const vb = svg.viewBox && svg.viewBox.baseVal;
        if (!r.width || !vb || !vb.width) continue;
        const scale = r.width / vb.width;
        const sig = p.sig + '|' + bars.map((b) => b.n).join(',') + '|' + Math.round(r.width) + '|' + Math.round(r.top - wr.top);
        let layer = wrap.querySelector(':scope > .tzs-marks');
        if (layer && layer.dataset.sig === sig) continue;
        if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
        if (!layer) { layer = document.createElement('div'); layer.className = 'tzs-marks'; wrap.appendChild(layer); }
        layer.dataset.sig = sig;
        layer.textContent = '';
        layer.style.top = (r.top - wr.top - 2).toFixed(1) + 'px';
        bars.forEach((b, k) => {
          if (!p.busy[b.n]) return;
          const x1 = k + 1 < bars.length ? bars[k + 1].x : vb.x + vb.width;
          const i = document.createElement('i');
          i.style.left = ((b.x - vb.x) * scale + (r.left - wr.left)).toFixed(1) + 'px';
          i.style.width = Math.max(4, (x1 - b.x) * scale - 2).toFixed(1) + 'px';
          i.title = `Busy bar (${p.counts[b.n]} notes): plays at ${busySpeed}%`;
          layer.appendChild(i);
        });
      }
    }
    // Songsterr reuses line containers; drop marks whose line has gone (or all, when off).
    for (const l of tabEl.querySelectorAll('.tzs-marks')) if (!used.has(l.parentElement)) l.remove();
  }

  // ---- Panel ------------------------------------------------------------------------------
  let panel = null;
  const SPEED_CHOICES = [15, 25, 33, 40, 50, 60, 66, 75, 80, 85, 90, 100, 110, 125, 150, 175];
  function speedSelect(name, val) {
    const opts = [...new Set([...SPEED_CHOICES, val])].sort((a, b) => a - b)
      .map((s) => `<option value="${s}"${s === val ? ' selected' : ''}>${s}%</option>`).join('');
    return `<select data-k="${name}">${opts}</select>`;
  }
  function renderPanel() {
    if (!document.getElementById('song-ttl')) { if (panel) panel.style.display = 'none'; return; }
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'tzs-toggle';
      panel.innerHTML = `<button title="Adaptive speed">⏱</button><div class="tzs-menu">
        <div class="row"><label><input type="checkbox" data-k="enabled"> Adaptive speed</label></div>
        <div class="row">Calm bars ${speedSelect('calm', calmSpeed)}</div>
        <div class="row">Busy bars <span class="swatch"></span> ${speedSelect('busy', busySpeed)}</div>
        <div class="row">Busy = <span class="step"><button data-a="minus">−</button> <b class="thr"></b>+ notes/bar <button data-a="plus">+</button></span></div>
        <div class="row"><label><input type="checkbox" data-k="singles"> Include single busy bars (fills)</label></div>
        <div class="note tzs-info"></div></div>`;
      panel.querySelector('button').addEventListener('click', (e) => { panel.classList.toggle('open'); e.stopPropagation(); });
      panel.addEventListener('click', (e) => {
        e.stopPropagation();
        const a = e.target.dataset && e.target.dataset.a;
        if (!a || !plan.counts.length) return;
        const t = Math.max(1, plan.threshold + (a === 'plus' ? 1 : -1));
        store.set('threshold:' + songKey(), t);
      });
      panel.addEventListener('change', (e) => {
        const k = e.target.dataset.k;
        if (k === 'enabled') { enabled = e.target.checked; store.set('enabled', enabled); }
        if (k === 'calm') { calmSpeed = +e.target.value; store.set('calm', calmSpeed); }
        if (k === 'busy') { busySpeed = +e.target.value; store.set('busy', busySpeed); }
        if (k === 'singles') { includeSingles = e.target.checked; store.set('singles', includeSingles); }
      });
      panel.addEventListener('keydown', (e) => e.stopPropagation());   // keep Songsterr's shortcuts out of the selects
      document.addEventListener('click', () => panel.classList.remove('open'));
      document.body.appendChild(panel);
    }
    panel.style.display = '';
    panel.style.transform = `scale(${1 / zoom})`;
    panel.classList.toggle('on', enabled);
    const cb = panel.querySelector('[data-k="enabled"]');
    if (cb.checked !== enabled) cb.checked = enabled;
    const cs = panel.querySelector('[data-k="singles"]');
    if (cs.checked !== includeSingles) cs.checked = includeSingles;
    const p = tab.tracks ? buildPlan() : null;
    const thr = panel.querySelector('.thr');
    const tTxt = p && p.counts.length ? String(p.threshold) : '…';
    if (thr.textContent !== tTxt) thr.textContent = tTxt;
    const info = panel.querySelector('.tzs-info');
    let msg = '';
    if (p && p.counts.length) {
      const nBusy = p.busy.filter(Boolean).length, nBars = p.counts.length - 1;
      msg = `${nBusy} of ${nBars} bars are busy (marked orange). Speed only changes while playing.`;
      if (enabled && straddles()) msg += ` With the original audio, Songsterr's speed button stays at ${Math.min(calmSpeed, busySpeed)}% and the video's own speed is switched instead (avoids Songsterr's restart when going above 50%).`;
    }
    if (info.textContent !== msg) info.textContent = msg;
  }

  // ---- Main loop -------------------------------------------------------------------------
  function tick() {
    const tb = performance.getEntriesByType('resource').map((e) => e.name.split('?')[0])
      .filter((u) => /cloudfront\.net\/\d+\/\d+\/[^/]+\/\d+\.json$/.test(u)).pop();
    if (tb) {
      const base = tb.replace(/\d+\.json$/, '');
      if (base !== tab.key) loadTab(base);
    }
    try { control(); } catch (_) {}
    const now = performance.now();
    if (now - lastMarks > 300) { lastMarks = now; try { drawMarks(); } catch (_) {} try { renderPanel(); } catch (_) {} }
  }
  setInterval(tick, 100);
})();
