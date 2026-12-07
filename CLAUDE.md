# clip-forge: agent guide

Clip generation workspace. Read README.md for the full `clip.json` reference.

## Layout

| Path | Purpose |
|---|---|
| `forge.mjs` | CLI: new, capture, preview, timeline, music, vo, build, voices, doctor, skill |
| `engine/runtime.js` | Scene engine. `window.render(t)` is a pure function of time; exports `window.TIMELINE` |
| `engine/styles.css` | Layout for all formats, sized with stage container units (`cqmin`, `cqh`, `cqw`) |
| `audio/music.py` | Soundtrack synth (numpy, run with `uv run --script`). Reads `out/timeline.json` |
| `audio/vo.py` | Voice-over: Phonon / VieNeu / say / files, fit check, ducking mix, SRT |
| `audio/vieneu_tts.py` | Vietnamese TTS helper (VieNeu-TTS v3 Turbo), called by `vo.py` |
| `templates/<name>/clip.json` | Starters copied by `new` |
| `.agents/skills/clip-forge/SKILL.md` | Agent skill (Claude Code, Codex, Copilot); `.claude/skills/clip-forge` is a symlink to it. `skill install` copies it to each agent |
| `projects/<name>/` | One folder per clip: `clip.json`, `assets/`, `out/` (generated, git-ignored) |
| `projects/private-<name>/` | Same, but git-ignored entirely: never committed or pushed |

## Making a clip

1. `node forge.mjs new <name> --template <t>`, or write `projects/<name>/clip.json`.
2. Add screenshots to `assets/{lang}/` (or fill `capture` and run `capture`; the target site must be running).
3. `node forge.mjs preview <name>`, then **look at** `out/preview-*.jpg` before building. Fix layout there; it is ~10x faster than a build.
4. `node forge.mjs build <name>` (add `--lang`/`--format` to limit). Read the `vo` output: every line must say `OK`.
5. Verify the MP4: pull a few frames (`ffmpeg -ss <t> -frames:v 1`) and check loudness (`ebur128`, target about -14 LUFS).

You cannot hear audio. Check audio by structure (waveform or spectrogram via `showwavespic` / `showspectrumpic`,
durations, loudness) and tell the user to listen before publishing.

## Rules

- **Licensing of voices is a hard rule.** Never present a clip as publishable if its voice-over uses `say`
  (macOS licence 2F: personal, non-commercial only) or a Phonon `40m` model (CC BY-NC 4.0).
  Only `phonon-31m-en` (Apache-2.0), `vieneu` with a preset voice (VieNeu-TTS v3 Turbo, Apache-2.0) and `files`
  (own recordings) are publishable. A `vieneu` voice cloned with `ref_audio` is publishable only with the right to use
  that person's voice. `vo.py` prints warnings; relay them.
- Everything is timed in **beats** (`bpm`). Change scene `beats`, not seconds. Music, SFX and voice cues follow automatically.
  For an exact length, set `"duration"` (seconds): `forge.mjs` derives `bpm` from the total beats (`readClip`).
- Adding a scene type: add a builder in `engine/runtime.js` (`builders.<type>`), styles in `styles.css`,
  push any music cues into `cues`, document it in README.md, and check it in all three formats with `preview`.
- Keep `render(t)` deterministic: no `Date.now()`, no CSS animations or transitions, no randomness without a seed.
  Video scenes swap pre-extracted frames; anything that loads async in `render(t)` must push its promise to `pending`
  so `window.settle()` waits for it before the screenshot.
- Text in `clip.json` is inserted as HTML (`<br>`, `<em>`); it is authored content, not user input.
- Use Orca's built-in browser for looking at pages interactively. `capture` uses headless Playwright on purpose
  (reproducible, high-DPI, logged-in via `storageState`).
- Generated files live in `projects/*/out/` and `.cache/`; never commit them.
- When commands, scene types, music styles or voice engines change, update `.agents/skills/clip-forge/SKILL.md` too.
