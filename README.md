# clip-forge

Make short video clips from a JSON file: app ads, feature explainers, product walkthroughs, announcements, release notes, event teasers, social tips.
Each clip is a list of **scenes** in `clip.json`. clip-forge animates them on a beat grid, renders every
frame in headless Chrome, generates matching **music**, adds a **voice-over**, and encodes MP4s in
vertical, square and landscape formats, in as many languages as you like.

```
clip.json ──▶ engine (HTML scenes) ──▶ frames ──▶ ffmpeg ──▶ out/<name>-<lang>-<format>.mp4
     │                │
     │                └─▶ timeline.json (scene beats + cues)
     │                          ├─▶ audio/music.py ──▶ music.wav · bed.wav · sfx.wav
     └─ voiceover ──────────────┴─▶ audio/vo.py    ──▶ mix-<lang>.wav · <name>-<lang>.srt
```

## Quick start

```bash
npm install                                         # Playwright (Chromium)
node forge.mjs doctor                               # checks ffmpeg, uv, Chromium
node forge.mjs new my-ad --template app-promo       # copy a template into projects/my-ad
node forge.mjs new private-client-x                 # projects/private-* are git-ignored: never pushed
node forge.mjs preview my-ad                        # one frame per scene -> projects/my-ad/out/preview-*.jpg
node forge.mjs build my-ad                          # music + voice-over + MP4s
```

Requirements: Node 20+, `ffmpeg`, [`uv`](https://docs.astral.sh/uv/) (runs the Python audio scripts and Phonon TTS without installing anything globally). macOS `say` is optional, for drafts.

## Templates

| Template | Format | Music | Use it for |
|---|---|---|---|
| `app-promo` | vertical | upbeat-pop | App ads with phone screenshots |
| `feature-explainer` | landscape | minimal-tech | Website or YouTube explainers |
| `announcement` | square | upbeat-pop | Release and news posts (no screenshots needed) |
| `social-tip` | vertical | chill-lofi | Reels, TikTok and Shorts how-tos |
| `product-walkthrough` | landscape | minimal-tech | Step-by-step product tours with four phone screens |
| `event-countdown` | vertical | upbeat-pop | Event or launch teasers for Stories (no screenshots needed) |
| `release-notes` | landscape | minimal-tech | Changelog videos: what's new, what's fixed, one screen |

Each template has an English sample render in [`samples/`](samples/) (`samples/<template>.mp4`), built straight from the
template with placeholder screens. Rebuild one with `node forge.mjs new tmp --template <t> && node forge.mjs build tmp --lang en`.

`projects/billchill-promo` is a complete real example (6 screens, EN + VI, all three formats). `projects/clip-forge-promo` promotes this repo: GitHub screenshots via `capture`, and the samples above as `video` scenes.

## Commands

| Command | What it does |
|---|---|
| `new <name> --template <t>` | Create `projects/<name>` from a template |
| `templates` | List templates |
| `capture <project>` | Screenshot the web pages in `clip.json` `capture` (2x, mobile viewport, optional login state) |
| `login <project>` | Open a browser, log in by hand, save the session to `storageState` for `capture` |
| `preview <project>` | Contact sheet of every scene, per language and format. Fast: use it while editing. |
| `timeline <project>` | Write `out/timeline.json`: beats, duration, music cues |
| `music <project>` | Generate the soundtrack |
| `vo <project> [--lang en]` | Generate and mix the voice-over |
| `build <project>` | Everything, then encode MP4s |
| `voices [--lang en]` | List Phonon voices |
| `doctor` | Check tools |
| `skill install\|status\|uninstall` | Install the agent skill for Claude Code, Codex and Copilot (see above) |

Options: `--lang en,vi`, `--format vertical,square,landscape`, `--no-music`, `--no-vo`, `--keep-frames`.

## Use it as an AI skill (Claude Code, Codex, GitHub Copilot)

clip-forge ships an [Agent Skill](.agents/skills/clip-forge/SKILL.md) that teaches a coding agent the whole workflow:
gather the inputs, pick a template, write `clip.json`, prepare photos and footage, preview, build, verify and flag
licensing issues. Ask it for "a 30s vertical promo for my app" or "a review clip from these photos".

Inside this repo it loads automatically (`.claude/skills/` for Claude Code, `.agents/skills/` for Codex and Copilot).
To use it from any folder, install it for the agents on your machine:

```bash
node forge.mjs skill install                      # every agent found: ~/.claude, ~/.codex, ~/.copilot
node forge.mjs skill install --agent codex        # or pick: claude, codex, copilot
node forge.mjs skill install --dir path/to/.github/skills   # any other skills folder
node forge.mjs skill status                       # missing / current / outdated, per agent
node forge.mjs skill uninstall
```

| Agent | Installed to | Repo-level |
|---|---|---|
| Claude Code | `~/.claude/skills/clip-forge` | `.claude/skills/` |
| Codex | `~/.codex/skills/clip-forge` (or `$CODEX_HOME`) | `.agents/skills/` |
| GitHub Copilot | `~/.copilot/skills/clip-forge` | `.agents/skills/`, `.claude/skills/` |

Installed copies record this repo's path, so re-run `skill install` after `git pull`. Copilot also reads
`~/.claude/skills`, so the default install skips the Copilot copy when the Claude one exists (it would be listed
twice); `--agent copilot` installs it anyway.

## clip.json

```jsonc
{
  "name": "my-ad",
  "bpm": 110,                       // every timing is in beats of this tempo
  "duration": 15,                   // optional: exact length in seconds; picks the bpm for you (overrides "bpm")
  "fps": 30,
  "formats": ["vertical"],          // vertical 1080x1920 · square 1080x1080 · landscape 1920x1080
  "languages": ["en", "vi"],
  "theme": {
    "bg": "#EFE9DF", "paper": "#F8F4EC", "ink": "#1B1A18", "muted": "#6F6A62", "accent": "#DD6440",
    "blobs": ["#F2B38F", "#B9CDB2"],                       // two soft background shapes
    "fonts": { "display": "Newsreader", "body": "Be Vietnam Pro", "mono": "JetBrains Mono" },  // Google Fonts
    "fontSpecs": { "display": "wght@400;700" }             // optional, when a font lacks the default weights/italics
  },
  "music": { "style": "upbeat-pop", "key": "C" },          // or false for no music
  "scenes": [ /* see below */ ],
  "voiceover": { "en": { /* see below */ } },
  "capture": { /* optional, see below */ }
}
```

Any text can be a plain string or a per-language object: `{ "en": "Hi", "vi": "Chào" }`.
Text may contain `<br>` and `<em>` (accent-coloured italic). Image paths may contain `{lang}`.

### Scene types

Every scene has `type`, `beats` and an optional `id` (voice-over lines refer to it).

| type | Fields | Notes |
|---|---|---|
| `title` | `title`, `subtitle` | Big wordmark |
| `hook` | `text`, `floaters: [{letter, color, label, value, x?, y?}]` | Question plus floating cards that land on the beat |
| `device` | `image`, `kicker`, `caption`, `scroll` (0–1 or `"auto"`), `pill`/`pills` | Consecutive device scenes share one phone that slides in and out once |
| `image` | `image`, `kicker`, `caption`, `focus` | Full-bleed photo with a slow zoom. `focus: [x, y]` (0–1) picks the part kept in frame when a format crops it |
| `video` | `video`, `start`, `speed`, `kicker`, `caption`, `focus` | Full-bleed video clip (any ffmpeg format, e.g. iPhone `.MOV`), muted. Plays from `start` seconds; a clip shorter than its scene is slowed to fit (down to 0.4x). `video` and `start` may be per-format objects (`{"vertical": ..., "landscape": ...}`). Takes `pill`/`pills`. Frames are extracted once to `.cache/video/` |
| `bullets` | `kicker`, `title`, `items[]`, `numbered`, `stagger` (beats) | Items pop in one by one |
| `stat` | `from`, `to`, `prefix`, `suffix`, `decimals`, `label` | Counting number |
| `quote` | `text`, `author` | Testimonial |
| `end` | `title`, `tagline`, `cta`, `chips[]`, `small` | End card, CTA pulses on the beat |

### Animation

Every scene animates on its own (fades, slides, counting numbers, pops on the beat). Three options change it:

| Option | Values | Applies to |
|---|---|---|
| `transition` | `fade` (default), `slide-left`, `slide-right`, `slide-up`, `slide-down`, `zoom`, `wipe` | How a scene enters; the scene before it leaves to match (a push slide, not a fade through black). All scenes except `device`, which keeps its phone motion |
| `motion`, `strength` | `zoom-in` (default), `zoom-out`, `pan-left`, `pan-right`, `pan-up`, `pan-down`, `none`; `strength` scales it (default 1) | Camera move on `image` and `video` scenes. Pans head across the photo; combine with `focus` |
| `textIn` | `rise` (default), `words` (word by word), `type` (typewriter) | Headlines: title, hook, captions, bullets title, quote, end card |

Set `transition` or `textIn` at the top level of `clip.json` to make it the default for every scene; a scene's own value wins.

```jsonc
"transition": "slide-left",
"scenes": [
  { "type": "image", "image": "assets/house.jpg", "motion": "pan-left", "textIn": "words", ... },
  { "type": "stat", "transition": "zoom", ... }
]
```

Pills: `{ "text": ..., "at": 2, "beats": 6, "style": "dark" | "accent", "x": 0.6, "y": 0.6, "ding": true }`.
`at` is beats after the scene starts; on device scenes `x`/`y` are fractions of the phone, elsewhere of the frame.

### Music

| Style | Feel | Good for |
|---|---|---|
| `upbeat-pop` | Bright, four-on-the-floor, claps, bell lead | App promos, sales |
| `chill-lofi` | Swung, warm, 7th chords, vinyl crackle | Tips, social how-tos |
| `minimal-tech` | Clean plucks, 16th hats, no claps | Feature tours, dev tools |
| `ambient` | No drums, pads and bells | Calm brand pieces |
| `corporate` | Light kick, bright plucks, optimistic | SaaS demos, walkthroughs |
| `cinematic` | Wide saw pads, big hits every other bar, minor | Launches, trailers, real estate |
| `house` | Off-beat bass, open hats, heavy pump, minor 7ths | Event countdowns, sales |
| `hiphop` | Swung boom-bap kick, clap on 3, mallets, dark | Lifestyle, fashion, food |
| `tropical` | Off-beat percussion, marimba, sunny | Travel, summer promos |
| `news` | Steady 16ths, driving bass, no lead, serious | News shorts, announcements |
| `synthwave` | 80s saw pads, eighth-note bass, claps | Tech, gaming |
| `acoustic-folk` | Plucked guitar (Karplus-Strong), soft shaker | Lifestyle, F&B, community |

Any key (`"key": "F#"`).
The arrangement follows the timeline automatically: a filtered intro builds into a **drop** on the first main
scene, a breakdown before the end card, and a final chord on it. Whooshes, pops and dings land on scene
changes, pills and the CTA. Advanced: `"overrides": { "kick": [0, 2], "lead": false, "pad_tone": "saw", "pluck_tone": "guitar", ... }` (see `STYLES` in `audio/music.py`).

**Every clip gets its own tune.** The `seed` picks the chord progression, arpeggio and bass patterns, and writes the
melody (a motif, an answer, the motif again, a cadence). Same seed = same song. Without `"seed"`, it is derived from
the clip `name`, so each project sounds different automatically. To audition tunes, try a few seeds and keep the one
you like in `clip.json`:

```bash
node forge.mjs music my-ad --seed 12     # prints: seed 12: lift (I IV vi V), arp 1, bass 2 ...
```

```jsonc
"music": { "style": "upbeat-pop", "key": "F", "seed": 12 }        // pin the tune
"music": { "style": "upbeat-pop", "progression": "anthem" }       // or pin just the chords
```

| Style | Progressions the seed picks from |
|---|---|
| `upbeat-pop` | `pop` I V vi IV · `pop-minor` vi IV I V · `lift` I IV vi V · `anthem` IV I V vi · `bounce` I IV I V |
| `chill-lofi` (7th chords) | `lofi` ii V I vi · `lofi-turn` I vi ii V · `lofi-soul` IV iii ii I · `lofi-drift` I IV iii vi |
| `minimal-tech` | `calm` I vi IV V · `glow` IV V iii vi · `open` vi V IV V · `still` I IV vi IV · `lift` |
| `ambient` (7th chords) | `calm` · `float` I V IV IV · `glow` · `still` |
| `corporate` | `pop` · `lift` · `sun` I V vi V · `stride` I I IV V · `calm` |
| `cinematic` | `saga` vi IV V iii · `brood` vi iii IV IV · `pop-minor` · `open` |
| `house` (7th chords) | `pulse` vi vi IV V · `night` vi IV V V · `pop-minor` · `open` |
| `hiphop` (7th chords) | `smoke` vi V IV iii · `lofi` · `brood` · `lofi-soul` |
| `tropical` | `island` IV V I I · `sun` · `pop` · `bounce` |
| `news` | `pulse` · `brood` · `open` · `night` |
| `synthwave` | `night` · `saga` · `pop-minor` · `pulse` |
| `acoustic-folk` | `campfire` I V IV I · `stride` · `lift` · `pop` |

Any progression works with any style. The end card always resolves on the home chord.

### Voice-over

```jsonc
"voiceover": {
  "en": {
    "engine": "phonon",            // phonon | vieneu | say | files
    "voice": "Zoey",               // node forge.mjs voices
    "seed": 7,                     // same seed = same take
    "lines": [
      { "scene": "hook", "offset": 0, "text": "Trip's over... so, who owes who?" },
      { "scene": "log", "offset": 0.5, "text": "..." }   // offset in beats from the scene start (default 0.3)
    ]
  },
  "vi": {
    "engine": "vieneu",            // VieNeu-TTS v3 Turbo, Vietnamese (handles English words mixed in)
    "voice": "Ngọc Huyền",         // node forge.mjs voices --lang vi (25 voices: Northern, Central, Southern)
    "seed": 7,                     // same seed = same take; "temperature": 0.8 (lower = steadier)
    // "ref_audio": "vo/me.wav",   // clone a voice from a 3–8 s clip instead of a preset voice
    "lines": [ { "scene": "hook", "offset": 0, "text": "Đi chơi xong rồi... vậy, ai nợ ai đây?" } ]
  }
}
```

Each line may run until the next line starts. If it is up to 12% too long it is sped up automatically;
otherwise `vo` prints `TOO LONG`, and you shorten the line or give the scene more beats.
The music ducks under the voice; sound effects stay on top. Subtitles go to `out/<name>-<lang>.srt`.

| Engine | Quality | Can you publish it? |
|---|---|---|
| `phonon` with `phonon-31m-en` (default for English) | Natural | ✅ Apache-2.0 model and voices |
| `phonon` with a `phonon-40m-*` model (FR, DE, ES, PT) | Natural | ❌ CC BY-NC 4.0, non-commercial only |
| `vieneu` with a preset voice (Vietnamese) | Natural | ✅ Apache-2.0 code, model and preset voices ([VieNeu-TTS](https://github.com/pnnbao97/VieNeu-TTS)) |
| `vieneu` with `ref_audio` (cloned voice) | Natural | ⚠️ Only with the right to use that person's voice |
| `say` (macOS voices, e.g. Linh for Vietnamese) | Robotic | ❌ macOS licence: personal, non-commercial use only |
| `files` (your own recordings: `vo/<lang>/line_01.wav`, ...) | Yours | ✅ |

`build` prints `(voice-over NOT publishable)` next to any video that uses a non-publishable voice.
`vieneu` runs locally through `uv` (CPU, ~10 s to load, faster than real time). The first run downloads the model
(about 2 minutes).

### Capture

```jsonc
"capture": {
  "baseUrl": "http://localhost:3000",
  "storageState": "session.json",   // optional: logged-in session, created by `login` (git-ignored: it holds cookies)
  "viewport": { "width": 393, "height": 852 }, "scale": 2,
  "hide": ["nextjs-portal"],                             // elements removed before the shot
  "shots": [ { "name": "home", "path": "/{lang}/home", "click": "[role=tab]:nth-of-type(2)", "fullPage": true } ]
}
```

Saved to `assets/{lang}/<name>.png`. Full-page shots let `device` scenes scroll.

## What's free to publish

- **Music and sound effects:** generated from code by `audio/music.py`, no samples.
- **Fonts:** Google Fonts (mostly SIL Open Font License; check yours).
- **Voice:** see the table above.
- **Your screenshots and copy:** yours.

## License

[MIT](LICENSE) © 2026 Trung Nguyen
