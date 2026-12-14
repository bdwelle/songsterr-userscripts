# Songsterr userscripts

Independent [Tampermonkey](https://www.tampermonkey.net/) userscripts for [Songsterr](https://www.songsterr.com). Install any of them; they work together.

| Script | Version | What it does |
|---|---|---|
| [`songsterr-tab-zoom.user.js`](songsterr-tab-zoom.user.js) | 4.0 | Zoom the tab, not the player |
| [`songsterr-karaoke-lyrics.user.js`](songsterr-karaoke-lyrics.user.js) | 1.7 | Karaoke-style synced lyrics |
| [`songsterr-adaptive-speed.user.js`](songsterr-adaptive-speed.user.js) | 1.1 | Slower speed for busy bars |
| [`songsterr-compact-player.user.js`](songsterr-compact-player.user.js) | 1.0 | Smaller or hidden video in the player |
| [`songsterr-simplify.user.js`](songsterr-simplify.user.js) | 1.0 | Simplified version of the tab |

## Songsterr Tab-Only Zoom

Use normal browser zoom (Cmd/Ctrl + and −) to make the tab bigger. The script keeps the control panel, YouTube video and bottom bar at their normal size so they don't cover more and more of the tab.

- Songsterr lays the tab out from the window width, so browser zoom is what makes the notes bigger and re-wraps the bars. The script detects the zoom level and visually shrinks the floating overlays by the same amount.
- When the YouTube video appears, Songsterr normally reserves a column for it and redraws the tab narrower. The script stops that, so the tab doesn't jump when you press play; the video sits over the tab's bottom-right corner instead.
- Tested at 125–175%. At 200% the layout looks wrong until playback starts.

## Songsterr Karaoke Lyrics

Karaoke-style lyrics for Songsterr, timed to the original (YouTube) audio, so switch Songsterr to **ORIG.** Slowed-down playback is handled. A **♪** button at the top right switches each part on or off.

### Lyrics strip

Fetches timestamped lyrics from [LRCLIB](https://lrclib.net) and shows the previous, current and next line in a strip at the top of the page, with the current line filling in as it's sung.

- **− / +** nudge the strip earlier or later by 0.25 s (remembered per song).
- **×**, the ♪ menu, or **Alt/Option+L** hides or shows it.

### Lyrics under the tab

- **Songs where Songsterr has lyrics** (e.g. Roxanne): Songsterr's own words under the tab turn green as they're sung. Each word's time comes from Songsterr's placement: its position is matched to the vocal note it sits on, and that note's time comes from Songsterr's sync with the YouTube video. On Roxanne, 222 of 230 words matched the exact note in Songsterr's lyric data; the rest are within a note.
- **Songs without Songsterr lyrics but with a vocal melody track** (e.g. The Guns of Brixton): the LRCLIB lyrics are written under the tab on the vocal notes and turn green as they're sung. Placement here is approximate: LRCLIB's timing only marks where lines start, so words can land a note or more off. Tested against Roxanne's real lyrics, roughly half the words landed on the exact note.
- **Songs with no vocal track at all** (e.g. Moving in Stereo): an optional, rougher mode writes each LRCLIB line once, under the beat where its timestamp says it starts, and turns it green while it's sung. It doesn't place individual words. LRCLIB's timestamps usually run a little ahead of the audio (about 0.6 s on History Lesson Part 2), so the script measures that per song, finding the shift that puts the most lines on a bar line, and applies it to these lines and the strip when most lines agree. Fine-tune with **− / +** on the strip (that shifts both). Off by default.
- The ♪ menu or **Alt/Option+K** switches this on or off (on a tab with no vocal track, it switches the line-by-line mode).
- Assumes the tab is played straight through (no repeat signs).

## Songsterr Adaptive Speed

Plays the busy bars of a tab at one speed and the rest at another, e.g. 50% for the busy stretches and 75% elsewhere, switching automatically as the song plays.

- Counts the notes in each bar of the part you're viewing. Bars with at least N notes are "busy"; N is picked per song (about 1.5× the typical bar) and you can change it. Busy bars get a thin orange mark above them.
- By default only busy stretches of two or more bars switch speed; a lone busy bar (a fill) stays at the calm speed. You can include single busy bars too.
- While the song plays, it follows Songsterr's playback cursor and switches just before a busy stretch starts, and back again after it. Speeds are set with Songsterr's own Option+number shortcuts for the presets (15, 25, 50, 75, 100, 125, 150, 175%) or its speed slider for anything in between.
- It only changes speed while playing, so you can still set the speed by hand while paused.
- The **⏱** button (top right) turns it on (it starts off) and sets the calm speed, busy speed and threshold.
- With original (YouTube) audio, Songsterr restarts the video (about a 3-second stop) whenever its speed goes from under 50% to 50% or more. So if one of your speeds is under 50% and the other isn't, Songsterr's speed button stays at the lower one and the script changes the video's own speed for the faster bars instead. Playback doesn't stop, and the cursor stays in sync.
- Works with original and synth audio. Assumes the tab is played straight through (no repeat signs).

## Songsterr Compact Player

Shrinks or hides the YouTube video in the control panel so the panel takes less room and more of the tab shows.

- Adds a button to the row above the video (next to 📎 and ⚑). Each click moves to the next size: **normal → small → hidden**.
- **Small** puts a thumbnail of the video beside that row, which makes the panel about 45% shorter. **Hidden** removes the video but the audio keeps playing; the panel is about 55% shorter.
- It starts on small and remembers your choice.
- It only changes the panel's contents, so it works alongside Tab Zoom, which scales the panel as a whole.

## Songsterr Simplified Tab

Shows a simplified version of the tab, and the synth plays it too. The **½** button (top right) sets the level for each song:

| Level | What changes |
|---|---|
| Original tab | Nothing (default) |
| No ghost notes | Dead notes (x) and grace notes become rests; slides and hammer-ons become plain plucked notes |
| No 16th runs | Also drops a note between 8th notes when another note is less than an 8th away (a fast run); a lone syncopated 16th stays |
| 8th notes | Also drops every note between 8th notes |
| Quarter notes | Only notes on the beat |

- Notes are only removed, never moved, so what's left still lines up with the original recording. A kept note is drawn longer when the notes after it were dropped, and the gaps get tidy rests.
- A green banner at the top says when you're looking at a simplified tab. Changing the level reloads the page.
- Vocal and drum tracks are left alone. Bars with triplets or other tuplets only get the "No ghost notes" clean-up.
- It works by rewriting the tab data as Songsterr downloads it. Adaptive Speed reads the same data, so it counts the simplified notes when deciding which bars are busy.

## Install

1. Install the Tampermonkey extension. In Chrome, open `chrome://extensions`, click **Details** on Tampermonkey and turn on **Allow User Scripts**.
2. Click an install link; Tampermonkey opens an install page:
   - [Install Songsterr Tab-Only Zoom](https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-tab-zoom.user.js)
   - [Install Songsterr Karaoke Lyrics](https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-karaoke-lyrics.user.js)
   - [Install Songsterr Adaptive Speed](https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-adaptive-speed.user.js)
   - [Install Songsterr Compact Player](https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-compact-player.user.js)
   - [Install Songsterr Simplified Tab](https://raw.githubusercontent.com/bdwelle/songsterr-userscripts/main/songsterr-simplify.user.js)
3. Reload Songsterr.

Scripts installed this way update automatically when a new version is pushed here. If you pasted a script in by hand, reinstall it from the link to get updates.

## Versions

Each script is versioned separately; tags follow `<script>-v<version>`, e.g. `tab-zoom-v4.0`, `karaoke-lyrics-v1.7`, `adaptive-speed-v1.1`, `compact-player-v1.0`, `simplify-v1.0`.

All of these scripts depend on details of Songsterr's page that can change with Songsterr updates.
