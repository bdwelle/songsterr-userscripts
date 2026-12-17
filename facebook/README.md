# Facebook userscripts

[Tampermonkey](https://www.tampermonkey.net/) userscripts for [Facebook](https://www.facebook.com).

| Script | Version | What it does |
|---|---|---|
| [`facebook-ad-hider.user.js`](facebook-ad-hider.user.js) | 1.7.0 | Hides ads, suggestions and AI-labelled posts in the feed |

## Facebook Ad Hider

Hides from the home feed:

- **Ads.** Posts labelled "Ad" or "Sponsored", in English and about 30 other languages, plus the "Sponsored" block in the right-hand sidebar.
- **Suggestions.** "People you may know", "Suggested for you" and similar units.
- **Posts from pages and groups you don't follow.** These are posts whose header shows a **Follow** or **Join** button.
- **AI content.** Posts Facebook labels "AI content", "AI info" or "Made with AI", including friends' posts.

### Settings

Edit the `CONFIG` block at the top of the script:

| Setting | Default | Effect |
|---|---|---|
| `hideSuggested` | `true` | Hide "People you may know" / "Suggested for you" units |
| `hideRightRailAds` | `true` | Hide the sidebar "Sponsored" block |
| `hideFollowPrompts` | `true` | Hide posts from pages/groups you don't follow |
| `hideAIContent` | `true` | Hide posts labelled as AI content |
| `debug` | `false` | Outline matches in red instead of hiding them, and log to the console |
| `lookaheadScreens` | `3` | How far below the visible area to check posts |

### How it works

Facebook works to stop ad blockers, so the script doesn't rely on any single marker:

- **Finding posts.** The feed no longer has `role="feed"` or `role="article"`. The script finds the feed list by looking for the container that most post markers (`[data-virtualized]` and the older `aria-labelledby` post wrapper) sit in, and treats each child of that list as a post. As a safety check, it never hides the feed itself, anything that contains it, or anything over four screens tall.
- **Finding the "Ad" label.** The visible word isn't in the post's text. The script resolves `aria-labelledby` references to hidden spans and follows chains of SVG `<use>` references (sometimes 10+ hops) to the `<text>` element holding "Ad". As a fallback it rebuilds a scrambled label from the letters actually drawn on screen.
- **Timing.** Facebook fills in post headers in pieces and unloads posts that are far off screen, then reloads them as you scroll back. The script re-checks every post on screen or up to a few screens below it, every 1.5 s and whenever the page changes. A scan covers about 5 posts and takes about 5 ms.

### Install

1. Install Tampermonkey. In `chrome://extensions`, open its **Details** and turn on **Allow User Scripts**.
2. Open the [raw script](https://raw.githubusercontent.com/bdwelle/userscripts/main/facebook/facebook-ad-hider.user.js); Tampermonkey offers to install it. Once installed this way, it picks up updates from this repo.

If ads come back after a Facebook update, set `debug: true` and check the console for `[FB Ad Hider]` lines.
