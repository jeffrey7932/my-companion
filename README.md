# My Companion
Private single-user adult AI companion. Next.js 14 + Prisma/Postgres + Sybil OpenAI-compatible API (server-only key).
## Setup
1. Create Neon Postgres, copy pooled DATABASE_URL + direct DIRECT_URL.
2. Copy .env.example to .env, set SYBIL_API_KEY (your Sybil key, never frontend), SETUP_TOKEN (openssl rand -base64 32).
3. npm install && npx prisma migrate dev --name init && npm run dev
4. Open /setup once with SETUP_TOKEN, create account, confirm 18+.
## Deploy (only on approval)
Vercel + Neon: set same env vars in Vercel, build command `prisma generate && prisma migrate deploy && next build`. Do not deploy publicly without approval.
## Voice
- 🔊 Speak under each reply + Auto-voice toggle in the chat header; 🎤 Talk dictates into the message box (Chrome/Android Web Speech API, then tap Send).
- Default voice is Kokoro-82M (Apache-2.0) running on the phone/browser itself: `public/kokoro-worker.js` loads kokoro-js 1.2.1 from jsDelivr and the q8 model (~93 MB, voice `af_heart`, American female) from Hugging Face on first Speak, then the browser cache keeps it. No key, no server, text never leaves the device. Sentences stream as they are generated. Override the voice with localStorage `kokoroVoice` (e.g. `af_bella`). A Kokoro-FastAPI server was rejected 2026-12-31: it needs ~1-2 GB RAM, Render free is 512 MB / 0.1 CPU.
- Server voice is optional and takes priority if set, in order: FISH_API_KEY (Fish Audio s3-pro-free, Sarah voice default, FISH_VOICE_ID override), then ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID — all server-only env via /api/voice. GET /api/voice (signed in) reports which are configured, booleans only. If none is set in the host environment, Speak falls back to Kokoro and the provider note says why. Sybil /audio/speech returned 404 "Unknown endpoint." on 2026-12-31 and Sybil lists no voice model; if Sybil opens it, set SYBIL_VOICE_MODEL and it is used with no code change. If Kokoro fails (e.g. CDN/Hugging Face blocked), Speak falls back to the phone/browser voice, free.
