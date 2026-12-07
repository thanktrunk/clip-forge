---
name: clip-forge
description: Make short videos (app promos, product or feature explainers, announcements, release notes, event teasers, social reels/shorts/TikToks, travel or product reviews) from a JSON scene list with clip-forge, including generated music and English or Vietnamese voice-over. Use when the user asks for a promo, ad, explainer, reel, short, clip or video from screenshots, photos, video footage, a website or an article.
---

# clip-forge

clip-forge renders a video from `projects/<name>/clip.json`: scenes become frames (headless Chromium), a synth
writes the soundtrack, TTS writes the voice-over, ffmpeg encodes the MP4. Run every command from the clip-forge repo
root. Projects always live in its `projects/` folder, whatever directory the user is in.

Read `README.md` in the repo for the full `clip.json` reference (scene fields, theme, music, voice-over, capture)
before writing a clip. `CLAUDE.md` has the repo rules. First time on a machine: `npm install`, then
`node forge.mjs doctor` (needs ffmpeg, uv, Chromium via `npx playwright install chromium`).

## Workflow

1. **Gather inputs.** Ask only for what is missing: subject and goal, source (URL, article, screenshots, photos,
   videos), languages (`en`, `vi`), formats (`vertical` 9:16, `square`, `landscape` 16:9), target length.
   Take facts only from the source the user gives; never invent prices, dates or claims.
2. **Create the project.** `node forge.mjs templates`, then `node forge.mjs new <name> --template <t>`.
   Name it `private-<name>` for client work, third-party articles or footage of people: `projects/private-*`
   is git-ignored and never pushed. Copy the user's files into `projects/<name>/assets/`.
3. **Write `clip.json`.** Set `"duration": <seconds>` for an exact length (bpm is derived; keep it about 75–135).
   Time scenes in `beats`, never seconds. Scene types: `title`, `hook`, `device` (phone screenshot, can scroll),
   `image` (photo, `focus: [x, y]`), `video` (footage, `start`, auto slow-mo), `bullets`, `stat`, `quote`, `end`.
   Text may use `<br>` and `<em>`. Animation: `transition` (fade, slide-left/right/up/down, zoom, wipe),
   `motion` on image/video (zoom-in/out, pan-left/right/up/down), `textIn` (rise, words, type); set
   `transition`/`textIn` at the top level for every scene. Stick to one or two per clip rather than mixing every effect. Music styles: upbeat-pop, chill-lofi, minimal-tech, ambient, corporate,
   cinematic, house, hiphop, tropical, news, synthwave, acoustic-folk.
   Voice-over: `phonon` voice `Zoey` for English, `vieneu` (e.g. `Thùy Dung`, Southern) for Vietnamese.
   Write numbers in Vietnamese lines as words.
4. **Prepare assets.**
   - Websites: fill `capture` and run `node forge.mjs capture <name>`.
   - Photos: convert HEIC to JPEG and apply EXIF rotation (Pillow + pillow-heif, `ImageOps.exif_transpose`).
   - Many files: make a labelled contact sheet, look at it, and pick the best shots (prefer scenery over
     identifiable people). For videos, check frames over time to choose `start`.
5. **Preview and fix.** `node forge.mjs preview <name>`, then look at every `out/preview-*.jpg`. Fix wrapping,
   overlaps, crops (`focus`) and text clashing with footage before building; a preview is ~10x faster than a build.
6. **Build.** `node forge.mjs build <name>`. Every voice-over line must print `OK`; if one is `TOO LONG`,
   shorten the text or add beats, then rebuild (`--lang` limits the rebuild).
7. **Verify and report.** Check duration and loudness (`ffmpeg -i <mp4> -af ebur128 -f null -`, about -14 LUFS)
   and pull a few frames (`ffmpeg -ss <t> -i <mp4> -frames:v 1 frame.jpg`) to look at. Give the user the MP4 paths
   (`projects/<name>/out/<name>-<lang>-<format>.mp4`) and copy them where they ask.

## Rules

- **Voice licensing is a hard rule.** Publishable: `phonon-31m-en`, `vieneu` with a preset voice, `files`
  (own recordings). Not publishable: `say` (macOS, personal use) and Phonon `40m` models (CC BY-NC).
  A `vieneu` voice cloned with `ref_audio` needs the right to use that person's voice. Relay `vo.py` warnings.
- You cannot hear audio. Check it by structure (durations, loudness, a spectrogram) and ask the user to listen
  before publishing.
- Flag what needs permission before public posting: third-party photos or articles, sponsored content, people
  (especially children) in footage, prices marked as "for reference".
- Generated files (`projects/*/out/`, `.cache/`) are never committed. Commit or push only when the user asks.
