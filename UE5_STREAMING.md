# Unreal Engine 5 Pixel Streaming Bridge for Animate

Animate includes a built-in WebRTC **UE5 Pixel Streaming client** (`src/streaming/ue5Bridge.ts`) so you can stream a true PS5-class Unreal Engine 5 scene (Lumen global illumination, MetaHuman / stylized anime rigs, Niagara VFX) directly from a cloud GPU server while keeping **Yuki, Zohar, Gemini Live Video/Voice, and MCP connectors** running seamlessly in Animate.

## Quick Setup
1. Launch your packaged Unreal Engine 5 project on a GPU machine (e.g. RTX 4090 / L40S on RunPod, AWS G5, or your own PC) with Pixel Streaming enabled:
   ```bash
   YourUE5App.exe -PixelStreamingURL=ws://127.0.0.1:8888 -RenderOffScreen -ResX=1920 -ResY=1080
   ```
2. Run the official UE5 **SignallingWebServer** behind HTTPS/WSS (required when accessing Animate from an HTTPS URL like the preview link).
3. In Animate, open **Settings → UE5 Cloud GPU Stream**, paste your `wss://your-gpu-host:8888` signalling URL, and tap **Connect UE5 Stream**.
4. In Unreal Blueprints, listen to **PixelStreamingInput → OnInputEvent** to receive Animate JSON events:
   - `{"type":"yuki_speech","text":"...","speaking":true}`
   - `{"type":"world_action","goTo":"computer","emote":"wave","weather":"neon_rain"}`
   - `{"type":"mcp_visitor","name":"...","text":"..."}`
