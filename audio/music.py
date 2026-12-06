# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy>=1.26"]
# ///
"""Synthesize a soundtrack that follows a clip's timeline.

usage: uv run audio/music.py <clip.json> <timeline.json> <out_dir>
writes: music.wav (full mix), bed.wav (music only), sfx.wav (sound effects only)

Everything is generated from code, so the result is free to publish.
"""
import json
import os
import sys
import wave
import zlib
from pathlib import Path

import numpy as np

clip = json.loads(Path(sys.argv[1]).read_text())
tl = json.loads(Path(sys.argv[2]).read_text())
out_dir = Path(sys.argv[3])
out_dir.mkdir(parents=True, exist_ok=True)

cfg = clip.get('music') or {}
SR = 44100
B = 60 / tl['bpm']
DUR = tl['duration']
N = int(DUR * SR)
TOTAL = tl['totalBeats']
DROP, BREAK, FINAL = tl['drop'], tl['break'], tl['final']
# The seed picks the composition (progression, arpeggio, bass line, melody); same seed = same song.
# Without one, it comes from the clip name, so every project gets its own tune.
SEED = int(os.environ.get('FORGE_MUSIC_SEED') or cfg.get('seed', zlib.crc32(clip.get('name', 'clip').encode()) % 10000))
rng = np.random.default_rng(SEED)        # sound textures: noise, reverb, pans
comp = np.random.default_rng([SEED, 1])  # composition

KEYS = {'C': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'E': 4, 'F': 5, 'F#': 6, 'Gb': 6,
        'G': -5, 'G#': -4, 'Ab': -4, 'A': -3, 'A#': -2, 'Bb': -2, 'B': -1}
DEGREE = {1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9}
ROMAN = {1: 'I', 2: 'ii', 3: 'iii', 4: 'IV', 5: 'V', 6: 'vi'}
# Scale degrees of the major key, one chord per bar.
PROGRESSIONS = {
    'pop': [1, 5, 6, 4], 'pop-minor': [6, 4, 1, 5], 'lift': [1, 4, 6, 5], 'anthem': [4, 1, 5, 6], 'bounce': [1, 4, 1, 5],
    'lofi': [2, 5, 1, 6], 'lofi-turn': [1, 6, 2, 5], 'lofi-soul': [4, 3, 2, 1], 'lofi-drift': [1, 4, 3, 6],
    'calm': [1, 6, 4, 5], 'float': [1, 5, 4, 4], 'glow': [4, 5, 3, 6], 'open': [6, 5, 4, 5], 'still': [1, 4, 6, 4],
    # Starting on vi gives a minor colour without leaving the key.
    'saga': [6, 4, 5, 3], 'brood': [6, 3, 4, 4], 'night': [6, 4, 5, 5], 'pulse': [6, 6, 4, 5], 'smoke': [6, 5, 4, 3],
    'sun': [1, 5, 6, 5], 'island': [4, 5, 1, 1], 'campfire': [1, 5, 4, 1], 'stride': [1, 1, 4, 5],
}
ARPS = [  # eighth notes: (chord tone, octave) or None for a rest
    [(0, 0), (1, 0), (2, 0), (1, 12), (2, 0), (1, 0), (0, 12), (2, 0)],
    [(0, 0), (2, 0), (1, 12), (2, 0), (0, 12), (2, 0), (1, 12), (2, 0)],
    [(0, 0), (1, 0), (2, 0), (0, 12), (2, 12), (0, 12), (2, 0), (1, 0)],
    [(2, 0), (1, 0), (0, 0), (1, 0), (2, 0), (0, 12), (1, 12), (0, 12)],
    [(0, 0), None, (2, 0), (1, 12), None, (2, 0), (0, 12), None],
]
BASSES = [  # (beat, beats, semitones above the root)
    [(0, 1.25, 0), (1.5, .5, 0), (2, .9, 0), (3, .45, 0), (3.5, .45, 12)],
    [(k * .5, .4, 12 * (k % 2)) for k in range(8)],
    [(0, 1.8, 0), (2, .9, 0), (3, .9, 7)],
    [(0, .9, 0), (1.5, .45, 0), (2.5, .45, 0), (3, .9, 7)],
    [(k + .5, .4, 0) for k in range(4)],                    # 4: house off-beat
    [(k * .5, .4, 0) for k in range(8)],                    # 5: driving straight eighths
    [(0, 3.5, 0)],                                          # 6: one long note per bar
    [(0, .7, 0), (.75, .25, 0), (1.5, .9, 0), (3, .45, 7), (3.5, .45, 0)],  # 7: hip-hop
]
RHYTHMS = [  # melody bars: (beat, beats)
    [(0, 1), (1, .5), (1.5, .5), (2, 1), (3, 1)],
    [(0, 1), (1, 1), (2, .5), (2.5, .5), (3, 1)],
    [(0, 1), (1, .5), (1.5, .5), (2, 2)],
    [(0, .5), (.5, .5), (1, 1), (2, 2)],
    [(0, 1.5), (1.5, .5), (2, 1), (3, 1)],
    [(.5, .5), (1, .5), (1.5, .5), (2, 1.5)],
    [(0, .5), (.5, .5), (1, .5), (1.5, .5), (2, 1), (3, 1)],
    [(0, 2), (2, 1), (3, 1)],
]
ENDINGS = [[(0, 1), (1, 1), (2, 2)], [(0, .5), (.5, .5), (1, 1), (2, 2)], [(0, 1.5), (1.5, .5), (2, 2)], [(0, 2), (2, 2)]]
# Defaults for every style; each style below overrides what it needs.
STYLE_DEFAULTS = dict(sevenths=False, arps=[0], basses=[0], kick=[], clap=[], hats=0, hat_level=(0, 0), open_hat=False,
                      bass=True, lead=False, pad=1.0, pad_tone='warm', pluck=1.0, pluck_tone='pluck', swing=0.0,
                      lowpass=None, vinyl=0.0, pump=0.0, kick_level=.9, clap_level=1.0, hit=False)
STYLES = {
    'upbeat-pop': dict(progs=['pop', 'pop-minor', 'lift', 'anthem', 'bounce'], arps=[0, 1, 2, 3], basses=[0, 1, 3],
                       kick=[0, 1, 2, 3], clap=[1, 3], hats=8, hat_level=(.12, .2), lead=True, pump=.45),
    'chill-lofi': dict(progs=['lofi', 'lofi-turn', 'lofi-soul', 'lofi-drift'], sevenths=True, arps=[0, 2, 3, 4], basses=[0, 2, 3],
                       kick=[0, 2.5], clap=[1, 3], hats=8, hat_level=(.07, .12),
                       pad=1.15, pluck=.75, swing=.09, lowpass=4200, vinyl=.012, pump=.25),
    'minimal-tech': dict(progs=['calm', 'glow', 'open', 'still', 'lift'], arps=[0, 1, 2, 4], basses=[0, 2, 3],
                         kick=[0, 2], hats=16, hat_level=(.05, .09), pad=.7, pluck=1.15, pump=.35),
    'ambient': dict(progs=['calm', 'float', 'glow', 'still'], sevenths=True, arps=[0, 3, 4], bass=False, lead=True,
                    pad=1.3, pluck=.6, lowpass=6000),
    'corporate': dict(progs=['pop', 'lift', 'sun', 'stride', 'calm'], arps=[0, 1, 2], basses=[0, 2, 3],
                      kick=[0, 1, 2, 3], hats=8, hat_level=(.05, .1), lead=True,
                      pad=.85, pluck=1.25, kick_level=.55, pump=.2),
    'cinematic': dict(progs=['saga', 'brood', 'pop-minor', 'open'], arps=[3, 4], basses=[6],
                      kick=[0, 2.5], lead=True, pad=1.45, pad_tone='saw', pluck=.6, kick_level=.75, hit=True, pump=.15),
    'house': dict(progs=['pulse', 'night', 'pop-minor', 'open'], sevenths=True, arps=[1, 4], basses=[4],
                  kick=[0, 1, 2, 3], clap=[1, 3], hats=16, hat_level=(.04, .08), open_hat=True,
                  pad=.8, pluck=.9, pump=.6),
    'hiphop': dict(progs=['smoke', 'lofi', 'brood', 'lofi-soul'], sevenths=True, arps=[4], basses=[7],
                   kick=[0, 1.75, 2.5], clap=[2], hats=8, hat_level=(.08, .13), pad=.9, pluck=.7, pluck_tone='mallet',
                   swing=.1, lowpass=5000, vinyl=.006, kick_level=1.0, clap_level=1.1, pump=.3),
    'tropical': dict(progs=['island', 'sun', 'pop', 'bounce'], arps=[1, 2], basses=[3],
                     kick=[0, 1, 2, 3], clap=[.75, 1.5, 2.75, 3.5], hats=8, hat_level=(.04, .09), lead=True,
                     pad=.7, pluck=1.3, pluck_tone='mallet', swing=.04, kick_level=.7, clap_level=.4, pump=.35),
    'news': dict(progs=['pulse', 'brood', 'open', 'night'], arps=[1, 2], basses=[5],
                 kick=[0, 2], hats=16, hat_level=(.04, .08), pad=.8, pad_tone='saw', pluck=1.0, kick_level=.7),
    'synthwave': dict(progs=['night', 'saga', 'pop-minor', 'pulse'], arps=[0, 1, 2], basses=[5],
                      kick=[0, 1, 2, 3], clap=[1, 3], hats=8, hat_level=(.06, .12), lead=True,
                      pad=1.2, pad_tone='saw', pluck=.9, clap_level=1.2, pump=.4),
    'acoustic-folk': dict(progs=['campfire', 'stride', 'lift', 'pop'], arps=[0, 2, 3], basses=[2],
                          kick=[0, 2], hats=8, hat_level=(.025, .05), pad=.45, pluck=1.4, pluck_tone='guitar',
                          swing=.05, lowpass=7000, kick_level=.5, pump=.1),
}
STYLE = cfg.get('style', 'upbeat-pop')
if STYLE not in STYLES:
    sys.exit(f"unknown music style '{STYLE}'; choose one of: {', '.join(STYLES)}")
style = {**STYLE_DEFAULTS, **STYLES[STYLE], **cfg.get('overrides', {})}
shift = KEYS[cfg.get('key', 'C')]


def chord_pcs(deg, sevenths):
    r = DEGREE[deg]
    pcs = [r, r + (4 if deg in (1, 4, 5) else 3), r + 7]
    if sevenths:
        pcs.append(r + (11 if deg in (1, 4) else 10))
    return [p % 12 for p in pcs]


def voice(pcs, prev=None, lo=53):
    """Pick the inversion closest to the previous chord, so the pads move smoothly."""
    cands = []
    for i in range(len(pcs)):
        rot = pcs[i:] + pcs[:i]
        v = [lo + (rot[0] - lo) % 12]
        for p in rot[1:]:
            v.append(v[-1] + (p - v[-1]) % 12)
        cands.append(v)
    if prev is None:
        return min(cands, key=lambda v: abs(v[0] - 60))
    return min(cands, key=lambda v: sum(min(abs(a - b) for b in prev) for a in v) + abs(np.mean(v) - 64) * .3)


PROG_NAME = str(cfg.get('progression') or comp.choice(style['progs']))
DEGREES = PROGRESSIONS[PROG_NAME]
chords, prev = [], None
for deg in DEGREES:
    pcs = chord_pcs(deg, style['sevenths'])
    prev = voice(pcs, prev)
    chords.append((prev, 36 + DEGREE[deg], pcs))
CHORDS = [([m + shift for m in v], r + shift) for v, r, _ in chords]
TONIC = [m + shift for m in voice(chord_pcs(1, style['sevenths']), chords[-1][0])]
ARP_I, BASS_I = int(comp.choice(style['arps'])), int(comp.choice(style['basses']))
ARP, BASS = ARPS[ARP_I], BASSES[BASS_I]


def nearest(pool, x):
    return min(pool, key=lambda m: abs(m - x))


def make_melody():
    """Four bars over the four chords (in C): motif, answer, motif again, cadence."""
    penta = [m for m in range(67, 89) if m % 12 in (0, 2, 4, 7, 9)]
    a, b = comp.choice(len(RHYTHMS), 2, replace=False)
    plan = [RHYTHMS[a], RHYTHMS[b], RHYTHMS[a], ENDINGS[comp.integers(len(ENDINGS))]]
    note = nearest(penta, int(comp.integers(72, 82)))
    bars = []
    for bar, rhythm in enumerate(plan):
        pcs = chords[bar][2]
        tones = [m for m in range(67, 89) if m % 12 in pcs]
        if bar == 2:  # repeat the opening contour, moved to fit this chord
            first = bars[0][0][1]
            off = nearest(tones, first) - first
            phrase = [(t, nearest(tones if t in (0, 2) else penta, m + off), d) for t, m, d in bars[0]]
            bars.append(phrase)
            note = phrase[-1][1]
            continue
        phrase = []
        for i, (t, d) in enumerate(rhythm):
            if bar == 3 and i == len(rhythm) - 1:  # land on the chord's root or third
                note = nearest([m for m in tones if m % 12 in pcs[:2]], note)
            elif t in (0, 2) or d >= 1.5:  # strong beat: a chord tone, pulled back toward the middle
                target = note + int(comp.choice([-4, -2, 2, 4, 5])) + round((76 - note) * .3)
                note = nearest([m for m in tones if m != note] or tones, target)
            else:  # passing note: a step or two along the pentatonic scale
                step = int(comp.choice([-2, -1, -1, 1, 1, 2]))
                step = -abs(step) if note > 82 else abs(step) if note < 71 else step
                k = penta.index(nearest(penta, note)) + step
                note = penta[int(np.clip(k, 0, len(penta) - 1))]
            phrase.append((t, note, d))
        bars.append(phrase)
    return bars


MELODY = make_melody()  # (beat in bar, MIDI note in C, beats), transposed by key when placed


def bus():
    return np.zeros((2, N))


def place(dst, sig, t0, gain=1.0, pan=0.0):
    i = int(round(t0 * SR))
    if i >= N or i + len(sig) <= 0:
        return
    s = sig[max(0, -i): N - i] * gain
    i = max(0, i)
    left, right = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    dst[0, i:i + len(s)] += s * left * 1.414
    dst[1, i:i + len(s)] += s * right * 1.414


def tt(sec):
    return np.arange(max(1, int(sec * SR))) / SR


def hz(midi):
    return 440 * 2 ** ((midi - 69) / 12)


def adsr(n, a=.01, d=.1, s=.7, r=.1):
    t = np.arange(n) / SR
    env = np.where(t < a, t / max(a, 1e-4), s + (1 - s) * np.exp(-(t - a) / max(d, 1e-4)))
    return env * np.clip((n / SR - t) / max(r, 1e-4), 0, 1)


def fft_filter(x, lo=None, hi=None, order=2):
    X = np.fft.rfft(x, axis=-1)
    f = np.fft.rfftfreq(x.shape[-1], 1 / SR)
    g = np.ones_like(f)
    if hi:
        g /= np.sqrt(1 + (f / hi) ** (2 * order))
    if lo:
        g /= np.sqrt(1 + (lo / np.maximum(f, 1e-3)) ** (2 * order))
    return np.fft.irfft(X * g, n=x.shape[-1], axis=-1)


def reverb(x, seconds=1.8, decay=3.2, wet=.25):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    out = np.empty_like(x)
    size = x.shape[1] + n
    for ch in range(2):
        ir = fft_filter(rng.standard_normal(n) * np.exp(-t * decay), lo=200, hi=6000)
        ir /= np.sqrt(np.sum(ir ** 2))
        out[ch] = x[ch] + np.fft.irfft(np.fft.rfft(x[ch], size) * np.fft.rfft(ir, size), size)[: x.shape[1]] * wet
    return out


def pad_note(f, sec, tone='warm'):
    t = tt(sec)
    sig = np.zeros_like(t)
    if tone == 'saw':  # brighter, buzzier: more harmonics, wider detune (synthwave, cinematic)
        for det in (-0.18, -0.06, 0.07, 0.17):
            for k in range(1, 16):
                sig += np.sin(2 * np.pi * f * 2 ** (det / 12) * k * t + k * det * 3) / k * (0.93 ** k)
        return fft_filter(sig, hi=3200) * adsr(len(t), a=.25, d=.6, s=.85, r=.5) * .085
    for det in (-0.12, 0, 0.11):
        for k in range(1, 9):
            sig += np.sin(2 * np.pi * f * 2 ** (det / 12) * k * t + k * det) / k * (0.8 ** k)
    return sig * adsr(len(t), a=.35, d=.6, s=.8, r=.5) * .12


def pluck(f, sec=.9, bright=1.0):
    t = tt(sec)
    sig = sum(np.sin(2 * np.pi * f * k * t) / k ** 1.3 * np.exp(-t * (3 + k * 2.2 / bright)) for k in range(1, 12))
    return sig * np.minimum(1, t / .003) * .35


def mallet(f, sec=.7):
    """Marimba-like: a sine with the wooden 4x overtone, short decay."""
    t = tt(sec)
    sig = np.sin(2 * np.pi * f * t) * np.exp(-t * 6) + .35 * np.sin(2 * np.pi * f * 3.93 * t) * np.exp(-t * 22)
    return sig * np.minimum(1, t / .002) * .4


def guitar(f, sec=1.2):
    """Plucked string (Karplus-Strong), computed a period at a time."""
    n, p = int(sec * SR), max(2, int(round(SR / f)))
    y = np.zeros(n + p + 1)
    y[:p + 1] = fft_filter(rng.uniform(-1, 1, p + 1), hi=min(6000, f * 9))
    for i in range(p + 1, n + p + 1, p):
        j = min(i + p, n + p + 1)
        y[i:j] = .996 * .5 * (y[i - p:j - p] + y[i - p - 1:j - p - 1])
    return y[p + 1:] * np.minimum(1, np.arange(n) / 30) * .5


def bell(f, sec=1.6):
    t = tt(sec)
    parts = [(1, 1, 2.2), (2.0, .45, 3.5), (2.76, .3, 5), (5.4, .12, 8), (8.9, .05, 12)]
    return sum(a * np.sin(2 * np.pi * f * r * t) * np.exp(-t * d) for r, a, d in parts) * np.minimum(1, t / .002) * .3


def bass_note(f, sec):
    t = tt(sec)
    sig = np.sin(2 * np.pi * f * t) + .25 * np.sin(2 * np.pi * 2 * f * t)
    return np.tanh(1.6 * sig) * adsr(len(t), a=.005, d=.18, s=.65, r=.05) * .42


def kick():
    t = tt(.45)
    return np.sin(2 * np.pi * np.cumsum(48 + 95 * np.exp(-t * 28)) / SR) * np.exp(-t * 7)


def clap():
    t = tt(.25)
    env = np.exp(-t * 22)
    for off in (.011, .022):
        env += .6 * np.exp(-np.maximum(t - off, 0) * 60) * (t >= off)
    return fft_filter(rng.standard_normal(len(t)) * env, lo=900, hi=5500) * .55


def hat(sec=.06, level=.16):
    t = tt(sec)
    return fft_filter(rng.standard_normal(len(t)) * np.exp(-t * 70), lo=7000) * level


def crash(sec=2.2):
    t = tt(sec)
    return fft_filter(rng.standard_normal(len(t)) * np.exp(-t * 2.2), lo=4500) * .22


def boom(sec=1.6):
    t = tt(sec)
    return np.sin(2 * np.pi * np.cumsum(38 + 40 * np.exp(-t * 6)) / SR) * np.exp(-t * 2.5) * .8


def whoosh(sec=.55, level=.5):
    t = tt(sec)
    n = rng.standard_normal(len(t))
    sweep = t / sec
    mix = fft_filter(n, lo=250, hi=1500) * (1 - sweep) + fft_filter(n, lo=1500, hi=7000) * sweep * .7
    return mix * np.sin(np.pi * t / sec) ** 2 * level


def pop(level=.55):
    t = tt(.09)
    return np.sin(2 * np.pi * np.cumsum(380 + 700 * (t / .09) ** .6) / SR) * np.exp(-t * 38) * level


def riser(sec):
    t = tt(sec)
    x = t / sec
    n = fft_filter(rng.standard_normal(len(t)), lo=800, hi=9000)
    return (n * .5 + np.sin(2 * np.pi * np.cumsum(220 + 900 * x ** 2) / SR) * .25) * x ** 2.5 * .5


# ── arrangement ──────────────────────────────────────────────────────────────
pads, plucks, bass, drums, lead, fx = bus(), bus(), bus(), bus(), bus(), bus()
kick_times = []
swing = lambda b: b + (style['swing'] if (b * 2) % 2 == 1 else 0)  # delay off-beat 8ths

for bar in range(int(np.ceil(FINAL / 4))):
    beat0 = bar * 4
    notes, root = CHORDS[bar % len(CHORDS)]
    length = min(4, FINAL - beat0) * B
    for m in notes:
        place(pads, pad_note(hz(m), length + .4, style['pad_tone']), beat0 * B, gain=style['pad'], pan=(m - 60) / 12)
    for i, step in enumerate(ARP):
        b = beat0 + i * .5
        if b >= FINAL:
            break
        if step is None:
            continue
        m = notes[step[0]] + step[1]
        lvl = (.45 if b < DROP else .6) * style['pluck']
        if style['pluck_tone'] == 'guitar':
            sig = guitar(hz(m + 12))
        elif style['pluck_tone'] == 'mallet':
            sig = mallet(hz(m + 12))
        else:
            sig = pluck(hz(m + 12), bright=.6 if b < DROP else 1)
        place(plucks, sig, swing(b) * B, gain=lvl, pan=(-.35, .35)[i % 2])

    if DROP <= beat0 < BREAK:
        if style['bass']:
            for off, dur, up in BASS:
                place(bass, bass_note(hz(root + up), dur * B), swing(beat0 + off) * B)
        for k in style['kick']:
            place(drums, kick(), (beat0 + k) * B, gain=style['kick_level'])
            kick_times.append((beat0 + k) * B)
        for k in style['clap']:
            place(drums, clap(), swing(beat0 + k) * B, gain=style['clap_level'], pan=.05)
        if style['hats']:
            step = 4 / style['hats']
            for k in range(style['hats']):
                b = beat0 + k * step
                place(drums, hat(level=style['hat_level'][k % 2]), swing(b) * B, pan=.3)
        if style['open_hat']:
            for k in range(4):
                place(drums, hat(sec=.22, level=.09), (beat0 + k + .5) * B, pan=-.25)
        if style['hit'] and beat0 > DROP and bar % 2 == 0:  # cinematic: a deep hit every other bar
            place(drums, boom(), beat0 * B, gain=.55)
        if style['lead'] and beat0 >= DROP + 8:
            for off, m, dur in MELODY[bar % 4]:
                place(lead, bell(hz(m + shift), sec=dur * B + 1.0), (beat0 + off) * B, gain=.55, pan=-.1)

if DROP >= 4:
    for k in range(int(DROP) - 4, int(DROP)):
        place(drums, hat(level=.08), (k + .5) * B, pan=.3)
    if style['clap']:
        for i, b in enumerate(np.arange(DROP - 2, DROP, .25)):
            place(drums, clap(), b * B, gain=.15 + .35 * i / 8)
    place(fx, riser(4 * B), (DROP - 4) * B, gain=.7)
    place(drums, boom(), DROP * B, gain=.9)
    place(drums, crash(), DROP * B, pan=-.2)

if BREAK < FINAL:
    place(fx, riser((FINAL - BREAK) * B)[::-1], BREAK * B, gain=.35)

top = TONIC  # always resolve home on the end card
for m in [top[0] - 12, *top, top[0] + 12]:
    place(pads, pad_note(hz(m), max(1.0, (TOTAL - FINAL) * B), style['pad_tone']), FINAL * B, gain=1.2)
place(drums, boom(), FINAL * B, gain=.6)
place(drums, crash(3), FINAL * B, gain=.8)
for i, m in enumerate((72, 76, 79, 84)):
    place(lead, bell(hz(m + shift), 2.5), (FINAL + i * .25) * B, gain=.5, pan=(-.4, -.1, .2, .4)[i])

for b in tl['cues']['whoosh']:
    place(fx, whoosh(), b * B, pan=.3)
for b in tl['cues']['pop']:
    place(fx, pop(.35), b * B, pan=float(rng.uniform(-.4, .4)))
for b in tl['cues']['ding']:
    place(fx, bell(hz(88), 1.4), b * B + .05, gain=.6, pan=.15)
    place(fx, bell(hz(93), 1.6), b * B + .13, gain=.6, pan=.15)

# ── mix ──────────────────────────────────────────────────────────────────────
t = np.arange(N) / SR
duck = np.ones(N)
for k in kick_times:
    m = (t >= k) & (t < k + .5)
    duck[m] -= style['pump'] * np.exp(-(t[m] - k) / .11)
duck = np.clip(duck, .5, 1)

open_mix = np.clip(t / max(DROP * B, 1e-3), 0, 1) ** 2 if DROP > 0 else np.ones(N)
music = pads + plucks
music = fft_filter(music, hi=900) * (1 - open_mix) + music * open_mix
music = music * np.where(t < DROP * B, 1, duck) + bass * duck
if style['vinyl']:
    music += fft_filter(rng.standard_normal((2, N)), lo=1500, hi=8000) * style['vinyl']

bed = reverb(music + lead * .9, wet=.28) + drums
if style['lowpass']:
    bed = fft_filter(bed, hi=style['lowpass'])
bed = fft_filter(bed, lo=30)
sfx = fft_filter(reverb(fx, seconds=1.2, wet=.18), lo=30)

fade = np.clip(t / .4, 0, 1) * np.clip((DUR - t) / 2.2, 0, 1)
bed *= fade
sfx *= fade
drive = 1.1
peak = np.max(np.abs(np.tanh((bed + sfx) * drive) / np.tanh(drive))) or 1.0


def write(name, x):
    with wave.open(str(out_dir / name), 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1).T * 32767).astype('<i2').tobytes())


write('music.wav', np.tanh((bed + sfx) * drive) / np.tanh(drive) / peak * .9)
write('bed.wav', bed * drive / np.tanh(drive) / peak * .72)
write('sfx.wav', sfx * drive / np.tanh(drive) / peak * .72)
print(f"music: {STYLE} in {cfg.get('key', 'C')}, seed {SEED}: {PROG_NAME} "
      f"({' '.join(ROMAN[d] for d in DEGREES)}), arp {ARP_I}, bass {BASS_I}, {DUR:.2f}s "
      f"(drop {DROP}, break {BREAK}, final {FINAL} beats) -> {out_dir}")
