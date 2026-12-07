"""
Animate GPU StreamingVLM / vLLM Realtime Vision Server (up to 8 FPS)
--------------------------------------------------------------------
Receives continuous 1-8 FPS JPEG video frames over WebSocket from Animate,
maintains a rolling temporal frame window (StreamingVLM / sliding-window style),
and sends chronological multi-frame batches to a local vLLM / StreamingVLM
OpenAI-compatible GPU server (e.g. Qwen2.5-VL / Qwen3-VL on RTX 4090 / H100).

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
INFER_INTERVAL_SEC = float(os.getenv("INFER_INTERVAL_SEC", "2.0"))
FRAMES_PER_INFERENCE = int(os.getenv("FRAMES_PER_INFERENCE", "6"))

app = FastAPI(title="Animate StreamingVLM GPU Bridge")


async def run_vllm_temporal_inference(frames: list[str], timeline: list[str]) -> Dict[str, str]:
    content: list[Dict[str, Any]] = [
        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}}
        for b64 in frames
    ]
    recent = "\n".join(f"- {t}" for t in timeline[-5:]) or "(stream just started)"
    content.append(
        {
            "type": "text",
            "text": (
                f"You are watching a live continuous video stream ({len(frames)} ordered frames from an 8 FPS buffer).\n"
                f"Recent timeline:\n{recent}\n\n"
                "Describe what is actively happening or just changed across these frames in JSON:\n"
                '{"sceneUnderstanding": "crisp <16 word summary of live action", "reaction": "1 short lively sentence reacting to it"}'
            ),
        }
    )

    headers = {"Content-Type": "application/json"}
    if VLLM_API_KEY and VLLM_API_KEY != "EMPTY":
        headers["Authorization"] = f"Bearer {VLLM_API_KEY}"

    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            VLLM_URL,
            headers=headers,
            json={
                "model": VLLM_MODEL,
                "temperature": 0.6,
                "max_tokens": 180,
                "messages": [
                    {
                        "role": "system",
                        "content": "You are a real-time StreamingVLM perception engine for Animate. Focus on live motion, UI/game changes, and visual causality.",
                    },
                    {"role": "user", "content": content},
                ],
            },
        )
        resp.raise_for_status()
        raw = resp.json()["choices"][0]["message"]["content"].strip()

    try:
        parsed = json.loads(raw)
        return {
            "sceneUnderstanding": str(parsed.get("sceneUnderstanding", raw))[:180],
            "reaction": str(parsed.get("reaction", ""))[:260],
        }
    except Exception:
        return {"sceneUnderstanding": raw[:180], "reaction": raw[:260]}


@app.get("/health")
async def health() -> Dict[str, Any]:
    return {"status": "ok", "vllm_url": VLLM_URL, "model": VLLM_MODEL, "max_fps": 8}


@app.websocket("/ws/stream")
async def ws_stream(ws: WebSocket) -> None:
    await ws.accept()
    ring: Deque[Dict[str, Any]] = deque(maxlen=MAX_RING_FRAMES)
    timeline: Deque[str] = deque(maxlen=12)
    last_infer = 0.0
    infer_busy = False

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
            result = await run_vllm_temporal_inference(selected, list(timeline))
            if result["sceneUnderstanding"]:
                timeline.append(result["sceneUnderstanding"])
            await ws.send_json(result)
        except Exception as exc:
            await ws.send_json(
                {
                    "sceneUnderstanding": f"GPU inference error: {str(exc)[:120]}",
                    "reaction": "",
                }
            )
        finally:
            infer_busy = False

    try:
        while True:
            msg = await ws.receive_json()
            if msg.get("type") == "frame" and msg.get("data"):
                ring.append({"ts": msg.get("ts"), "delta": msg.get("delta", 0), "data": msg["data"]})
                now = time.monotonic()
                high_motion = float(msg.get("delta", 0)) >= 0.075
                if (high_motion and now - last_infer >= 1.2) or (now - last_infer >= INFER_INTERVAL_SEC):
                    asyncio.create_task(trigger_inference())
    except WebSocketDisconnect:
        return
