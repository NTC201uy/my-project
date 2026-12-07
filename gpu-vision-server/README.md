# Animate StreamingVLM / vLLM GPU Vision Server (Up to 8 FPS)

This server gives Animate real **high-FPS continuous video understanding** powered by **vLLM** or **StreamingVLM** on a dedicated GPU (RTX 4090, L40S, or H100).

## 1. Start vLLM with a Vision-Language Model on your GPU
```bash
vllm serve Qwen/Qwen2.5-VL-7B-Instruct \
  --port 8000 \
  --limit-mm-per-prompt image=8 \
  --enable-prefix-caching
```

## 2. Start the Animate 8 FPS WebSocket Bridge
```bash
cd gpu-vision-server
pip install -r requirements.txt
VLLM_URL=http://127.0.0.1:8000/v1/chat/completions \
VLLM_MODEL=Qwen/Qwen2.5-VL-7B-Instruct \
uvicorn server:app --host 0.0.0.0 --port 8008
```

## 3. Connect Inside Animate
Open **Settings → StreamingVLM / vLLM GPU Vision**, set your FPS to **4 FPS** or **8 FPS**, paste `wss://your-gpu-host:8008/ws/stream` (or `ws://localhost:8008/ws/stream` locally), and tap **Connect GPU Vision**.
