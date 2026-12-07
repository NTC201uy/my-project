"""
Animate GPU StreamingVLM / vLLM Realtime Vision Server (up to 8 FPS)
--------------------------------------------------------------------
Receives continuous 1-8 FPS JPEG video frames over WebSocket from Animate,
maintains a rolling temporal frame window (StreamingVLM / sliding-window style),
and streams TOKEN-BY-TOKEN real-time visual understanding from a local vLLM /
MIT StreamingVLM / OpenAI-compatible GPU server (e.g. Qwen2.5-VL / Qwen3-VL).

Run on your GPU box:
  pip install -r requirements.txt
  VLLM_URL=http://127.0.0.1:8000/v1/chat/completions VLLM_MODEL=Qwen/Qwen2.5-VL-7B-Instruct uvicorn server:app --host 0.0.0.0 --port 8008
"""

import asyncio
import json
import os
import time
from collections import deque
from typing import Deque, Dict, Any

import httpx
from fastapi import FastAPI, WebSocket, WebSocketDisconnect

VLLM_URL = os.getenv("VLLM_URL", "http://127.0.0.1:8000/v1/chat/completions")
VLLM_MODEL = os.getenv("VLLM_MODEL", "Qwen/Qwen2.5-VL-7B-Instruct")
VLLM_API_KEY = os.getenv("VLLM_API_KEY", "EMPTY")
MAX_RING_FRAMES = int(os.getenv("MAX_RING_FRAMES", "32"))
INFER_INTERVAL_SEC = float(os.getenv("INFER_INTERVAL_SEC", "1.8"))
FRAMES_PER_INFERENCE = int(os.getenv("FRAMES_PER_INFERENCE", "6"))

app = FastAPI(title="Animate StreamingVLM GPU Bridge")


async def stream_vllm_temporal_inference(
    ws: WebSocket,
    frames: list[str],
    timeline: list[str],
    source_label: str = "live stream",
) -> str:
    content: list[Dict[str, Any]] = [
        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}}
        for b64 in frames
    ]
    recent = "\n".join(f"- {t}" for t in timeline[-5:]) or "(stream just started)"
    content.append(
        {
            "type": "text",
            "text": (
                f"You are watching a continuous real-time video stream ({len(frames)} ordered frames from an 8 FPS buffer, source: {source_label}).\n"
                f"Recent timeline:\n{recent}\n\n"
                "Describe what is actively happening, moving, or visible right now in ONE crisp live sentence (<22 words). No JSON, no markdown."
            ),
        }
    )

    headers = {"Content-Type": "application/json"}
    if VLLM_API_KEY and VLLM_API_KEY != "EMPTY":
        headers["Authorization"] = f"Bearer {VLLM_API_KEY}"

    t0 = time.monotonic()
    full_text = ""

    async with httpx.AsyncClient(timeout=25.0) as client:
        async with client.stream(
            "POST",
            VLLM_URL,
            headers=headers,
            json={
                "model": VLLM_MODEL,
                "stream": True,
                "temperature": 0.45,
                "max_tokens": 90,
                "messages": [
                    {
                        "role": "system",
                        "content": "You are a real-time StreamingVLM perception cortex for Animate. Stream crisp, live visual observations of motion and scene state.",
                    },
                    {"role": "user", "content": content},
                ],
            },
        ) as resp:
            resp.raise_for_status()
            async for raw_line in resp.aiter_lines():
                line = raw_line.strip()
                if not line.startswith("data:"):
                    continue
                payload = line[5:].strip()
                if not payload or payload == "[DONE]":
                    continue
                try:
                    chunk = json.loads(payload)
                    delta = chunk["choices"][0].get("delta", {}).get("content", "")
                    if delta:
                        full_text += delta
                        await ws.send_json(
                            {
                                "type": "delta",
                                "delta": delta,
                                "sceneUnderstanding": full_text.strip(),
                            }
                        )
                except Exception:
                    continue

    final_clean = full_text.strip()[:220]
    latency_ms = int((time.monotonic() - t0) * 1000)
    await ws.send_json(
        {
            "type": "final",
            "sceneUnderstanding": final_clean,
            "latencyMs": latency_ms,
            "backend": f"GPU StreamingVLM ({VLLM_MODEL})",
        }
    )
    return final_clean


@app.get("/health")
async def health() -> Dict[str, Any]:
    return {"status": "ok", "vllm_url": VLLM_URL, "model": VLLM_MODEL, "max_fps": 8, "streaming": True}


@app.websocket("/ws/stream")
async def ws_stream(ws: WebSocket) -> None:
    await ws.accept()
    ring: Deque[Dict[str, Any]] = deque(maxlen=MAX_RING_FRAMES)
    timeline: Deque[str] = deque(maxlen=12)
    last_infer = 0.0
    infer_busy = False
    source_label = "live stream"

    async def trigger_inference() -> None:
        nonlocal last_infer, infer_busy
        if infer_busy or len(ring) < 2:
            return
        infer_busy = True
        last_infer = time.monotonic()
        try:
            items = list(ring)
            step = max(1, len(items) // FRAMES_PER_INFERENCE)
            selected = [items[i]["data"] for i in range(0, len(items), step)][-FRAMES_PER_INFERENCE:]
            summary = await stream_vllm_temporal_inference(ws, selected, list(timeline), source_label)
            if summary:
                timeline.append(summary)
        except Exception as exc:
            await ws.send_json(
                {
                    "type": "error",
                    "sceneUnderstanding": f"GPU inference error: {str(exc)[:120]}",
                }
            )
        finally:
            infer_busy = False

    try:
        while True:
            msg = await ws.receive_json()
            if msg.get("type") == "config":
                if msg.get("source"):
                    source_label = str(msg["source"])
                continue
            if msg.get("type") == "frame" and msg.get("data"):
                if msg.get("source"):
                    source_label = str(msg["source"])
                ring.append({"ts": msg.get("ts"), "delta": msg.get("delta", 0), "data": msg["data"]})
                now = time.monotonic()
                high_motion = float(msg.get("delta", 0)) >= 0.075
                if (high_motion and now - last_infer >= 1.1) or (now - last_infer >= INFER_INTERVAL_SEC):
                    asyncio.create_task(trigger_inference())
    except WebSocketDisconnect:
        return
