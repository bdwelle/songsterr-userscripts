# Songsterr userscripts

Two independent [Tampermonkey](https://www.tampermonkey.net/) userscripts for [Songsterr](https://www.songsterr.com). Install either or both; they work together.

| Script | Version | What it does |
|---|---|---|
| [`songsterr-tab-zoom.user.js`](songsterr-tab-zoom.user.js) | 4.0 | Zoom the tab, not the player |
| [`songsterr-karaoke-lyrics.user.js`](songsterr-karaoke-lyrics.user.js) | 1.1 | Karaoke-style synced lyrics |

## Songsterr Tab-Only Zoom

Use normal browser zoom (Cmd/Ctrl + and −) to make the tab bigger. The script keeps the control panel, YouTube video and bottom bar at their normal size so they don't cover more and more of the tab.

- Songsterr lays the tab out from the window width, so browser zoom is what makes the notes bigger and re-wraps the bars. The script detects the zoom level and visually shrinks the floating overlays by the same amount.
- When the YouTube video appears, Songsterr normally reserves a column for it and redraws the tab narrower. The script stops that, so the tab doesn't jump when you press play; the video sits over the tab's bottom-right corner instead.
- Tested at 125–175%. At 200% the layout looks wrong until playback starts.

## Songsterr Karaoke Lyrics

Many Songsterr tabs have no lyrics. This script fetches timestamped lyrics from [LRCLIB](https://lrclib.net) and shows them two ways:

- **Under the tab:** each lyric is written below the bars where it's sung, using Songsterr's own bar timings for the YouTube video. The line being sung turns green. Word positions within a line are estimated (the lyrics only time whole lines), and this assumes the tab is played straight through, without repeat signs.
- **In a strip at the top:** the previous, current and next line, with the current line filling in as it's sung.

Controls:

- Timing follows the original (YouTube) audio, so switch Songsterr to **ORIG.** Slowed-down playback is handled.
- **− / +** on the strip nudge the lyrics earlier or later by 0.25 s (remembered per song; moves both views).
- **×** or **Alt/Option+L** hides the strip; Alt/Option+L brings it back.
- **Alt/Option+K** hides or shows the lyrics under the tab.

## Install

1. Install the Tampermonkey extension. In Chrome, open `chrome://extensions`, click **Details** on Tampermonkey and turn on **Allow User Scripts**.
2. Click an install link; Tampermonkey opens an install page:
   - [Install Songsterr Tab-Only Zoom](https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-tab-zoom.user.js)
   - [Install Songsterr Karaoke Lyrics](https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-karaoke-lyrics.user.js)
3. Reload Songsterr.

Scripts installed this way update automatically when a new version is pushed here. If you pasted a script in by hand, reinstall it from the link to get updates.

## Versions

Each script is versioned separately; tags follow `<script>-v<version>`, e.g. `tab-zoom-v4.0`, `karaoke-lyrics-v1.1`.

Both scripts depend on details of Songsterr's page that can change with Songsterr updates.
