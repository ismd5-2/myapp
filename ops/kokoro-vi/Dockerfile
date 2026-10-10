FROM python:3.11-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HF_HOME=/data/hf OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libsndfile1 libgomp1 ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir 'torch==2.5.1+cpu' --index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir 'fastapi>=0.115,<1' 'uvicorn>=0.30,<1' 'numpy>=1.24,<3' 'onnxruntime>=1.20,<2' 'soundfile>=0.12,<1' 'huggingface_hub>=0.27,<2' 'vig2p>=0.1.0'
COPY vendor/Kokoro-Vietnamese-main/ /app/vendor/kokoro/
RUN pip install --no-cache-dir --no-deps /app/vendor/kokoro
COPY api.py jobs.py /app/
EXPOSE 8888
CMD ["uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8888", "--workers", "1", "--no-access-log"]
