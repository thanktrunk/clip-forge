# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["vieneu==3.8.5"]
# ///
"""Vietnamese TTS with VieNeu-TTS v3 Turbo (Apache-2.0 code, weights and preset voices).

usage: uv run audio/vieneu_tts.py <jobs.json>     synthesize every job, loading the model once
       uv run audio/vieneu_tts.py --list          list preset voices

jobs.json: [{"text": ..., "out": "line_01.wav", "voice": "Ngọc Huyền", "ref_audio": null,
             "seed": 7, "temperature": 0.8}, ...]
The first run downloads the model (~2 min). https://github.com/pnnbao97/VieNeu-TTS
"""
import json
import os
import random
import sys
import warnings

import numpy as np

warnings.filterwarnings('ignore')
os.environ.setdefault('HF_HUB_VERBOSITY', 'error')  # hide the anonymous-download notice
from vieneu import Vieneu  # noqa: E402

tts = Vieneu()

if sys.argv[1] == '--list':
    for label, voice_id in tts.list_preset_voices():
        print(f'{voice_id:16} {label.lstrip("⭐ ")}')
    sys.exit()

for job in json.loads(open(sys.argv[1], encoding='utf-8').read()):
    seed = int(job.get('seed', 7))  # sampling is random; seeding makes each take reproducible
    random.seed(seed)
    np.random.seed(seed)
    kwargs = {'temperature': float(job.get('temperature', 0.8))}
    if job.get('ref_audio'):
        kwargs['ref_audio'] = job['ref_audio']
    elif job.get('voice'):
        kwargs['voice'] = job['voice']
    tts.save(tts.infer(job['text'], **kwargs), job['out'])
