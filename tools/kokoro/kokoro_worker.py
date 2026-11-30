"""Outbound-only worker for the existing Kokoro CPU environment."""
import json
import os
import re
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

import imageio_ffmpeg
import numpy as np
import soundfile as sf
from kokoro import KPipeline

ROOT = Path(__file__).resolve().parent
CONFIG = json.loads((ROOT / 'kokoro.config.json').read_text(encoding='utf-8-sig'))
BASE = CONFIG['url']
TOKEN = os.environ.pop('LF_KOKORO_TOKEN')
CACHE = ROOT / '.kokoro_pending'
MODELS = {'en': ('a', 'hexgrad/Kokoro-82M', 'af_heart'),
          'zh': ('z', 'hexgrad/Kokoro-82M-v1.1-zh', 'zf_001')}
pipelines = {}


def rpc(op, job=None, **data):
    data['op'] = op
    if job:
        data.update(key=job['key'], ticket=job['ticket'])
    req = Request(BASE + '/functions/v1/kokoro-worker', json.dumps(data).encode(),
                  {'Content-Type': 'application/json', 'x-worker-token': TOKEN})
    try:
        with urlopen(req, timeout=30) as response:
            return json.load(response)
    except HTTPError as exc:
        raise ConnectionError(f'Gateway {exc.code}: {exc.read(1000).decode(errors="replace")}') from None


def inspect_mp3(path):
    result = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-hide_banner', '-nostats',
                             '-xerror', '-i', str(path), '-f', 'f32le', 'pipe:1'],
                            check=True, capture_output=True)
    if not re.search(r'Audio: mp3[^\n]*24000 Hz, mono[^\n]*64 kb/s', result.stderr.decode(errors='replace')):
        raise ValueError('Expected MP3 mono, 24 kHz, 64 kb/s')
    samples = np.frombuffer(result.stdout, dtype='<f4')
    if not samples.size or not np.isfinite(samples).all() or np.max(np.abs(samples)) < .001:
        raise ValueError('Audio empty, silent or invalid')
    return samples.size / 24000


def synthesize(job, target):
    lang = job['lang']
    code, model, voice = MODELS[lang]
    if lang not in pipelines:
        pipelines[lang] = KPipeline(lang_code=code, repo_id=model, device='cpu')
    with tempfile.TemporaryDirectory(dir=CACHE) as folder:
        wav, mp3 = Path(folder)/'speech.wav', Path(folder)/'speech.mp3'
        with sf.SoundFile(wav, 'w', samplerate=24000, channels=1) as stream:
            for segment in pipelines[lang](job['text'], voice=voice, speed=1.0):
                if segment.audio is None:
                    raise ValueError('Empty segment')
                stream.write(segment.audio.detach().cpu().numpy())
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-v','error','-i',str(wav),
                        '-ac','1','-ar','24000','-c:a','libmp3lame','-b:a','64k',str(mp3)],
                       check=True, capture_output=True)
        inspect_mp3(mp3)
        os.replace(mp3, target)


def process(job):
    key = job['key']
    if not re.fullmatch(r'(en|zh)_[a-z0-9]{1,8}', key):
        raise ValueError('Invalid key')
    path = CACHE / (key+'.mp3')
    stop = threading.Event()

    def heartbeat():
        while not stop.wait(30):
            try:
                if not rpc('renew', job):
                    return
            except OSError:
                pass

    threading.Thread(target=heartbeat, daemon=True).start()
    try:
        seconds = None
        if not job['uploaded']:
            if not path.is_file():
                synthesize(job, path)
            seconds = inspect_mp3(path)
            ready = rpc('prepare', job)
            if not ready:
                return
            if not ready['uploaded']:
                url = ready['uploadUrl']
                if urlsplit(url).netloc != urlsplit(BASE).netloc or urlsplit(url).scheme != 'https':
                    raise ValueError('Unexpected Storage URL')
                req = Request(url, path.read_bytes(), {'Content-Type':'audio/mpeg', 'apikey':CONFIG['publishableKey']}, method='PUT')
                try:
                    with urlopen(req, timeout=90):
                        pass
                except HTTPError as exc:
                    raise ConnectionError(f'Storage HTTP {exc.code}') from None
        elif path.is_file():
            seconds = inspect_mp3(path)
        rpc('finish', job, seconds=seconds)
        print('OK', key, seconds, flush=True)
        path.unlink(missing_ok=True)
    finally:
        stop.set()


def main():
    CACHE.mkdir(exist_ok=True)
    print('Kokoro ready. Ctrl+C to stop.', flush=True)
    while True:
        try:
            job = rpc('claim')
            if not job:
                time.sleep(25)
                continue
            print(job['key'], job['text'], flush=True)
            try:
                process(job)
            except (ConnectionError, TimeoutError, URLError):
                raise
            except Exception as exc:
                message = f'{type(exc).__name__}: {exc}'
                if isinstance(exc, subprocess.CalledProcessError):
                    message += ' ' + (exc.stderr or b'').decode(errors='replace')[-500:]
                print(message, flush=True)
                rpc('fail', job, detail=message)
        except (ConnectionError, TimeoutError, URLError) as exc:
            print('Connection:', exc, 'Retry in 30s.', flush=True)
            time.sleep(30)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        print('Stopped.')
