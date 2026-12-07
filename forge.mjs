#!/usr/bin/env node
// clip-forge CLI. Run `node forge.mjs help` for usage.
import { chromium } from 'playwright';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SIZES = { vertical: [1080, 1920], square: [1080, 1080], landscape: [1920, 1080] };
const HELP = `clip-forge: data-driven short clips (scenes -> frames -> MP4, plus music and voice-over)

usage: node forge.mjs <command> [project] [options]

commands
  new <name> [--template app-promo]   create projects/<name> from a template
  templates                           list templates
  capture <project>                   screenshot web pages listed in clip.json "capture"
  login <project>                     open a browser, log in by hand, save the session for capture
  preview <project>                   contact sheet of every scene -> out/preview-<lang>-<format>.jpg
  timeline <project>                  write out/timeline.json (scene beats + music cues)
  music <project>                     generate music.wav / bed.wav / sfx.wav
  vo <project> [--lang en]            generate and mix the voice-over
  build <project>                     timeline + music + voice-over + render + encode
  voices [--lang en|vi]               list voices (Phonon; --lang vi or --engine vieneu: VieNeu-TTS)
  doctor                              check that ffmpeg, uv and Chromium are available
  skill install|status|uninstall      install the clip-forge agent skill for Claude Code, Codex and Copilot
        [--agent claude,codex,copilot] [--dir <skills folder>]   (default: every agent found on this machine)

options
  --lang en,vi          languages (default: clip.json "languages")
  --format vertical     vertical | square | landscape, comma-separated (default: clip.json "formats")
  --no-music            skip music      --no-vo   skip the voice-over
  --seed 42             music seed for music/build (overrides clip.json; try a few to audition tunes)
  --keep-frames         keep rendered frames in .cache/`;

// ── helpers ────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const flag = name => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && !['--no-music', '--no-vo', '--keep-frames'].includes(args[i - 1])));
const die = msg => { console.error(`error: ${msg}`); process.exit(1); };
const log = msg => console.log(msg);

function which(cmd, fallbacks = []) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' });
  if (r.status === 0) return r.stdout.trim();
  return fallbacks.find(existsSync);
}
const UV = which('uv', [join(homedir(), '.local/bin/uv')]);
const UVX = which('uvx', [join(homedir(), '.local/bin/uvx')]);

function run(cmd, cmdArgs, { quiet = false, env } = {}) {
  const r = spawnSync(cmd, cmdArgs, { stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit', env: { ...process.env, ...env } });
  if (r.status !== 0) die(`${cmd} failed${quiet && r.stderr ? `:\n${r.stderr.toString().slice(-2000)}` : ''}`);
  return r;
}

function projectDir(name) {
  if (!name) die('missing project name');
  const dir = isAbsolute(name) || name.includes('/') ? resolve(name) : join(ROOT, 'projects', name);
  if (!existsSync(join(dir, 'clip.json'))) die(`no clip.json in ${dir}`);
  return dir;
}
const rawClip = dir => JSON.parse(readFileSync(join(dir, 'clip.json'), 'utf8'));
// "duration": seconds overrides "bpm": the tempo is chosen so the scenes' beats fill exactly that time.
// Music, SFX and voice cues all follow the bpm, so nothing else changes.
const readClip = dir => {
  const clip = rawClip(dir);
  if (clip.duration) {
    const beats = clip.scenes.reduce((sum, s) => sum + s.beats, 0);
    clip.bpm = beats * 60 / clip.duration;
  }
  return clip;
};
const paceNote = clip => {
  if (!clip.duration) return '';
  const advice = clip.bpm > 135 ? ': fast, consider fewer beats or a longer duration'
    : clip.bpm < 75 ? ': slow, consider more beats or a shorter duration' : '';
  return ` (bpm ${clip.bpm.toFixed(1)} from duration ${clip.duration}s${advice})`;
};
const outDir = dir => { const o = join(dir, 'out'); mkdirSync(o, { recursive: true }); return o; };
const list = (value, fallback) => (value ? value.split(',') : fallback).map(s => s.trim()).filter(Boolean);

// Video scenes: extract the frames each one shows (cropped to the format, at the clip fps) into .cache, once.
// A clip shorter than its scene is slowed down to fit (down to 0.4x), then holds its last frame.
function videoFrames(dir, clip, lang, format) {
  const [W, H] = SIZES[format];
  const fps = clip.fps ?? 30;
  const B = 60 / clip.bpm;
  const result = {};
  clip.scenes.forEach((s, i) => {
    if (s.type !== 'video') return;
    const id = s.id ?? `s${i}`;
    const path = typeof s.video === 'object' ? s.video[format] ?? Object.values(s.video)[0] : s.video;  // per-format clips
    const src = join(dir, String(path).replaceAll('{lang}', lang));
    if (!existsSync(src)) { log(`  ! video scene "${id}": missing ${src}`); return; }
    const start = (typeof s.start === 'object' ? s.start[format] : s.start) ?? 0;
    const need = s.beats * B;
    const avail = Number(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', src], { quiet: true }).stdout.toString()) - start;
    const speed = s.speed ?? Math.max(.4, Math.min(1, avail / need));
    const [fx, fy] = s.focus ?? [.5, .5];
    const key = JSON.stringify({ src, mtime: statSync(src).mtimeMs, start, need, speed, fx, fy, W, H, fps });
    const out = join(ROOT, '.cache', 'video', clip.name, `${format}-${id}`);
    const keyFile = join(out, 'key.json');
    if (!existsSync(keyFile) || readFileSync(keyFile, 'utf8') !== key) {
      rmSync(out, { recursive: true, force: true });
      mkdirSync(out, { recursive: true });
      run('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(start), '-t', String(need * speed + .1), '-i', src, '-an',
        '-vf', `setpts=PTS/${speed},fps=${fps},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}:(iw-${W})*${fx}:(ih-${H})*${fy}`,
        '-q:v', '3', join(out, '%04d.jpg')]);
      writeFileSync(keyFile, key);
      if (speed < 1) log(`  video scene "${id}": ${avail.toFixed(2)}s clip slowed to ${speed.toFixed(2)}x to fill ${need.toFixed(2)}s`);
    }
    const count = readdirSync(out).filter(f => f.endsWith('.jpg')).length;
    result[id] = { base: pathToFileURL(out + '/').href, count, fps };
  });
  return result;
}

async function openClip(dir, lang, format) {
  const clip = readClip(dir);
  const [width, height] = SIZES[format] ?? die(`unknown format "${format}"`);
  const VIDEO_FRAMES = videoFrames(dir, clip, lang, format);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('pageerror', e => console.error(`  page error: ${e.message}`));
  await page.addInitScript(injected => Object.assign(window, injected), {
    CLIP: clip, LANG: lang, FORMAT: format, BASE: pathToFileURL(dir + '/').href, VIDEO_FRAMES,
  });
  await page.goto(pathToFileURL(join(ROOT, 'engine/template.html')).href);
  await page.evaluate(() => window.READY);
  return { browser, page, clip };
}

async function writeTimeline(dir) {
  const clip = readClip(dir);
  const { browser, page } = await openClip(dir, clip.languages?.[0] ?? 'en', (clip.formats ?? ['vertical'])[0]);
  const timeline = await page.evaluate(() => window.TIMELINE);
  await browser.close();
  const file = join(outDir(dir), 'timeline.json');
  writeFileSync(file, JSON.stringify(timeline, null, 2));
  return { file, timeline };
}

// ── commands ───────────────────────────────────────────────────────────────
const commands = {
  help() { log(HELP); },

  templates() {
    for (const t of readdirSync(join(ROOT, 'templates'))) {
      const c = JSON.parse(readFileSync(join(ROOT, 'templates', t, 'clip.json'), 'utf8'));
      log(`${t.padEnd(20)} ${c.description ?? ''}`);
    }
  },

  new() {
    const name = positional[1] ?? die('usage: new <name> [--template app-promo]');
    const template = opt('template', 'app-promo');
    const src = join(ROOT, 'templates', template);
    if (!existsSync(src)) die(`no template "${template}" (see: node forge.mjs templates)`);
    const dst = join(ROOT, 'projects', name);
    if (existsSync(dst)) die(`projects/${name} already exists`);
    cpSync(src, dst, { recursive: true });
    const clip = rawClip(dst);
    clip.name = name;
    writeFileSync(join(dst, 'clip.json'), JSON.stringify(clip, null, 2) + '\n');
    log(`created projects/${name} from "${template}". Edit projects/${name}/clip.json, then: node forge.mjs preview ${name}`);
  },

  async capture() {
    const dir = projectDir(positional[1]);
    const clip = readClip(dir);
    const cap = clip.capture ?? die('clip.json has no "capture" section');
    const langs = list(opt('lang'), cap.languages ?? clip.languages ?? ['en']);
    const vp = cap.viewport ?? { width: 393, height: 852 };
    const storageState = cap.storageState ? resolve(dir, cap.storageState) : undefined;
    if (storageState && !existsSync(storageState)) die(`storageState not found: ${storageState}`);
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: vp, deviceScaleFactor: cap.scale ?? 2, isMobile: cap.mobile ?? true, hasTouch: cap.mobile ?? true, storageState });
    const page = await context.newPage();
    for (const lang of langs) {
      for (const shot of cap.shots) {
        const url = new URL(shot.path.replaceAll('{lang}', lang), cap.baseUrl).href;
        await page.goto(url, { waitUntil: 'load' });
        if (new URL(page.url()).origin !== new URL(cap.baseUrl).origin) {
          await browser.close();
          die(`${url} redirected to ${page.url()}: probably not logged in. Refresh the session: node forge.mjs login ${positional[1]}`);
        }
        for (const sel of [].concat(shot.click ?? [])) await page.click(sel);
        await page.waitForTimeout(shot.wait ?? 1000);
        await page.evaluate(sels => sels.forEach(s => document.querySelectorAll(s).forEach(e => e.remove())), cap.hide ?? []);
        const file = join(dir, (cap.out ?? 'assets/{lang}').replaceAll('{lang}', lang), `${shot.name}.png`);
        mkdirSync(dirname(file), { recursive: true });
        await page.screenshot({ path: file, fullPage: shot.fullPage ?? true });
        log(`  ${lang} ${shot.name} <- ${url}`);
      }
    }
    await browser.close();
  },

  async login() {
    const dir = projectDir(positional[1]);
    const cap = readClip(dir).capture ?? die('clip.json has no "capture" section');
    const file = resolve(dir, cap.storageState ?? 'session.json');
    const browser = await chromium.launch({ headless: false });
    const context = await browser.newContext({ viewport: cap.viewport ?? { width: 393, height: 852 } });
    const page = await context.newPage();
    await page.goto(cap.baseUrl);
    log(`Log in in the browser window, then press Enter here to save the session to ${file}`);
    await new Promise(res => process.stdin.once('data', res));
    mkdirSync(dirname(file), { recursive: true });
    await context.storageState({ path: file });
    await browser.close();
    log(`saved ${file}${cap.storageState ? '' : ' (add "storageState": "session.json" to capture)'}`);
    process.exit(0);
  },

  async timeline() {
    const dir = projectDir(positional[1]);
    const { file, timeline } = await writeTimeline(dir);
    log(`${file}\n${timeline.totalBeats} beats = ${timeline.duration.toFixed(2)}s at ${+timeline.bpm.toFixed(2)} BPM (drop ${timeline.drop}, final ${timeline.final})${paceNote(readClip(dir))}`);
  },

  async music(dir = projectDir(positional[1])) {
    const clip = readClip(dir);
    if (clip.music === false) return log('music disabled in clip.json');
    const { file } = await writeTimeline(dir);
    UV ?? die('uv not found: install from https://docs.astral.sh/uv/');
    run(UV, ['run', '--quiet', '--script', join(ROOT, 'audio/music.py'), join(dir, 'clip.json'), file, outDir(dir)], { env: { FORGE_MUSIC_SEED: opt('seed', '') } });
  },

  async vo(dir = projectDir(positional[1]), langs) {
    const clip = readClip(dir);
    const file = join(outDir(dir), 'timeline.json');
    if (!existsSync(file)) await writeTimeline(dir);
    for (const lang of langs ?? list(opt('lang'), clip.languages ?? ['en'])) {
      if (!clip.voiceover?.[lang]) { log(`  [${lang}] no voiceover configured, skipping`); continue; }
      run(UV, ['run', '--quiet', '--script', join(ROOT, 'audio/vo.py'), dir, file, lang, outDir(dir)], { env: { FORGE_UVX: UVX, FORGE_UV: UV, FORGE_MUSIC: clip.music !== false && !flag('no-music') ? '1' : '0' } });
    }
  },

  async preview() {
    const dir = projectDir(positional[1]);
    const clip = readClip(dir);
    for (const lang of list(opt('lang'), clip.languages ?? ['en'])) {
      for (const format of list(opt('format'), clip.formats ?? ['vertical'])) {
        const { browser, page } = await openClip(dir, lang, format);
        const tl = await page.evaluate(() => window.TIMELINE);
        const B = 60 / tl.bpm;
        const tmp = join(ROOT, '.cache', `preview-${clip.name}-${lang}-${format}`);
        rmSync(tmp, { recursive: true, force: true });
        mkdirSync(tmp, { recursive: true });
        const shots = [];
        for (const [k, s] of tl.scenes.entries()) {
          const t = (s.startBeat + s.delayBeats + Math.min(s.beats * .6, s.beats - .5)) * B;
          await page.evaluate(x => { window.render(x); return window.settle(); }, t);
          const f = join(tmp, `${String(k).padStart(2, '0')}.jpg`);
          await page.screenshot({ path: f, type: 'jpeg', quality: 85 });
          shots.push(f);
        }
        await browser.close();
        const [W, H] = SIZES[format];
        const w = format === 'landscape' ? 480 : 300;
        const h = Math.round((w * H) / W / 2) * 2;
        const cols = Math.min(shots.length, format === 'landscape' ? 3 : 5);
        const layout = shots.map((_, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join('|');
        const scale = shots.map((_, i) => `[${i}]scale=${w}:${h}[s${i}]`).join(';');
        const ins = shots.map((_, i) => `[s${i}]`).join('');
        const out = join(outDir(dir), `preview-${lang}-${format}.jpg`);
        run('ffmpeg', ['-loglevel', 'error', '-y', ...shots.flatMap(f => ['-i', f]), '-filter_complex',
          shots.length > 1 ? `${scale};${ins}xstack=inputs=${shots.length}:layout=${layout}:fill=white` : `[0]scale=${w}:${h}`,
          '-frames:v', '1', out]);
        rmSync(tmp, { recursive: true, force: true });
        log(`  ${out}`);
      }
    }
  },

  async build() {
    const dir = projectDir(positional[1]);
    const clip = readClip(dir);
    const langs = list(opt('lang'), clip.languages ?? ['en']);
    const formats = list(opt('format'), clip.formats ?? ['vertical']);
    const out = outDir(dir);
    const { timeline } = await writeTimeline(dir);
    log(`${clip.name}: ${timeline.duration.toFixed(2)}s, ${langs.join('+')} x ${formats.join('+')}${paceNote(clip)}`);
    const music = clip.music !== false && !flag('no-music');
    if (music) await commands.music(dir);
    const voLangs = flag('no-vo') ? [] : langs.filter(l => clip.voiceover?.[l]);
    if (voLangs.length) await commands.vo(dir, voLangs);
    const fps = clip.fps ?? 30;

    for (const lang of langs) {
      for (const format of formats) {
        const frames = join(ROOT, '.cache', `${clip.name}-${lang}-${format}`);
        rmSync(frames, { recursive: true, force: true });
        mkdirSync(frames, { recursive: true });
        const { browser, page } = await openClip(dir, lang, format);
        const total = Math.round(timeline.duration * fps);
        for (let i = 0; i < total; i++) {
          await page.evaluate(t => { window.render(t); return window.settle(); }, i / fps);
          await page.screenshot({ path: join(frames, `${String(i).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
          if (i % fps === 0) process.stdout.write(`\r  rendering ${lang}/${format} ${Math.round((100 * i) / total)}%`);
        }
        process.stdout.write(`\r  rendering ${lang}/${format} done   \n`);
        await browser.close();

        const audio = voLangs.includes(lang) ? join(out, `mix-${lang}.wav`) : music ? join(out, 'music.wav') : null;
        const file = join(out, `${clip.name}-${lang}-${format}.mp4`);
        run('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', String(fps), '-i', join(frames, '%05d.jpg'),
          ...(audio ? ['-i', audio] : []),
          '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p',
          ...(audio ? ['-c:a', 'aac', '-b:a', '192k', ...(audio.endsWith('music.wav') ? ['-af', 'loudnorm=I=-14:TP=-1.5:LRA=7'] : []), '-shortest'] : ['-an']),
          '-movflags', '+faststart', file]);
        if (!flag('keep-frames')) rmSync(frames, { recursive: true, force: true });
        const vo = existsSync(join(out, `vo-${lang}.json`)) && voLangs.includes(lang) ? JSON.parse(readFileSync(join(out, `vo-${lang}.json`), 'utf8')) : null;
        log(`  -> ${file}${vo && !vo.publishable ? '   (voice-over NOT publishable)' : ''}`);
      }
    }
  },

  voices() {
    if (opt('engine') === 'vieneu' || opt('lang') === 'vi') {
      return run(UV ?? die('uv not found'), ['run', '--quiet', '--script', join(ROOT, 'audio/vieneu_tts.py'), '--list']);
    }
    run(UVX ?? die('uvx not found'), ['ptts', '--list-voices', '-l', opt('lang', 'en')]);
  },

  doctor() {
    const checks = [
      ['ffmpeg', which('ffmpeg')],
      ['ffprobe', which('ffprobe')],
      ['uv', UV],
      ['uvx', UVX],
      ['say (macOS, drafts only)', which('say')],
      ['chromium (playwright)', existsSync(chromium.executablePath()) ? chromium.executablePath() : null],
    ];
    for (const [name, path] of checks) log(`${path ? 'ok ' : 'MISSING'}  ${name}${path ? `  ${path}` : ''}`);
    if (!checks[5][1]) log('fix: npx playwright install chromium');
  },
};

// ── agent skill ────────────────────────────────────────────────────────────
// One SKILL.md (Agent Skills format) serves Claude Code, Codex and GitHub Copilot; only the folder differs.
// Installed copies get the repo path, so an agent can make clips from any directory.
const SKILL_SRC = join(ROOT, '.agents/skills/clip-forge');
const AGENT_HOMES = {
  claude: join(homedir(), '.claude'),
  codex: process.env.CODEX_HOME || join(homedir(), '.codex'),
  copilot: join(homedir(), '.copilot'),
};
const skillText = () => readFileSync(join(SKILL_SRC, 'SKILL.md'), 'utf8')
  .replace(/^(---\n[\s\S]*?\n---\n)/, `$1\n> Installed by \`node forge.mjs skill install\`. The clip-forge repo is at \`${ROOT}\`:\n> \`cd\` there before running any command. Re-run the install after updating the repo.\n`);
const skillTargets = () => {
  if (opt('dir')) return [['dir', join(resolve(opt('dir')), 'clip-forge'), true]];
  const asked = opt('agent');
  const names = asked ? list(asked) : Object.keys(AGENT_HOMES).filter(a => existsSync(AGENT_HOMES[a]));
  for (const a of names) if (!AGENT_HOMES[a]) die(`unknown agent "${a}" (claude, codex, copilot)`);
  return names.map(a => [a, join(AGENT_HOMES[a], 'skills', 'clip-forge'), Boolean(asked)]);
};
const skillState = dir => {
  const f = join(dir, 'SKILL.md');
  if (!existsSync(f)) return 'missing';
  return readFileSync(f, 'utf8') === skillText() ? 'current' : 'outdated';
};
commands.skill = () => {
  const action = positional[1] ?? 'status';
  const claudeCopy = join(AGENT_HOMES.claude, 'skills', 'clip-forge');
  if (action === 'install') {
    const targets = skillTargets();
    if (!targets.length) die('no agent found (~/.claude, ~/.codex, ~/.copilot). Pick one: --agent claude|codex|copilot, or --dir <path>');
    for (const [agent, dir, explicit] of targets) {
      // Copilot also reads ~/.claude/skills: a second copy would show the skill twice.
      if (agent === 'copilot' && !explicit && (targets.some(t => t[0] === 'claude') || existsSync(join(claudeCopy, 'SKILL.md')))) {
        log(`  copilot  skipped: Copilot already reads ${claudeCopy} (force with --agent copilot)`);
        continue;
      }
      rmSync(dir, { recursive: true, force: true });
      cpSync(SKILL_SRC, dir, { recursive: true, dereference: true });
      writeFileSync(join(dir, 'SKILL.md'), skillText());
      log(`  ${agent.padEnd(8)} installed  ${dir}`);
    }
  } else if (action === 'uninstall') {
    const targets = opt('dir') || opt('agent') ? skillTargets() : Object.keys(AGENT_HOMES).map(a => [a, join(AGENT_HOMES[a], 'skills', 'clip-forge')]);
    for (const [agent, dir] of targets) {
      const f = join(dir, 'SKILL.md');
      if (!existsSync(f)) continue;
      if (!/^name: clip-forge$/m.test(readFileSync(f, 'utf8'))) { log(`  ${agent.padEnd(8)} left alone: ${dir} is not the clip-forge skill`); continue; }
      rmSync(dir, { recursive: true, force: true });
      log(`  ${agent.padEnd(8)} removed    ${dir}`);
    }
  } else if (action === 'status') {
    const targets = opt('dir') ? skillTargets() : Object.keys(AGENT_HOMES).map(a => [a, join(AGENT_HOMES[a], 'skills', 'clip-forge')]);
    for (const [agent, dir] of targets) {
      const found = agent === 'dir' || existsSync(AGENT_HOMES[agent]);
      log(`  ${agent.padEnd(8)} ${found ? skillState(dir).padEnd(9) : 'not found'.padEnd(9)}  ${dir}`);
    }
    if (!opt('dir') && skillState(claudeCopy) !== 'missing' && skillState(join(AGENT_HOMES.copilot, 'skills', 'clip-forge')) !== 'missing') {
      log('  ! installed for both Claude and Copilot: Copilot reads both folders and lists the skill twice');
    }
    log(`  in this repo: .agents/skills/clip-forge (Codex, Copilot) and .claude/skills/clip-forge (Claude Code) load it automatically`);
  } else die('usage: skill install|status|uninstall [--agent claude,codex,copilot] [--dir <path>]');
};

const cmd = commands[positional[0] ?? 'help'] ?? (() => die(`unknown command "${positional[0]}". Try: node forge.mjs help`));
await cmd();
