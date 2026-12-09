# Animate ThinkStream & StreamingVLM GPU Vision Server (Up to 8 FPS)

This server gives Animate real **high-FPS continuous streaming video reasoning** powered directly by the bundled **[ThinkStream](../ThinkStream)** repository (**ECCV 2026 — "Thinking in Streaming Video"**) or any **vLLM / OpenAI-compatible** VLM on a dedicated GPU (RTX 4090, L40S, or H100).

## Option A — Native ThinkStream-3B (Recommended, uses bundled `ThinkStream/` repo)

Uses `ThinkStream`'s **Watch-Think-Speak** paradigm, **Reasoning-Compressed Streaming Memory (RCSM)**, and CUDA Graph `StreamingWindowInferenceEngine` with automatic visual KV-cache eviction.

### 1. Install dependencies on your CUDA GPU machine
```bash
pip install -r ThinkStream/requirements.txt
pip install -r gpu-vision-server/requirements.txt
```

### 2. Launch Animate's Native ThinkStream Server
```bash
cd gpu-vision-server
VISION_BACKEND=thinkstream \
THINKSTREAM_MODEL_ID=CASIA-IVA-Lab/ThinkStream-3B \
THINKSTREAM_MODEL_TYPE=qwen2.5vl \
THINKSTREAM_MAX_THINK_TOKENS=24 \
uvicorn server:app --host 0.0.0.0 --port 8008
```

This exposes:
- `ws://localhost:8008/ws/stream` — Stateful live WebSocket streaming (frames, live query injection, KV-cache reset, Watch/Think/Speak/Silent events + RCSM telemetry)
- `POST http://localhost:8008/v1/chat/completions` — OpenAI-compatible SSE endpoint backed by ThinkStream
- `GET http://localhost:8008/health` — Live ThinkStream CUDA, model, and RCSM KV-cache status
- `POST http://localhost:8008/api/thinkstream/reset` — Reset KV cache & RCSM memory

---

## Option B — vLLM / Qwen2.5-VL Bridge (with Watch-Think-Speak)

### 1. Start vLLM with a Vision-Language Model
```bash
vllm serve Qwen/Qwen2.5-VL-7B-Instruct \
  --port 8000 \
  --limit-mm-per-prompt image=8 \
  --enable-prefix-caching
```

### 2. Start the Animate WebSocket Bridge
```bash
cd gpu-vision-server
pip install -r requirements.txt
VISION_BACKEND=vllm \
VLLM_URL=http://127.0.0.1:8000/v1/chat/completions \
VLLM_MODEL=Qwen/Qwen2.5-VL-7B-Instruct \
uvicorn server:app --host 0.0.0.0 --port 8008
```

---

## Connect Inside Animate
Open **Settings → 8 FPS VLM**, pick **ThinkStream-3B (Native Repo GPU)**, paste `wss://your-gpu-host:8008/ws/stream` (or `ws://localhost:8008/ws/stream` locally), and tap **Connect GPU Vision**.
