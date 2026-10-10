"""Private Vietnamese TTS service for QuangIT (CPU ONNX)."""
import hmac
import io
import os
import re
import subprocess
import threading
from functools import lru_cache
from pathlib import Path

import soundfile as sf
import torch
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import Response
from huggingface_hub import hf_hub_download
from kokoro_vietnamese.core import DEFAULT_HF_REPO_ID, SAMPLE_RATE, VOICES, merge_audio_chunks
from kokoro_vietnamese.onnx_cli import KokoroVietnameseONNX
from pydantic import BaseModel, Field

app = FastAPI(title='QuangIT Kokoro Vietnamese', docs_url=None, redoc_url=None, openapi_url=None)
_lock = threading.Lock()
_engine = None
_engine_error = None


@lru_cache(maxsize=14)
def load_voice(name: str):
    filename = VOICES[name]['filename']
    path = Path(hf_hub_download(repo_id=DEFAULT_HF_REPO_ID, filename=filename))
    return torch.load(path, map_location='cpu', weights_only=True)


def get_engine():
    global _engine, _engine_error
    if _engine is None:
        try:
            _engine = KokoroVietnameseONNX(device='cpu', voice='diem_trinh')
            _engine_error = None
        except Exception as exc:
            _engine_error = type(exc).__name__ + ': ' + str(exc)
            raise
    return _engine


def authorize(authorization: str = Header(default='')):
    expected = os.getenv('KOKORO_API_TOKEN', '')
    supplied = authorization.removeprefix('Bearer ').strip()
    if not expected or not hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail='Unauthorized')


class SpeechRequest(BaseModel):
    model: str = 'kokoro-vi'
    input: str = Field(min_length=1, max_length=20000)
    voice: str = 'diem_trinh'
    speed: float = Field(default=1.0, ge=0.65, le=1.5)
    response_format: str = 'wav'


def split_safe(text: str, max_chars: int = 230) -> list[str]:
    normalized = re.sub(r'\s+', ' ', text.strip())
    result = []
    while normalized:
        if len(normalized) <= max_chars:
            result.append(normalized)
            break
        # Avoid cutting words and keep every segment safely below Kokoro's phoneme limit.
        bound = normalized.rfind(' ', 100, max_chars + 1)
        if bound < 100:
            bound = max_chars
        result.append(normalized[:bound].strip())
        normalized = normalized[bound:].strip()
    return result


@app.get('/health')
def health():
    return {'status': 'ok' if _engine is not None else 'loading', 'model': 'kokoro-vi', 'loaded': _engine is not None}


@app.get('/v1/voices', dependencies=[Depends(authorize)])
def voices():
    return {'voices': [{'id': name, 'name': item['label']} for name, item in VOICES.items()]}


@app.post('/v1/audio/speech', dependencies=[Depends(authorize)])
def speech(payload: SpeechRequest):
    if payload.model != 'kokoro-vi':
        raise HTTPException(400, 'Unsupported model')
    if payload.voice not in VOICES:
        raise HTTPException(400, 'Unsupported voice')
    if payload.response_format not in ('wav', 'mp3'):
        raise HTTPException(400, 'Only wav and mp3 are supported')

    try:
        with _lock:
            engine = get_engine()
            engine.voicepack = load_voice(payload.voice)
            chunks = []
            for piece in split_safe(payload.input):
                part, _ = engine.synthesize(piece, speed=payload.speed)
                if len(part):
                    chunks.append(part)
            audio = merge_audio_chunks(chunks, round(SAMPLE_RATE * 0.05))
        if len(audio) == 0:
            raise HTTPException(422, 'No audio generated')
        output = io.BytesIO()
        sf.write(output, audio, SAMPLE_RATE, format='WAV')
        raw = output.getvalue()
        if payload.response_format == 'mp3':
            process = subprocess.run(
                ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'wav', '-i', 'pipe:0', '-f', 'mp3', '-b:a', '128k', 'pipe:1'],
                input=raw, capture_output=True, timeout=45, check=True,
            )
            raw = process.stdout
        ext = payload.response_format
        return Response(raw, media_type='audio/mpeg' if ext == 'mp3' else 'audio/wav', headers={'Content-Disposition': f'inline; filename="quangit-voice.{ext}"'})
    except HTTPException:
        raise
    except Exception as exc:
        import logging
        logging.exception('TTS generation failed')
        raise HTTPException(500, 'TTS generation failed') from exc


@app.on_event('startup')
def startup():
    def init():
        with _lock:
            try:
                get_engine()
            except Exception:
                import logging
                logging.exception('Model warmup failed')
    threading.Thread(target=init, daemon=True).start()

[executed on device: interdata.1701093923 (3466b4d8-b22a-46cb-b3ea-b7f38bc5a0d2)]
