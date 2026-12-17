// ==UserScript==
// @name         Songsterr Tab-Only Zoom
// @namespace    bowen.songsterr.tabzoom
// @version      4.0
// @description  Use normal browser zoom (Cmd/Ctrl +/-) on Songsterr; this keeps the control panel, YouTube video and bottom bar at their normal size so only the tab gets bigger, and stops the tab reflowing when the video appears.
// @match        https://www.songsterr.com/*
// @homepageURL  https://github.com/bdwelle/songsterr-userscripts
// @updateURL    https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-tab-zoom.user.js
// @downloadURL  https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-tab-zoom.user.js
// @grant        none
// @run-at       document-start
// ==/UserScript==

/*
 * How it works:
 * 1. Songsterr lays the tab out from the browser window's width, so browser
 *    zoom is what makes the notes bigger and re-wraps the bars. This script
 *    detects the zoom level and visually shrinks the floating overlays by the
 *    same amount, anchored to the window's bottom corners.
 * 2. When the YouTube video appears, Songsterr tells its tab-drawing engine
 *    (a Web Worker) to reserve a column for the panel, which redraws the tab
 *    narrower. The script rewrites that message to "no column", so the tab
 *    keeps its layout and the video panel sits over the tab's corner instead.
 *    This must run before Songsterr starts, hence @run-at document-start.
 *    If a Songsterr update changes that message, this part simply stops
 *    having an effect; the rest keeps working.
 */
(function () {
  'use strict';

  // ---- 2. Stop the video column reflow ----------------------------------
  const origPostMessage = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (msg, ...rest) {
    if (msg && msg.message === 'draw/setControlsColumn' && msg.payload === 'video') {
      msg = { ...msg, payload: null };
    }
    return origPostMessage.call(this, msg, ...rest);
  };

  // The page also adds a right margin for that column; remove it.
  const style = document.createElement('style');
  style.textContent = '[class*="paneWithControlsColumn"] { margin-right: 0 !important; }';
  (document.head || document.documentElement).appendChild(style);

  // ---- 1. Keep overlays at normal size under browser zoom ---------------
  // Floating overlays, and which bottom corner of the window each one hugs.
  const OVERLAYS = [
    { sel: '#controls', corner: 'right' },                          // control panel + YouTube video
    { sel: '[class*="controlsTopPanelRow"]', corner: 'right' },     // star / Tab menu row above it
    { sel: '[class*="bottomBar"]', corner: 'left' },                // profile / Inbox / Search bar
  ];

  // Chrome's zoom steps, used to snap the measured ratio.
  const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

  function browserZoom() {
    // outerWidth is in screen pixels; innerWidth shrinks as you zoom in.
    const raw = window.outerWidth / window.innerWidth;
    if (!isFinite(raw) || raw <= 0) return 1;
    let best = 1;
    for (const s of STEPS) if (Math.abs(s - raw) < Math.abs(best - raw)) best = s;
    return best;
  }

  let zoom = browserZoom();
  window.addEventListener('resize', () => { zoom = browserZoom(); });

  function update() {
    const W = window.innerWidth, H = window.innerHeight;
    for (const o of OVERLAYS) {
      for (const el of document.querySelectorAll(o.sel)) {
        if (getComputedStyle(el).position !== 'fixed') continue;
        if (zoom === 1) {
          if (el.dataset.tzScaled) {
            el.style.transform = el.style.transformOrigin = '';
            delete el.dataset.tzScaled;
          }
          continue;
        }
        // Scale about the window's bottom-left or bottom-right corner, expressed
        // in the element's own coordinates (offset* ignore transforms).
        const ax = o.corner === 'right' ? W : 0;
        const origin = `${ax - el.offsetLeft}px ${H - el.offsetTop}px`;
        const tf = `scale(${1 / zoom})`;
        if (el.style.transformOrigin !== origin) el.style.transformOrigin = origin;
        if (el.style.transform !== tf) el.style.transform = tf;
        el.dataset.tzScaled = '1';
      }
    }
  }

  // Keep anchors in step as the panel folds, unfolds or shows the video.
  function loop() {
    update();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
