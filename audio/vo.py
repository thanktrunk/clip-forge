# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""Generate a voice-over for one language and mix it with the soundtrack.

usage: uv run audio/vo.py <project_dir> <timeline.json> <lang> <out_dir>
reads clip.json "voiceover"[lang]; writes out_dir/mix-<lang>.wav, out_dir/<name>-<lang>.srt, out_dir/vo-<lang>/line_NN.wav

Engines:
  phonon  local Phonon TTS via `uvx ptts`. phonon-31m-en is Apache-2.0 (publishable);
          the 40m models are CC BY-NC 4.0 (non-commercial only).
  vieneu  Vietnamese via VieNeu-TTS v3 Turbo (audio/vieneu_tts.py). Apache-2.0 code, weights and preset voices
          (publishable). Cloning a voice with "ref_audio" needs the right to use that person's voice.
  say     macOS voices. Personal, non-commercial use only (macOS licence, section 2F).
  files   your own recordings: <project>/<dir>/line_01.wav, line_02.wav, ... (or "file" per line).
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

project = Path(sys.argv[1])
tl = json.loads(Path(sys.argv[2]).read_text())
lang = sys.argv[3]
out_dir = Path(sys.argv[4])
clip = json.loads((project / 'clip.json').read_text())
cfg = clip['voiceover'][lang]
B = 60 / tl['bpm']
vo_dir = out_dir / f'vo-{lang}'
vo_dir.mkdir(parents=True, exist_ok=True)

UVX = os.environ.get('FORGE_UVX') or shutil.which('uvx') or str(Path.home() / '.local/bin/uvx')
UV = os.environ.get('FORGE_UV') or shutil.which('uv') or str(Path.home() / '.local/bin/uv')
PHONON_DEFAULT = {'en': 'hf://gradium/phonon-31m-en'}
PUBLISHABLE_MODELS = {'hf://gradium/phonon-31m-en'}
TRIM = ('silenceremove=start_periods=1:start_threshold=-45dB,areverse,'
        'silenceremove=start_periods=1:start_threshold=-45dB,areverse')
VOICE_FX = ('highpass=f=90,equalizer=f=250:t=q:w=1:g=-2,equalizer=f=3500:t=q:w=1.2:g=3,'
            'deesser=i=0.4,acompressor=threshold=-20dB:ratio=3:attack=5:release=80:makeup=3')
MAX_AUTOFIT = 1.12


def run(*args):
    subprocess.run([str(a) for a in args], check=True, stdout=subprocess.DEVNULL)


def duration(path):
    return float(subprocess.check_output(
        ['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(path)]))


engine = cfg.get('engine', 'phonon')
model = cfg.get('model') or PHONON_DEFAULT.get(lang) or f'hf://gradium/phonon-40m-{lang}'
publishable = (engine in ('files', 'vieneu')) or (engine == 'phonon' and model in PUBLISHABLE_MODELS)
cloned = engine == 'vieneu' and any(line.get('ref_audio', cfg.get('ref_audio')) for line in cfg['lines'])
if cloned:
    print(f'  ! [{lang}] cloned voice (ref_audio): publishable only if you have the right to use that person\'s voice.')
if engine == 'say':
    print(f'  ! [{lang}] macOS voice "{cfg.get("voice")}": personal use only, NOT publishable.')
elif engine == 'phonon' and not publishable:
    print(f'  ! [{lang}] {model} is CC BY-NC 4.0: non-commercial use only, NOT publishable as an ad.')

scenes = {s['id']: s for s in tl['scenes']}
scene_list = tl['scenes']


def scene_of(ref):
    return scene_list[ref] if isinstance(ref, int) else scenes[ref]


lines = cfg['lines']
placed = []

if engine == 'vieneu':  # one process for all lines: the model loads once
    jobs = []
    for i, line in enumerate(lines, 1):
        ref = line.get('ref_audio', cfg.get('ref_audio'))
        jobs.append({'text': line['text'], 'out': str(vo_dir / f'raw_{i:02}.wav'),
                     'voice': line.get('voice', cfg.get('voice', 'Ngọc Huyền')),
                     'ref_audio': str(project / ref) if ref else None,
                     'seed': line.get('seed', cfg.get('seed', 7)),
                     'temperature': line.get('temperature', cfg.get('temperature', 0.8))})
    jobs_file = vo_dir / 'vieneu-jobs.json'
    jobs_file.write_text(json.dumps(jobs, ensure_ascii=False), encoding='utf-8')
    run(UV, 'run', '--quiet', '--script', Path(__file__).parent / 'vieneu_tts.py', jobs_file)
    jobs_file.unlink()
for i, line in enumerate(lines, 1):
    sc = scene_of(line['scene'])
    start_beat = sc['startBeat'] + sc.get('delayBeats', 0) + line.get('offset', .3)
    # A line may run until the next line starts (or the clip ends), never over it.
    if i < len(lines):
        nxt = scene_of(lines[i]['scene'])
        until_beat = nxt['startBeat'] + nxt.get('delayBeats', 0) + lines[i].get('offset', .3)
    else:
        until_beat = tl['totalBeats']
    until_beat = line.get('until', until_beat)
    room = (until_beat - start_beat) * B - .15

    clip_path = vo_dir / f'line_{i:02}.wav'
    if engine == 'files':
        raw = project / (line.get('file') or f"{cfg.get('dir', f'vo/{lang}')}/line_{i:02}.wav")
        if not raw.exists():
            sys.exit(f'missing recording: {raw}')
    elif engine == 'vieneu':
        raw = vo_dir / f'raw_{i:02}.wav'
    elif engine == 'say':
        raw = vo_dir / f'raw_{i:02}.aiff'
        run('say', '-v', line.get('voice', cfg['voice']), '-r', line.get('rate', cfg.get('rate', 185)), '-o', raw, line['text'])
    else:
        raw = vo_dir / f'raw_{i:02}.wav'
        run(UVX, 'ptts', '-m', model, '-l', cfg.get('lang', lang), '-q', 'q8_0',
            '-v', line.get('voice', cfg.get('voice', 'Zoey')), '-s', line.get('seed', cfg.get('seed', 7)),
            line['text'], '-o', raw)

    trimmed = vo_dir / f'trim_{i:02}.wav'
    run('ffmpeg', '-loglevel', 'error', '-y', '-i', raw, '-af', TRIM, '-ar', '44100', '-ac', '1', trimmed)
    d = duration(trimmed)
    tempo = line.get('tempo', 1.0)
    if tempo == 1.0 and d > room and cfg.get('autofit', True) and d / room <= MAX_AUTOFIT:
        tempo = round(d / room + .005, 3)
    run('ffmpeg', '-loglevel', 'error', '-y', '-i', trimmed, '-af', f'atempo={tempo},{VOICE_FX}',
        '-ar', '44100', '-ac', '1', clip_path)
    d = duration(clip_path)
    status = 'OK' if d <= room + .01 else f'TOO LONG by {d - room:.2f}s: shorten the line or give the scene more beats'
    fit = f' (sped up x{tempo})' if tempo != 1.0 else ''
    print(f'  [{lang}] {i}: {start_beat * B:5.2f}s +{d:.2f}s / {room:.2f}s {status}{fit}  {line["text"]}')
    placed.append((clip_path, start_beat * B, d, line['text']))
    for tmp in (trimmed, raw if engine != 'files' else None):
        if tmp:
            Path(tmp).unlink(missing_ok=True)

inputs, chains = [], []
for k, (path, start, _, _) in enumerate(placed):
    inputs += ['-i', str(path)]
    ms = int(round(start * 1000))
    chains.append(f'[{k + 2}]adelay={ms}|{ms},pan=stereo|c0=c0|c1=c0[v{k}]')
labels = ''.join(f'[v{k}]' for k in range(len(placed)))
graph = ';'.join(chains + [
    f'{labels}amix=inputs={len(placed)}:normalize=0,volume=1.6,asplit=2[vo][key]',
    # Duck only the music under the voice; SFX stay on top.
    '[0][key]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=350:makeup=1[bed]',
    f'[bed][1][vo]amix=inputs=3:normalize=0,apad=whole_dur={tl["duration"]:.3f},loudnorm=I=-14:TP=-1.5:LRA=9[a]',
])
# forge.mjs says whether music is on. Never infer it from bed.wav: out/ keeps files from earlier builds,
# so a stale bed.wav would put music back into a --no-music build.
bed, sfx = out_dir / 'bed.wav', out_dir / 'sfx.wav'
music_on = os.environ.get('FORGE_MUSIC', '1') != '0' and bed.exists() and sfx.exists()
silence = ['-f', 'lavfi', '-t', f'{tl["duration"]:.3f}', '-i', 'anullsrc=r=44100:cl=stereo']
beds = ['-i', bed, '-i', sfx] if music_on else silence + silence  # music off: mix the voice over silence
run('ffmpeg', '-loglevel', 'error', '-y', *beds, *inputs, '-filter_complex', graph,
    '-map', '[a]', '-ar', '44100', '-t', f'{tl["duration"]:.3f}', out_dir / f'mix-{lang}.wav')


def ts(s):
    return f'{int(s // 3600):02}:{int(s % 3600 // 60):02}:{int(s % 60):02},{int(s * 1000 % 1000):03}'


srt = [f'{k}\n{ts(start)} --> {ts(start + d + .4)}\n{text}\n' for k, (_, start, d, text) in enumerate(placed, 1)]
(out_dir / f"{clip['name']}-{lang}.srt").write_text('\n'.join(srt), encoding='utf-8')
print(f'  [{lang}] voice-over mixed ({"publishable" if publishable else "NOT publishable"})')
(out_dir / f'vo-{lang}.json').write_text(json.dumps({'engine': engine,
                                                     'model': model if engine == 'phonon' else 'VieNeu-TTS v3 Turbo' if engine == 'vieneu' else None,
                                                     'publishable': publishable}))
