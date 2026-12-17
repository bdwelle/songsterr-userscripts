// ==UserScript==
// @name         Facebook Ad Hider
// @namespace    https://github.com/local/facebook-ad-hider
// @version      1.7.0
// @description  Hides Facebook ads (feed + right rail), "Suggested for you" posts, posts from pages/groups you do not follow, and posts labelled "AI content".
// @match        https://www.facebook.com/*
// @match        https://web.facebook.com/*
// @homepageURL  https://github.com/bdwelle/userscripts/tree/main/facebook
// @updateURL    https://raw.githubusercontent.com/bdwelle/userscripts/main/facebook/facebook-ad-hider.user.js
// @downloadURL  https://raw.githubusercontent.com/bdwelle/userscripts/main/facebook/facebook-ad-hider.user.js
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------
  const CONFIG = {
    hideSuggested: true,   // also hide "Suggested for you" / "People you may know" / Reels suggestions
    hideRightRailAds: true,
    hideFollowPrompts: true, // posts from pages/groups you don't follow (header shows a "Follow" or "Join" button)
    hideAIContent: true,     // posts Facebook labels "AI content" / "AI info" / "Made with AI"
    debug: false,          // true = outline ads in red instead of hiding them, and log to console
    lookaheadScreens: 3,   // check posts from 1 screen above to this many screens below the top of the window
  };

  // "Sponsored" in a range of languages (lowercase, no spaces).
  const SPONSORED_WORDS = [
    'sponsored', 'gesponsert', 'sponsorisé', 'sponsorisée', 'patrocinado', 'patrocinada',
    'sponsorizzato', 'sponsorizzata', 'gesponsord', 'sponsrad', 'sponset', 'sponsoreret',
    'sponsoroitu', 'sponsorowane', 'sponzorováno', 'sponzorované', 'szponzorált',
    'реклама', 'спонсорство', 'χορηγούμενη', 'sponsorlu', 'disponsori', 'bersponsor',
    'được tài trợ', 'ได้รับการสนับสนุน', '広告', '赞助内容', '贊助', '광고', 'مُموَّل', 'ممول',
    'ממומן', 'प्रायोजित', 'publicidad', 'patrocinat', 'babestua',
  ].map(normalize);

  // Short "Ad" labels (Facebook's newer style). These must match EXACTLY,
  // so "Add friend", "Adam", etc. never trigger.
  const AD_WORDS = [
    'ad', 'ads', 'anzeige', 'werbung', 'publicité', 'pub', 'anuncio', 'annuncio',
    'advertentie', 'annons', 'annonce', 'reklam', 'reklama', 'mainos', 'hirdetés',
    'διαφήμιση', 'إعلان', 'מודעה', 'विज्ञापन', 'iklan', 'quảngcáo', 'โฆษณา', '广告', '廣告',
  ].map(normalize);

  const SUGGESTED_PHRASES = [
    'suggested for you', 'people you may know', 'reels and short videos',
    'suggested groups',
  ];

  const ATTR_HIDDEN = 'data-fbah-hidden';

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  function normalize(s) {
    return (s || '').toLowerCase().replace(/[\s​-‍﻿ ·]+/g, '');
  }

  function isSponsoredText(s) {
    if (!s) return false;
    // Labels look like "Ad · 🌐" or "Sponsored · Paid for by ..." — only the
    // part before the first separator matters.
    const first = normalize(String(s).split(/[·•|]/)[0]);
    if (!first || first.length > 40) return false;
    if (AD_WORDS.includes(first)) return true;
    return SPONSORED_WORDS.some((w) => first === w || first.startsWith(w));
  }

  function log(...args) {
    if (CONFIG.debug) console.log('[FB Ad Hider]', ...args);
  }

  function hide(el, reason) {
    if (!el || el.hasAttribute(ATTR_HIDDEN)) return;
    el.setAttribute(ATTR_HIDDEN, reason);
    if (CONFIG.debug) {
      el.style.outline = '3px solid red';
      el.style.opacity = '0.4';
    } else {
      el.style.setProperty('display', 'none', 'important');
    }
    log('Hid element:', reason, el);
  }

  // Facebook scrambles the "Sponsored" label: real letters are mixed with
  // decoy letters that are hidden, positioned off the line, or reordered with
  // CSS. Reconstruct the text the user actually sees by keeping only text
  // nodes that render on the label's line, sorted left-to-right.
  function visibleText(el) {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return '';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const parts = [];
    const range = document.createRange();
    let node;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue.trim()) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      const cs = getComputedStyle(parent);
      if (cs.display === 'none' || cs.visibility === 'hidden' ||
          parseFloat(cs.fontSize) === 0 || parseFloat(cs.opacity) === 0) continue;
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // Must overlap the label's own line vertically.
      if (r.bottom < box.top + 1 || r.top > box.bottom - 1) continue;
      parts.push({ x: r.left, t: node.nodeValue });
    }
    parts.sort((a, b) => a.x - b.x);
    return parts.map((p) => p.t).join('');
  }

  function textOfIdRef(id) {
    const ref = id && document.getElementById(id);
    return ref ? ref.textContent : '';
  }

  function resolveUseText(use) {
    const seen = new Set();
    let node = use;
    for (let i = 0; i < 40 && node; i++) {
      const href = node.getAttribute('href') || node.getAttribute('xlink:href') || '';
      if (!href.startsWith('#')) return '';
      const id = href.slice(1);
      if (seen.has(id)) return '';
      seen.add(id);
      const target = document.getElementById(id);
      if (!target) return '';
      const tag = target.tagName.toLowerCase();
      if (tag === 'use') { node = target; continue; }
      const inner = tag === 'text' ? null : target.querySelector('use');
      if (inner && !target.querySelector('text')) { node = inner; continue; }
      return target.textContent;
    }
    return '';
  }

  // ---------------------------------------------------------------------------
  // Detection
  // ---------------------------------------------------------------------------
  function postIsSponsored(post) {
    // 1. Direct links to the ad-explanation pages.
    if (post.querySelector('a[href*="/ads/about"], a[href*="/ads/preferences"], a[href*="ad_preferences"]')) {
      return 'ads-link';
    }

    // 2. aria-label / aria-labelledby that resolves to "Sponsored".
    for (const el of post.querySelectorAll('[aria-label]')) {
      if (isSponsoredText(el.getAttribute('aria-label'))) return 'aria-label';
    }
    for (const el of post.querySelectorAll('[aria-labelledby]')) {
      const ids = el.getAttribute('aria-labelledby').split(/\s+/);
      if (isSponsoredText(ids.map(textOfIdRef).join(''))) return 'aria-labelledby';
    }

    // 3. SVG <use> pointing (possibly through a long chain of other <use>s in
    //    a hidden pool) at a <text> element containing "Ad"/"Sponsored".
    for (const use of post.querySelectorAll('svg use')) {
      if (isSponsoredText(resolveUseText(use))) return 'svg-use';
    }
    for (const t of post.querySelectorAll('svg text')) {
      if (isSponsoredText(t.textContent)) return 'svg-text';
    }

    // 4. Visible (possibly scrambled) label in the post header, i.e. the line
    //    under the page name that reads "Ad · 🌐" or "Sponsored · 🌐".
    //    Only look near the top of the post so comment text can't trigger it.
    const postTop = post.getBoundingClientRect().top;
    let n = 0;
    for (const el of post.querySelectorAll('a, span')) {
      if (++n > 500) break;
      const raw = el.textContent;
      if (!raw || raw.length > 60) continue;
      const r = el.getBoundingClientRect();
      if (r.height === 0 || r.top - postTop > 160) continue;
      if (isSponsoredText(raw)) return 'label-text';
      if (el.childElementCount > 0 && isSponsoredText(visibleText(el))) return 'scrambled-label';
    }

    return null;
  }

  // Short button labels in the post header (the line with the author's name).
  const FOLLOW_RE = /^(follow|join|join group|follow page)$/i;
  const AI_RE = /^(ai content|ai info|made with ai|ai-generated|ai generated)$/i;

  function headerButtonLabels(post) {
    const postTop = post.getBoundingClientRect().top;
    const labels = [];
    for (const el of post.querySelectorAll('[role="button"] span, [role="button"] div, [role="button"]')) {
      if (el.childElementCount > 0) continue;
      const t = (el.textContent || '').trim();
      if (!t || t.length > 20) continue;
      const r = el.getBoundingClientRect();
      if (r.height === 0 || r.top - postTop > 160) continue;
      labels.push(t);
    }
    return labels;
  }

  function postFlag(post) {
    if (!CONFIG.hideFollowPrompts && !CONFIG.hideAIContent) return null;
    for (const t of headerButtonLabels(post)) {
      if (CONFIG.hideFollowPrompts && FOLLOW_RE.test(t)) return 'not-followed';
      if (CONFIG.hideAIContent && AI_RE.test(t)) return 'ai-content';
    }
    return null;
  }

  // "People you may know", "Suggested for you", etc.: a heading near the top
  // of the feed unit.
  function postIsSuggested(post) {
    const postTop = post.getBoundingClientRect().top;
    const phrases = SUGGESTED_PHRASES.map(normalize);
    // Carousels like "People you may know" are marked as a named region.
    for (const el of post.querySelectorAll('[role="region"][aria-label], [aria-label][role="list"]')) {
      if (phrases.includes(normalize(el.getAttribute('aria-label')))) return true;
    }
    for (const el of post.querySelectorAll('h2, h3, h4, span')) {
      if (el.childElementCount > 0) continue;
      const t = el.textContent || '';
      if (!t || t.length > 40) continue;
      const r = el.getBoundingClientRect();
      if (r.height === 0 || r.top - postTop > 100) continue;
      if (phrases.includes(normalize(t))) return true;
    }
    return false;
  }

  // The element to hide for a given article: the direct child of the feed if
  // there is one, otherwise the article itself.
  function containerFor(article) {
    const feed = article.closest('[role="feed"]');
    if (feed) {
      let el = article;
      while (el.parentElement && el.parentElement !== feed) el = el.parentElement;
      if (el.parentElement === feed) return el;
    }
    return article.closest('[data-pagelet^="FeedUnit"]') || article;
  }

  // Climb from a post wrapper to the outermost single-child ancestor, i.e. the
  // element that sits directly in the feed list.
  function feedItemFor(el) {
    while (el.parentElement && el.parentElement.childElementCount === 1 &&
           el.parentElement.getAttribute('role') !== 'main') {
      el = el.parentElement;
    }
    return el;
  }

  // Find the feed: the one list whose direct children are the posts. Every
  // post marker (aria-labelledby wrapper, [data-virtualized]) "votes" for the
  // list its post sits in; the list with the most votes is the feed. Nested
  // markers (cards inside a carousel) vote for their own small lists and lose.
  function findFeedList(main) {
    const votes = new Map();
    const vote = (marker) => {
      const item = feedItemFor(marker);
      const list = item.parentElement;
      if (list && list !== main && list.childElementCount >= 3) votes.set(list, (votes.get(list) || 0) + 1);
    };
    main.querySelectorAll('div[aria-labelledby]').forEach((d) => {
      if (d.getAttribute('aria-labelledby').trim().split(/\s+/).length >= 3) vote(d);
    });
    main.querySelectorAll('[data-virtualized]').forEach(vote);
    let best = null;
    for (const [list, n] of votes) {
      if (!best || n > votes.get(best) || (n === votes.get(best) && list.childElementCount > best.childElementCount)) best = list;
    }
    if (best) return best;
    // Fallback if Facebook drops both markers: the element in the main column
    // with many children that spans most of the column's height.
    const mainH = main.getBoundingClientRect().height;
    for (const d of main.querySelectorAll('div')) {
      if (d.childElementCount < 5 || d.getBoundingClientRect().height < mainH * 0.5) continue;
      if (!best || d.childElementCount > best.childElementCount) best = d;
    }
    return best;
  }

  let feedList = null;

  function getPosts() {
    const set = new Set();
    const main = document.querySelector('[role="main"]');
    if (main) {
      feedList = findFeedList(main); // cheap; recomputed so page navigation can't leave it stale
      if (feedList) for (const child of feedList.children) set.add(child);
    }
    // Older layouts.
    document.querySelectorAll('[role="feed"] > div, [data-pagelet^="FeedUnit"]').forEach((el) => set.add(el));
    document.querySelectorAll('div[role="article"]').forEach((a) => {
      const label = (a.getAttribute('aria-label') || '').toLowerCase();
      if (label.startsWith('comment') || label.startsWith('reply')) return; // skip comments
      if (a.parentElement && a.parentElement.closest('div[role="article"]')) return; // nested
      set.add(containerFor(a));
    });
    return set;
  }

  // Last-line safety check before hiding: never hide the feed itself or
  // anything that contains it, or anything far taller than a post.
  function looksLikeSinglePost(el) {
    if (feedList && (el === feedList || el.contains(feedList))) return false;
    return el.getBoundingClientRect().height < window.innerHeight * 4;
  }

  // ---------------------------------------------------------------------------
  // Scanners
  // ---------------------------------------------------------------------------
  function scanFeed() {
    for (const post of getPosts()) {
      if (post.hasAttribute(ATTR_HIDDEN)) continue;
      // Facebook fills in post headers ("Ad", "Follow", "AI content") in
      // pieces, and unmounts/remounts posts as you scroll away and back. So
      // never "finish" with a post: always re-check whatever is on screen or
      // within a couple of screens of it. That's only a handful of posts.
      const r = post.getBoundingClientRect();
      if (r.height === 0 || r.bottom < -window.innerHeight || r.top > window.innerHeight * CONFIG.lookaheadScreens) continue;
      if (!looksLikeSinglePost(post)) continue;

      const reason = postIsSponsored(post);
      if (reason) {
        hide(post, 'sponsored:' + reason);
        continue;
      }
      if (CONFIG.hideSuggested && postIsSuggested(post)) {
        hide(post, 'suggested');
        continue;
      }
      const flag = postFlag(post);
      if (flag) hide(post, flag);
    }
  }

  function scanRightRail() {
    if (!CONFIG.hideRightRailAds) return;
    const rail = document.querySelector('[data-pagelet="RightRail"], [role="complementary"]');
    if (!rail) return;
    for (const h of rail.querySelectorAll('h3, h2, span[dir="auto"]')) {
      if (!isSponsoredText(h.textContent)) continue;
      // Climb to the block that holds the heading plus its ad links.
      let block = h;
      while (block.parentElement && block.parentElement !== rail &&
             block.parentElement.querySelectorAll('a[href]').length === block.querySelectorAll('a[href]').length) {
        block = block.parentElement;
      }
      if (block.parentElement && block.parentElement !== rail) block = block.parentElement;
      hide(block, 'right-rail');
    }
  }

  // ---------------------------------------------------------------------------
  // Run
  // ---------------------------------------------------------------------------
  let scheduled = false;
  function scheduleScan() {
    if (scheduled) return;
    scheduled = true;
    const run = () => {
      scheduled = false;
      try {
        scanFeed();
        scanRightRail();
      } catch (e) {
        log('Scan error', e);
      }
    };
    if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 500 });
    else setTimeout(run, 200);
  }

  new MutationObserver(scheduleScan).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('scroll', scheduleScan, { passive: true });
  setInterval(scheduleScan, 1500); // catch late-loading labels even when the page is idle
  scheduleScan();
  log('Started');
})();
