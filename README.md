# My Companion
Private single-user adult AI companion. Next.js 14 + Prisma/Postgres + Sybil OpenAI-compatible API (server-only key).
## Setup
1. Create Neon Postgres, copy pooled DATABASE_URL + direct DIRECT_URL.
2. Copy .env.example to .env, set SYBIL_API_KEY (your Sybil key, never frontend), SETUP_TOKEN (openssl rand -base64 32).
3. npm install && npx prisma migrate dev --name init && npm run dev
4. Open /setup once with SETUP_TOKEN, create account, confirm 18+.
## Deploy (only on approval)
Vercel + Neon: set same env vars in Vercel, build command `prisma generate && prisma migrate deploy && next build`. Do not deploy publicly without approval.
Voice is Stage 7, not included yet.
