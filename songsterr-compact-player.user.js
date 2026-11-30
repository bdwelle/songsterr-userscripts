// ==UserScript==
// @name         Songsterr Compact Player
// @namespace    bowen.songsterr.compactplayer
// @version      1.0
// @description  Shrinks or hides the YouTube video in Songsterr's control panel so the panel takes less room and you see more of the tab. The audio keeps playing.
// @match        https://www.songsterr.com/*
// @homepageURL  https://github.com/bdwelle/songsterr-userscripts
// @updateURL    https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-compact-player.user.js
// @downloadURL  https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-compact-player.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/*
 * When the original (YouTube) audio is playing, Songsterr's control panel shows
 * the video full width above the playback buttons. This adds a button to the
 * row above the video ("Full mix", 📎, ⚑) that cycles the video size:
 *
 *   Normal → Small (a thumbnail beside that row) → Hidden (audio only) → Normal
 *
 * Small makes the panel about 45% shorter; Hidden about 55% shorter. The
 * choice is remembered. Only the panel's contents change, so this works
 * alongside the other Songsterr userscripts (including Tab Zoom, which scales
 * the panel as a whole).
 */
(function () {
  'use strict';

  const KEY = 'tzVideo:size';
  const SIZES = ['normal', 'small', 'hidden'];
  let size = (() => { try { return SIZES.includes(localStorage.getItem(KEY)) ? localStorage.getItem(KEY) : 'small'; } catch (_) { return 'small'; } })();

  // The panel row that holds the video: [class*="_panel"] > [actions row] + [class*="_video"] > #youtube-container
  const PANEL = '#controls [class*="_panel"]:has(> [class*="_video"] #youtube-container)';
  const css = document.createElement('style');
  css.textContent = `
    /* Small: thumbnail to the right of the "Full mix" row */
    html[data-tzv="small"] ${PANEL} { flex-direction: row !important; align-items: center !important; gap: 8px; }
    html[data-tzv="small"] ${PANEL} > [class*="_actions"] { flex: 1 1 0; min-width: 0; flex-wrap: wrap; gap: 6px !important; }
    html[data-tzv="small"] ${PANEL} > [class*="_actions"] > #video-type-select { flex: 1 1 100%; width: 100% !important; max-width: none; }
    html[data-tzv="small"] ${PANEL} > [class*="_video"] { width: 144px !important; height: 81px !important; flex: 0 0 144px; margin: 0 !important; }
    /* Hidden: the video stays in the page (so it keeps playing) but takes no room */
    html[data-tzv="hidden"] ${PANEL} > [class*="_video"] { height: 1px !important; width: 1px !important; margin: 0 !important;
      opacity: 0 !important; pointer-events: none; overflow: hidden; flex: 0 0 1px; }
    /* The size button */
    #tzv-btn { flex: 0 0 auto; }
    #tzv-btn svg { width: 15px; height: 11px; display: block; }`;
  (document.head || document.documentElement).appendChild(css);

  const ICONS = {
    normal: '<svg viewBox="0 0 15 11" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="0.75" y="0.75" width="13.5" height="9.5" rx="1.5"/></svg>',
    small: '<svg viewBox="0 0 15 11" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="0.75" y="0.75" width="13.5" height="9.5" rx="1.5" stroke-dasharray="2 2"/><rect x="7" y="5" width="6" height="4" rx="0.8" fill="currentColor" stroke="none"/></svg>',
    hidden: '<svg viewBox="0 0 15 11" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="0.75" y="0.75" width="13.5" height="9.5" rx="1.5"/><path d="M1.5 10 L13.5 1"/></svg>',
  };
  const LABEL = { normal: 'Video: normal size', small: 'Video: small', hidden: 'Video: hidden (audio keeps playing)' };
  const NEXT = { normal: 'small', small: 'hidden', hidden: 'normal' };

  function apply() {
    document.documentElement.dataset.tzv = size;
    const b = document.getElementById('tzv-btn');
    if (b && b.dataset.size !== size) {
      b.dataset.size = size;
      b.innerHTML = ICONS[size];
      b.title = LABEL[size] + ' — click to change';
      b.setAttribute('aria-label', b.title);
    }
  }

  // Keep a button in the row above the video. Songsterr re-renders that row
  // (e.g. when the video appears or the panel is rebuilt), so check often.
  function ensureButton() {
    const panel = document.querySelector(PANEL);
    const actions = panel && panel.querySelector(':scope > [class*="_actions"]');
    const existing = document.getElementById('tzv-btn');
    if (!actions) { if (existing) existing.remove(); return; }
    if (existing && existing.parentElement === actions) return;
    if (existing) existing.remove();
    const like = actions.querySelector(':scope > button');
    const b = document.createElement('button');
    b.id = 'tzv-btn';
    b.type = 'button';
    if (like) b.className = like.className;   // look like the 📎 and ⚑ buttons
    b.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      size = NEXT[size];
      try { localStorage.setItem(KEY, size); } catch (_) {}
      apply();
    });
    actions.appendChild(b);
    delete b.dataset.size;
    apply();
  }

  apply();
  setInterval(ensureButton, 300);
})();
