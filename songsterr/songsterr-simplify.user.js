// ==UserScript==
// @name         Songsterr Simplified Tab
// @namespace    bowen.songsterr.simplify
// @version      1.0
// @description  Shows (and synth-plays) a simplified version of a Songsterr tab: no ghost notes, or only the notes on 8th notes or on the beat. Every note it keeps is an original note at its original time, so it still lines up with the recording.
// @match        https://www.songsterr.com/*
// @homepageURL  https://github.com/bdwelle/songsterr-userscripts
// @updateURL    https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-simplify.user.js
// @downloadURL  https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-simplify.user.js
// @grant        none
// @run-at       document-start
// ==/UserScript==

/*
 * How it works:
 *  - Songsterr downloads each track as JSON and draws the tab from it. This
 *    script rewrites that JSON on the way in, so Songsterr draws (and the
 *    synth plays) the simplified version. Nothing is changed on Songsterr's
 *    side; pick "Original" to get the real tab back.
 *  - Levels (chosen per song with the ½ button, top right; the page reloads):
 *      1  No ghost notes   dead notes (x) and grace notes become rests;
 *                          slides and hammer-ons become plain plucked notes
 *      2  No 16th runs     level 1, and a note between 8th notes is dropped
 *                          when another note is less than an 8th away (fast
 *                          runs); a lone syncopated 16th stays
 *      3  8th notes        level 1, and every note between 8th notes is dropped
 *      4  Quarter notes    level 1, and only notes on the beat are kept
 *  - Notes are only ever removed, never moved, so what's left is still in
 *    time with the original recording. At levels 2–3 a kept short note is
 *    drawn up to the next 8th / beat when the notes after it were dropped,
 *    and leftover gaps are written as tidy rests.
 *  - Vocal and drum tracks are left alone. Bars with tuplets only get the
 *    level 1 clean-up.
 */
(function () {
  'use strict';

  // ---- Settings (per song) ------------------------------------------------------
  const songIdFromPath = () => (location.pathname.match(/-s(\d+)(?:t\d+)?\/?$/) || [])[1] || '';
  const key = (id) => 'tzSimplify:level:' + id;
  const getLevel = (id) => { try { const v = +localStorage.getItem(key(id)); return v >= 1 && v <= 4 ? v : 0; } catch (_) { return 0; } };
  const setLevel = (id, v) => { try { v ? localStorage.setItem(key(id), String(v)) : localStorage.removeItem(key(id)); } catch (_) {} };
  const LEVELS = ['Original tab', 'No ghost notes', 'No 16th runs', '8th notes', 'Quarter notes'];
  const GRID = [0, 0, 1 / 8, 1 / 8, 1 / 4];   // grid (in whole notes) that kept notes start on
  const RUNS_ONLY = 2;   // at this level an off-grid note is dropped only when it's part of a run

  const stats = { level: 0, songId: '', changed: {} };   // changed: partId -> bars changed

  // ---- Durations ------------------------------------------------------------------
  const EPS = 1e-9;
  const len = (b) => b.duration[0] / b.duration[1];
  // Standard values, longest first: whole … 32nd, plain and dotted.
  const VALUES = [];
  for (let k = 0; k <= 5; k++) {
    const d = 2 ** k;
    VALUES.push({ len: 1 / d, duration: [1, d], type: d });
    if (k < 5) VALUES.push({ len: 3 / (2 * d * 2), duration: [3, d * 4], type: d * 2, dots: 1 });
  }
  VALUES.sort((a, b) => b.len - a.len);
  function exactValue(L) { return VALUES.find((v) => Math.abs(v.len - L) < EPS) || null; }
  function largestValue(L) { return VALUES.find((v) => v.len <= L + EPS) || null; }
  const plainValues = VALUES.filter((v) => !v.dots);
  // Rests from pos to pos+L, each on a boundary of its own length (clean notation).
  function restsFor(pos, L) {
    const out = [];
    let guard = 0;
    while (L > EPS && guard++ < 64) {
      const v = plainValues.find((x) => x.len <= L + EPS && Math.abs(pos / x.len - Math.round(pos / x.len)) < 1e-6)
        || plainValues[plainValues.length - 1];
      out.push({ duration: v.duration.slice(), notes: [{ rest: true }], rest: true, type: v.type });
      pos += v.len; L -= v.len;
    }
    return out;
  }
  function withValue(beat, v) {
    const b = { ...beat, duration: v.duration.slice(), type: v.type };
    if (v.dots) b.dots = v.dots; else delete b.dots;
    return b;
  }

  // ---- Simplifying one voice of one bar ------------------------------------------------
  const isOnGrid = (pos, g) => !g || Math.abs(pos / g - Math.round(pos / g)) < 1e-6;
  function cleanNotes(notes) {
    // Level 1: drop dead notes and grace notes; play slides / hammer-ons as plain notes.
    return (notes || []).filter((n) => !n.rest && !n.dead && !n.graceNote && !n.grace).map((n) => {
      const c = { ...n };
      delete c.slide; delete c.hp; delete c.ghost;
      return c;
    });
  }
  function simplifyVoice(voice, level) {
    const beats = voice.beats || [];
    if (!beats.length) return false;
    const pow2 = (n) => n > 0 && (n & (n - 1)) === 0;
    const hasTuplet = beats.some((b) => b.tuplet || b.tupletStart || b.tupletStop || !b.duration
      || ![1, 3].includes(b.duration[0]) || !pow2(b.duration[1]));
    const g = hasTuplet ? 0 : GRID[level];

    // Pass 1: decide what each beat becomes.
    let pos = 0;
    const items = beats.map((b) => {
      const it = { b, pos, len: len(b), kind: 'rest' };
      pos += it.len;
      if (!b.rest) {
        it.isTie = (b.notes || []).length && b.notes.every((n) => n.tie);
        if (!it.isTie) it.notes = cleanNotes(b.notes);
      }
      return it;
    });
    const total = pos;
    const onsets = items.filter((it) => it.notes && it.notes.length).map((it) => it.pos);
    const inRun = (p) => onsets.some((q) => q !== p && Math.abs(q - p) < 1 / 8 - EPS);
    let prevKept = false;
    for (const it of items) {
      if (it.b.rest) { prevKept = false; continue; }
      if (it.isTie) { it.kind = prevKept ? 'tie' : 'rest'; continue; }
      const keep = it.notes.length && (isOnGrid(it.pos, g) || (level === RUNS_ONLY && !hasTuplet && !inRun(it.pos)));
      if (keep) it.kind = 'note';
      prevKept = !!keep;
    }

    // Nothing to change?
    const changed = items.some((it) => (it.kind === 'rest') !== !!it.b.rest
      || (it.kind === 'note' && JSON.stringify(it.notes) !== JSON.stringify(it.b.notes)));
    if (!changed) return false;

    if (hasTuplet) {
      // Keep the rhythm exactly; only swap dropped beats for rests of the same length.
      voice.beats = items.map((it) => {
        if (it.kind === 'note') return { ...it.b, notes: it.notes };
        if (it.kind === 'tie') return it.b;
        const r = { ...it.b, notes: [{ rest: true }], rest: true };
        return r;
      });
      return true;
    }

    // Pass 2: rebuild the bar from the kept beats, with tidy rests in the gaps.
    const kept = items.filter((it) => it.kind !== 'rest');
    const out = [];
    let at = 0;
    kept.forEach((it, i) => {
      if (it.pos > at + EPS) out.push(...restsFor(at, it.pos - at));
      const nextPos = i + 1 < kept.length ? kept[i + 1].pos : total;
      const nextIsTie = i + 1 < kept.length && kept[i + 1].kind === 'tie';
      let L = it.len;
      // Stretch to the next grid line (8th / beat) when the notes after it were dropped.
      if (it.kind === 'note' && !nextIsTie && g) L = Math.max(L, Math.ceil((it.pos + L) / g - 1e-6) * g - it.pos);
      L = Math.min(L, nextPos - it.pos);
      const v = exactValue(L) || largestValue(L);
      const base = it.kind === 'note' ? { ...it.b, notes: it.notes } : { ...it.b };
      out.push(withValue(base, v));
      at = it.pos + v.len;
    });
    if (total > at + EPS) out.push(...restsFor(at, total - at));

    // Beams: join runs of 8ths-or-shorter within the same beat (quarter note).
    for (const b of out) { delete b.beamStart; delete b.beamStop; }
    let p = 0;
    const placed = out.map((b) => { const r = { b, pos: p }; p += len(b); return r; });
    let i = 0;
    while (i < placed.length) {
      const q = Math.floor(placed[i].pos * 4 + EPS);
      let j = i;
      while (j + 1 < placed.length && Math.floor(placed[j + 1].pos * 4 + EPS) === q && placed[j + 1].b.type >= 8) j++;
      let s = i, e = j;
      while (s <= e && (placed[s].b.rest || placed[s].b.type < 8)) s++;
      while (e >= s && placed[e].b.rest) e--;
      if (e > s) { placed[s].b.beamStart = true; placed[e].b.beamStop = true; }
      i = j + 1;
    }
    voice.beats = out;
    return true;
  }

  function simplifyTrack(track, level) {
    if (!track || !Array.isArray(track.measures)) return track;
    const name = (track.name || '') + ' ' + (track.instrument || '');
    if (track.newLyrics || /vocal|voice|drum|percussion/i.test(name) || track.tuningFlat) return track;
    let n = 0;
    for (const m of track.measures) {
      let any = false;
      for (const v of m.voices || []) { try { if (simplifyVoice(v, level)) any = true; } catch (_) {} }
      if (any) n++;
    }
    stats.changed[track.partId] = n;
    return track;
  }

  // ---- Rewriting the track downloads ------------------------------------------------------
  const TRACK_URL = /cloudfront\.net\/(\d+)\/\d+\/[^/?]+\/\d+\.json(\?|$)/;
  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    const res = await origFetch.apply(this, arguments);
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const m = url.match(TRACK_URL);
      if (!m || !res.ok) return res;
      const level = getLevel(m[1]);
      stats.songId = m[1]; stats.level = level;
      if (!level) return res;
      const data = await res.clone().json();
      const out = simplifyTrack(data, level);
      return new Response(JSON.stringify(out), { status: res.status, statusText: res.statusText, headers: { 'content-type': 'application/json' } });
    } catch (_) {
      return res;
    }
  };

  // ---- Button and menu ---------------------------------------------------------------------
  const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
  function browserZoom() {
    const raw = window.outerWidth / window.innerWidth;
    if (!isFinite(raw) || raw <= 0) return 1;
    let best = 1;
    for (const s of STEPS) if (Math.abs(s - raw) < Math.abs(best - raw)) best = s;
    return best;
  }
  function ui() {
    const css = document.createElement('style');
    css.textContent = `
      #tzsimp { position: fixed; top: 8px; right: 84px; z-index: 2147483646; transform-origin: 100% 0;
        font: 13px/1.3 system-ui, sans-serif; color: #fff; }
      #tzsimp > button { all: unset; cursor: pointer; display: block; margin-left: auto; width: 30px; height: 30px;
        border-radius: 50%; background: rgba(20,20,24,.75); text-align: center; line-height: 30px; font-size: 14px; font-weight: 600;
        box-shadow: 0 2px 8px rgba(0,0,0,.25); }
      #tzsimp.on > button { background: rgba(22,163,74,.92); }
      #tzsimp .menu { display: none; margin-top: 6px; padding: 8px 12px; border-radius: 10px; min-width: 230px;
        background: rgba(20,20,24,.92); box-shadow: 0 4px 16px rgba(0,0,0,.3); }
      #tzsimp.open .menu { display: block; }
      #tzsimp label { display: block; padding: 3px 0; cursor: pointer; }
      #tzsimp .note { opacity: .65; font-size: 11px; padding-top: 6px; max-width: 230px; }
      #tzsimp-badge { position: fixed; top: 8px; left: 50%; transform: translateX(-50%); z-index: 2147483645;
        padding: 3px 10px; border-radius: 12px; background: rgba(22,163,74,.92); color: #fff;
        font: 12px/1.3 system-ui, sans-serif; pointer-events: none; }`;
    document.head.appendChild(css);

    const box = document.createElement('div');
    box.id = 'tzsimp';
    box.innerHTML = `<button title="Simplified tab">½</button><div class="menu">
      ${LEVELS.map((l, i) => `<label><input type="radio" name="tzsimp" value="${i}"> ${l}</label>`).join('')}
      <div class="note"></div></div>`;
    box.querySelector('button').addEventListener('click', (e) => { box.classList.toggle('open'); e.stopPropagation(); });
    box.addEventListener('click', (e) => e.stopPropagation());
    box.addEventListener('keydown', (e) => e.stopPropagation());
    box.addEventListener('change', (e) => {
      const id = songIdFromPath();
      if (!id) return;
      setLevel(id, +e.target.value);
      location.reload();   // Songsterr only reads the tab on load
    });
    document.addEventListener('click', () => box.classList.remove('open'));
    document.body.appendChild(box);
    const badge = document.createElement('div');
    badge.id = 'tzsimp-badge';
    document.body.appendChild(badge);

    setInterval(() => {
      const id = songIdFromPath();
      const onSong = !!document.getElementById('song-ttl') && !!id;
      box.style.display = onSong ? '' : 'none';
      const level = onSong ? getLevel(id) : 0;
      // The tab on screen was simplified at load time; if the setting changed since, say so.
      const shown = stats.songId === id ? stats.level : level;
      box.classList.toggle('on', shown > 0);
      box.style.transform = `scale(${1 / browserZoom()})`;
      for (const r of box.querySelectorAll('input')) r.checked = +r.value === level;
      const partEl = document.querySelector('[data-part-id]');
      const part = partEl ? partEl.getAttribute('data-part-id') : null;
      const n = part != null && stats.changed[part] != null ? stats.changed[part] : null;
      const note = box.querySelector('.note');
      const msg = shown ? `Showing a simplified tab${n != null ? ` (${n} bars changed in this part)` : ''}. Kept notes are at their original times, so it still fits the recording.`
        : 'Every simplified level keeps only original notes at their original times.';
      if (note.textContent !== msg) note.textContent = msg;
      const btxt = onSong && shown ? `Simplified tab: ${LEVELS[shown]}` : '';
      if (badge.textContent !== btxt) badge.textContent = btxt;
      badge.style.display = btxt ? '' : 'none';
    }, 400);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ui); else ui();
})();
