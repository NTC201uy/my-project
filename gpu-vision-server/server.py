"""
Animate GPU ThinkStream & StreamingVLM Realtime Vision Server (up to 8 FPS)
--------------------------------------------------------------------------
Supports TWO high-performance GPU vision backends:

1. NATIVE THINKSTREAM (`VISION_BACKEND=thinkstream`, bundled `../ThinkStream` repo):
   Runs ECCV 2026 ThinkStream (`CASIA-IVA-Lab/ThinkStream-3B`) directly on your GPU
   using `StreamingWindowInferenceEngine` (CUDA Graphs + FlashAttention 2 + RCSM
   visual KV-cache eviction + Watch-Think-Speak `<think>/<response>/<silent>`).

2. vLLM / OpenAI-Compatible StreamingVLM (`VISION_BACKEND=vllm`):
   Streams chronological multi-frame windows to a local vLLM / Qwen2.5-VL / Qwen3-VL
   server with optional Watch-Think-Speak structured reasoning & RCSM trace memory.

`VISION_BACKEND=auto` (default) uses native ThinkStream when CUDA + ThinkStream deps
are available, otherwise falls back cleanly to the vLLM HTTP bridge.

Run on your GPU box (ThinkStream native):
  pip install -r ../ThinkStream/requirements.txt -r requirements.txt
  VISION_BACKEND=thinkstream THINKSTREAM_MODEL_ID=CASIA-IVA-Lab/ThinkStream-3B \
    uvicorn server:app --host 0.0.0.0 --port 8008

Run with vLLM bridge:
  VISION_BACKEND=vllm VLLM_URL=http://127.0.0.1:8000/v1/chat/completions \
    VLLM_MODEL=Qwen/Qwen2.5-VL-7B-Instruct uvicorn server:app --host 0.0.0.0 --port 8008
"""

from __future__ import annotations

import asyncio
import json
import os
import time
from collections import deque
from typing import Any, Deque, Dict, List, Optional

import httpx
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from thinkstream_engine import (
    ThinkStreamConfig,
    ThinkStreamLiveRunner,
    check_thinkstream_environment,
    parse_thinkstream_output,
)

VISION_BACKEND = os.getenv("VISION_BACKEND", "auto").strip().lower()
VLLM_URL = os.getenv("VLLM_URL", "http://127.0.0.1:8000/v1/chat/completions")
VLLM_MODEL = os.getenv("VLLM_MODEL", "Qwen/Qwen2.5-VL-7B-Instruct")
VLLM_API_KEY = os.getenv("VLLM_API_KEY", "EMPTY")
MAX_RING_FRAMES = int(os.getenv("MAX_RING_FRAMES", "32"))
INFER_INTERVAL_SEC = float(os.getenv("INFER_INTERVAL_SEC", "1.4"))
FRAMES_PER_INFERENCE = int(os.getenv("FRAMES_PER_INFERENCE", "4"))

app = FastAPI(title="Animate ThinkStream + StreamingVLM GPU Bridge")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

_thinkstream_runner: Optional[ThinkStreamLiveRunner] = None
_thinkstream_lock = asyncio.Lock()


def _should_use_thinkstream() -> bool:
    if VISION_BACKEND == "thinkstream":
        return True
    if VISION_BACKEND == "vllm":
        return False
    return bool(check_thinkstream_environment()["ready"])


async def get_thinkstream_runner() -> ThinkStreamLiveRunner:
    global _thinkstream_runner
    async with _thinkstream_lock:
        if _thinkstream_runner is None:
            runner = ThinkStreamLiveRunner(ThinkStreamConfig())
            await asyncio.to_thread(runner.load)
            _thinkstream_runner = runner
        return _thinkstream_runner


async def stream_vllm_temporal_inference(
    ws: WebSocket,
    frames: List[str],
    timeline: List[str],
    rcsm_traces: List[str],
    *,
    source_label: str = "live stream",
    thinkstream_mode: bool = True,
    pending_query: Optional[str] = None,
    chunk_idx: int = 1,
) -> Dict[str, Any]:
    content: List[Dict[str, Any]] = [
        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}}
        for b64 in frames
    ]
    recent_thoughts = "\n".join(f"- {t}" for t in rcsm_traces[-5:]) or "(stream just started)"
    recent_obs = "\n".join(f"- {t}" for t in timeline[-4:]) or "(no spoken responses yet)"

    if thinkstream_mode:
        query_block = f"\nUser query right now: {pending_query}" if pending_query else ""
        prompt = (
            f"Continuous streaming video chunk #{chunk_idx} ({len(frames)} ordered frames, source: {source_label}).\n"
            f"RCSM Compressed Thought Memory:\n{recent_thoughts}\n"
            f"Recent Spoken Responses:\n{recent_obs}{query_block}\n\n"
            "Follow ThinkStream Watch-Think-Speak format strictly:\n"
            "1. First output compact internal reasoning inside <think>...</think> (<18 words).\n"
            "2. Then either output <response> followed by ONE crisp sentence (<22 words) if answering the query or describing a meaningful visual event/change, OR output <silent> if nothing notable changed."
        )
        system_msg = (
            "You are Animate's ThinkStream Watch-Think-Speak visual perception cortex. "
            "Always emit <think>...</think> followed by either <response>... or <silent>."
        )
        max_tokens = 120
    else:
        prompt = (
            f"You are watching a continuous real-time video stream ({len(frames)} ordered frames from an 8 FPS buffer, source: {source_label}).\n"
            f"Recent timeline:\n{recent_obs}\n\n"
            "Describe what is actively happening, moving, or visible right now in ONE crisp live sentence (<22 words). No JSON, no markdown."
        )
        system_msg = (
            "You are a real-time StreamingVLM perception cortex for Animate. "
            "Stream crisp, live visual observations of motion and scene state."
        )
        max_tokens = 90

    content.append({"type": "text", "text": prompt})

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
                "max_tokens": max_tokens,
                "messages": [
                    {"role": "system", "content": system_msg},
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
                        if thinkstream_mode:
                            parsed = parse_thinkstream_output(full_text)
                            await ws.send_json(
                                {
                                    "type": "delta",
                                    "delta": delta,
                                    "phase": parsed["phase"],
                                    "thought": parsed["thought"],
                                    "response": parsed["response"],
                                    "isSilent": parsed["is_silent"],
                                    "sceneUnderstanding": (parsed["response"] or parsed["thought"] or full_text).strip(),
                                    "chunkIdx": chunk_idx,
                                }
                            )
                        else:
                            await ws.send_json(
                                {
                                    "type": "delta",
                                    "delta": delta,
                                    "phase": "speak",
                                    "sceneUnderstanding": full_text.strip(),
                                    "chunkIdx": chunk_idx,
                                }
                            )
                except Exception:
                    continue

    latency_ms = int((time.monotonic() - t0) * 1000)
    if thinkstream_mode:
        parsed = parse_thinkstream_output(full_text)
        final_scene = (parsed["response"] or parsed["thought"] or full_text).strip()[:220]
        result = {
            "type": "final",
            "phase": parsed["phase"],
            "thought": parsed["thought"],
            "response": parsed["response"],
            "isSilent": parsed["is_silent"],
            "sceneUnderstanding": final_scene,
            "chunkIdx": chunk_idx,
            "rcsmCount": len(rcsm_traces) + (1 if parsed["thought"] else 0),
            "latencyMs": latency_ms,
            "backend": f"ThinkStream-vLLM ({VLLM_MODEL})",
        }
    else:
        final_scene = full_text.strip()[:220]
        result = {
            "type": "final",
            "phase": "speak",
            "thought": "",
            "response": final_scene,
            "isSilent": False,
            "sceneUnderstanding": final_scene,
            "chunkIdx": chunk_idx,
            "latencyMs": latency_ms,
            "backend": f"GPU StreamingVLM ({VLLM_MODEL})",
        }

    await ws.send_json(result)
    return result


@app.get("/health")
async def health() -> Dict[str, Any]:
    ts_env = check_thinkstream_environment()
    use_ts = _should_use_thinkstream()
    return {
        "status": "ok",
        "backend": "thinkstream" if use_ts else "vllm",
        "vision_backend_setting": VISION_BACKEND,
        "thinkstream": {
            **ts_env,
            "stats": _thinkstream_runner.get_stats() if _thinkstream_runner else None,
        },
        "vllm_url": VLLM_URL,
        "model": os.getenv("THINKSTREAM_MODEL_ID", "CASIA-IVA-Lab/ThinkStream-3B") if use_ts else VLLM_MODEL,
        "max_fps": 8,
        "streaming": True,
    }


@app.post("/api/thinkstream/reset")
async def reset_thinkstream() -> Dict[str, Any]:
    if _thinkstream_runner is not None:
        _thinkstream_runner.reset_session()
    return {"ok": True, "message": "ThinkStream KV cache and RCSM memory reset."}


@app.post("/v1/chat/completions")
async def openai_compat_thinkstream(payload: Dict[str, Any]):
    """
    OpenAI-compatible SSE endpoint backed by native ThinkStream so Animate's
    HTTP /api/vlm-stream or direct OpenAI-compat preset can also talk to ThinkStream!
    """
    messages = payload.get("messages", [])
    frames_b64: List[str] = []
    query_parts: List[str] = []
    for msg in messages:
        if msg.get("role") != "user":
            continue
        content = msg.get("content")
        if isinstance(content, str):
            query_parts.append(content)
        elif isinstance(content, list):
            for item in content:
                if item.get("type") == "image_url":
                    url = item.get("image_url", {}).get("url", "")
                    if "base64," in url:
                        frames_b64.append(url.split("base64,", 1)[1])
                elif item.get("type") == "text" and item.get("text"):
                    query_parts.append(str(item["text"]))

    query = "\n".join(query_parts).strip() or None
    runner = await get_thinkstream_runner()
    res = await asyncio.to_thread(
        runner.process_chunk,
        frames_b64[-runner.config.frames_per_chunk :] if frames_b64 else [],
        query=query,
    )

    formatted = ""
    if res["thought"]:
        formatted += f"<think>{res['thought']}</think>\n"
    if res["response"]:
        formatted += f"<response>{res['response']}"
    elif res["isSilent"]:
        formatted += "<silent>"

    if payload.get("stream", False):
        async def sse_gen():
            chunk = {
                "id": f"thinkstream-{int(time.time() * 1000)}",
                "object": "chat.completion.chunk",
                "model": runner.config.model_id,
                "choices": [{"index": 0, "delta": {"content": formatted}, "finish_reason": "stop"}],
            }
            yield f"data: {json.dumps(chunk)}\n\n"
            yield "data: [DONE]\n\n"

        return StreamingResponse(sse_gen(), media_type="text/event-stream")

    return {
        "id": f"thinkstream-{int(time.time() * 1000)}",
        "object": "chat.completion",
        "model": runner.config.model_id,
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": formatted},
                "finish_reason": "stop",
            }
        ],
        "thinkstream": res,
    }


@app.websocket("/ws/stream")
async def ws_stream(ws: WebSocket) -> None:
    await ws.accept()
    ring: Deque[Dict[str, Any]] = deque(maxlen=MAX_RING_FRAMES)
    timeline: Deque[str] = deque(maxlen=12)
    rcsm_traces: Deque[str] = deque(maxlen=20)
    pending_queries: Deque[str] = deque(maxlen=8)

    last_infer = 0.0
    infer_busy = False
    source_label = "live stream"
    thinkstream_mode = True
    max_think_tokens = int(os.getenv("THINKSTREAM_MAX_THINK_TOKENS", "24"))
    chunk_counter = 0
    use_native_thinkstream = _should_use_thinkstream()

    await ws.send_json(
        {
            "type": "status",
            "backend": "ThinkStream Native GPU" if use_native_thinkstream else f"vLLM Bridge ({VLLM_MODEL})",
            "thinkstreamNative": use_native_thinkstream,
            "sceneUnderstanding": (
                "ThinkStream GPU ready — Watch-Think-Speak + RCSM armed"
                if use_native_thinkstream
                else f"GPU Vision ready ({VLLM_MODEL}) — Watch-Think-Speak armed"
            ),
        }
    )

    async def trigger_inference() -> None:
        nonlocal last_infer, infer_busy, chunk_counter
        if infer_busy or len(ring) < 2:
            return
        infer_busy = True
        now_t = time.monotonic()
        chunk_dt = max(0.5, min(4.0, now_t - last_infer if last_infer > 0 else INFER_INTERVAL_SEC))
        last_infer = now_t
        chunk_counter += 1
        query = pending_queries.popleft() if pending_queries else None

        try:
            items = list(ring)
            if use_native_thinkstream:
                runner = await get_thinkstream_runner()
                n_pick = max(2, runner.config.frames_per_chunk)
                step = max(1, len(items) // n_pick)
                selected = [items[i]["data"] for i in range(0, len(items), step)][-n_pick:]

                await ws.send_json(
                    {
                        "type": "delta",
                        "phase": "think",
                        "chunkIdx": chunk_counter,
                        "sceneUnderstanding": "Watching chunk & updating RCSM reasoning…",
                    }
                )
                result = await asyncio.to_thread(
                    runner.process_chunk,
                    selected,
                    query=query,
                    chunk_duration_sec=chunk_dt,
                    source_label=source_label,
                    max_think_tokens=max_think_tokens,
                )
                if result.get("thought"):
                    rcsm_traces.append(result["thought"])
                if result.get("response"):
                    timeline.append(result["response"])
                await ws.send_json({"type": "final", **result})
            else:
                step = max(1, len(items) // FRAMES_PER_INFERENCE)
                selected = [items[i]["data"] for i in range(0, len(items), step)][-FRAMES_PER_INFERENCE:]
                res = await stream_vllm_temporal_inference(
                    ws,
                    selected,
                    list(timeline),
                    list(rcsm_traces),
                    source_label=source_label,
                    thinkstream_mode=thinkstream_mode,
                    pending_query=query,
                    chunk_idx=chunk_counter,
                )
                if res.get("thought"):
                    rcsm_traces.append(res["thought"])
                if res.get("response"):
                    timeline.append(res["response"])
        except Exception as exc:
            await ws.send_json(
                {
                    "type": "error",
                    "sceneUnderstanding": f"GPU inference error: {str(exc)[:140]}",
                }
            )
        finally:
            infer_busy = False

    try:
        while True:
            msg = await ws.receive_json()
            mtype = msg.get("type")

            if mtype == "config":
                if msg.get("source"):
                    source_label = str(msg["source"])
                if "thinkStreamMode" in msg:
                    thinkstream_mode = bool(msg["thinkStreamMode"])
                if "maxThinkTokens" in msg:
                    try:
                        max_think_tokens = max(8, min(128, int(msg["maxThinkTokens"])))
                    except Exception:
                        pass
                continue

            if mtype == "reset":
                ring.clear()
                timeline.clear()
                rcsm_traces.clear()
                pending_queries.clear()
                chunk_counter = 0
                if use_native_thinkstream and _thinkstream_runner is not None:
                    _thinkstream_runner.reset_session()
                await ws.send_json(
                    {
                        "type": "status",
                        "phase": "watch",
                        "chunkIdx": 0,
                        "rcsmCount": 0,
                        "sceneUnderstanding": "ThinkStream RCSM memory & KV cache reset.",
                    }
                )
                continue

            if mtype == "query" and msg.get("text"):
                pending_queries.append(str(msg["text"])[:400])
                if len(ring) >= 2 and not infer_busy:
                    asyncio.create_task(trigger_inference())
                continue

            if mtype == "frame" and msg.get("data"):
                if msg.get("source"):
                    source_label = str(msg["source"])
                ring.append({"ts": msg.get("ts"), "delta": msg.get("delta", 0), "data": msg["data"]})
                now = time.monotonic()
                high_motion = float(msg.get("delta", 0)) >= 0.075
                has_query = len(pending_queries) > 0
                if (
                    has_query
                    or (high_motion and now - last_infer >= 0.9)
                    or (now - last_infer >= INFER_INTERVAL_SEC)
                ):
                    asyncio.create_task(trigger_inference())
    except WebSocketDisconnect:
        return
