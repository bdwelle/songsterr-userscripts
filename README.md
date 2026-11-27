# Songsterr userscripts

Two independent [Tampermonkey](https://www.tampermonkey.net/) userscripts for [Songsterr](https://www.songsterr.com). Install either or both; they work together.

| Script | Version | What it does |
|---|---|---|
| [`songsterr-tab-zoom.user.js`](songsterr-tab-zoom.user.js) | 4.0 | Zoom the tab, not the player |
| [`songsterr-karaoke-lyrics.user.js`](songsterr-karaoke-lyrics.user.js) | 1.3 | Karaoke-style synced lyrics |

## Songsterr Tab-Only Zoom

Use normal browser zoom (Cmd/Ctrl + and −) to make the tab bigger. The script keeps the control panel, YouTube video and bottom bar at their normal size so they don't cover more and more of the tab.

- Songsterr lays the tab out from the window width, so browser zoom is what makes the notes bigger and re-wraps the bars. The script detects the zoom level and visually shrinks the floating overlays by the same amount.
- When the YouTube video appears, Songsterr normally reserves a column for it and redraws the tab narrower. The script stops that, so the tab doesn't jump when you press play; the video sits over the tab's bottom-right corner instead.
- Tested at 125–175%. At 200% the layout looks wrong until playback starts.

## Songsterr Karaoke Lyrics

Many Songsterr tabs have no lyrics. This script fetches timestamped lyrics from [LRCLIB](https://lrclib.net) and shows the previous, current and next line in a strip at the top of the page, with the current line filling in as it's sung.

- Timing follows the original (YouTube) audio, so switch Songsterr to **ORIG.** Slowed-down playback is handled.
- **− / +** nudge the lyrics earlier or later by 0.25 s (remembered per song).
- **×** or **Alt/Option+L** hides the strip; Alt/Option+L brings it back.

### Lyrics under the tab

For tabs that include the vocal melody as its own track (many do, even when they have no lyrics), the script also writes the words under the tab, each on the note it's sung on:

- Songsterr's bar timings for the YouTube video give each vocal note a time; each lyric line takes the notes between its timestamp and the next line's.
- The line's syllables go onto those notes in order, and each word sits under its first syllable's note, lined up with the bass beat played at the same moment. Syllables are counted from spelling, so where a line's count is off by one, the last word or two may sit a note off.
- Words turn green as they're sung, timed by Songsterr's own sync.
- **Alt/Option+K** hides or shows them.
- Assumes the tab is played straight through (no repeat signs).

## Install

1. Install the Tampermonkey extension. In Chrome, open `chrome://extensions`, click **Details** on Tampermonkey and turn on **Allow User Scripts**.
2. Click an install link; Tampermonkey opens an install page:
   - [Install Songsterr Tab-Only Zoom](https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-tab-zoom.user.js)
   - [Install Songsterr Karaoke Lyrics](https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-karaoke-lyrics.user.js)
3. Reload Songsterr.

Scripts installed this way update automatically when a new version is pushed here. If you pasted a script in by hand, reinstall it from the link to get updates.

## Versions

Each script is versioned separately; tags follow `<script>-v<version>`, e.g. `tab-zoom-v4.0`, `karaoke-lyrics-v1.3`.

Both scripts depend on details of Songsterr's page that can change with Songsterr updates.
