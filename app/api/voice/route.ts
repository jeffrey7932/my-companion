import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { jsonError, requireSameOrigin } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;

const schema = z.object({ text: z.string().trim().min(1).max(4000) });

// Server voice, in order:
// 1. Fish Audio, only if FISH_API_KEY is set (server-only). The model is
//    hardcoded to s3-pro-free, the $0 testing model, so this can never bill
//    the account. Never send s2.1-pro-free: it was switched off 2026-11-30
//    and now bills as the paid model. Voice defaults to Sarah (Fish Official,
//    English female); override with FISH_VOICE_ID.
// 2. ElevenLabs, only if ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID are set (server-only).
// 3. Sybil /audio/speech, only if SYBIL_VOICE_MODEL is set. As of 2026-12-31 Sybil
//    returns 404 "Unknown endpoint." for this route and lists no voice model, so this
//    stays off until Sybil actually opens it — then set the model name, no code change.
// 4. Otherwise 501 and the client uses on-device Kokoro-82M, then speechSynthesis.
// Any provider failure returns 502 with fallback:'browser', and the client
// falls through to Kokoro, then speechSynthesis.
// Authenticated status check: reports only whether each server voice is
// configured (booleans, never key values), so a missing FISH_API_KEY in the
// host environment is visible instead of silently falling back to Kokoro.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError('Unauthorized.', 401);
  return Response.json({
    fishConfigured: Boolean(process.env.FISH_API_KEY?.trim()),
    fishVoiceId: process.env.FISH_VOICE_ID || '933563129e564b19a115bedd57b7406a',
    elevenConfigured: Boolean(process.env.ELEVENLABS_API_KEY?.trim() && process.env.ELEVENLABS_VOICE_ID),
    sybilVoiceConfigured: Boolean(process.env.SYBIL_VOICE_MODEL && process.env.SYBIL_API_KEY),
    fallback: 'kokoro-then-browser',
  });
}

export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;
  const user = await getCurrentUser();
  if (!user) return jsonError('Unauthorized.', 401);
  if (!user.ageConfirmedAt) return jsonError('Confirm 18+ first.', 403);
  // Client sends long replies as parallel ~450-char chunks, so allow bursts.
  if (!rateLimit('voice:' + user.id, 120, 60000).ok) return jsonError('Too fast.', 429);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('Nothing to speak (4000 characters max).', 400);
  const text = parsed.data.text;

  const fishKey = process.env.FISH_API_KEY?.trim();
  if (fishKey) {
    try {
      const r = await fetch('https://api.fish.audio/v1/tts', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + fishKey,
          'Content-Type': 'application/json',
          // Hardcoded free model. An unknown model name is served and billed
          // as paid s3-pro, so this spelling must stay exact.
          model: 's3-pro-free',
        },
        body: JSON.stringify({
          text,
          format: 'mp3',
          language: 'en',
          reference_id: process.env.FISH_VOICE_ID || '933563129e564b19a115bedd57b7406a',
        }),
        // s3-pro-free is slow: measured 2027-01-01, ~30s for one short
        // line and ~42s for 600 chars. The old 55s timeout aborted full
        // replies and surfaced as "unreachable". Client chunks long text
        // to ~450 chars and fetches chunks in parallel; 120s per chunk
        // leaves headroom for free-tier queueing.
        signal: AbortSignal.timeout(120000),
      });
      if (!r.ok) {
        const detail = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160);
        console.error('Fish Audio TTS error:', r.status, detail);
        return Response.json(
          { error: 'Fish Audio voice failed (' + r.status + (detail ? ': ' + detail : '') + ').', fallback: 'browser' },
          { status: 502 },
        );
      }
      const audio = await r.arrayBuffer();
      if (audio.byteLength < 1000) {
        return Response.json({ error: 'Fish Audio returned no audio.', fallback: 'browser' }, { status: 502 });
      }
      return new Response(audio, {
        headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Voice-Provider': 'fish-audio' },
      });
    } catch (error: any) {
      console.error('Fish Audio TTS error:', error?.name, error?.message);
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      return Response.json(
        { error: timedOut ? 'Fish Audio timed out (free model slow).' : 'Fish Audio voice unreachable.', fallback: 'browser' },
        { status: 502 },
      );
    }
  }

  const elevenKey = process.env.ELEVENLABS_API_KEY?.trim();
  const elevenVoice = process.env.ELEVENLABS_VOICE_ID;
  if (elevenKey && elevenVoice) {
    try {
      const r = await fetch(
        'https://api.elevenlabs.io/v1/text-to-speech/' + encodeURIComponent(elevenVoice),
        {
          method: 'POST',
          headers: { 'xi-api-key': elevenKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
          body: JSON.stringify({
            text,
            model_id: process.env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2',
            voice_settings: { stability: 0.3, similarity_boost: 0.75 },
          }),
        },
      );
      if (!r.ok) {
        console.error('ElevenLabs TTS error:', r.status);
        return Response.json(
          { error: 'ElevenLabs voice failed (' + r.status + ').', fallback: 'browser' },
          { status: 502 },
        );
      }
      const audio = await r.arrayBuffer();
      if (!audio.byteLength) {
        return Response.json({ error: 'ElevenLabs returned no audio.', fallback: 'browser' }, { status: 502 });
      }
      return new Response(audio, {
        headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Voice-Provider': 'elevenlabs' },
      });
    } catch (error) {
      console.error('ElevenLabs TTS error:', error);
      return Response.json({ error: 'ElevenLabs voice unreachable.', fallback: 'browser' }, { status: 502 });
    }
  }

  const sybilVoiceModel = process.env.SYBIL_VOICE_MODEL;
  const sybilKey = process.env.SYBIL_API_KEY;
  if (sybilVoiceModel && sybilKey) {
    const base = (process.env.SYBIL_API_BASE_URL || 'https://api.hub.sybil.com/v1').replace(/\/+$/, '');
    try {
      const r = await fetch(base + '/audio/speech', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + sybilKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: sybilVoiceModel, input: text, voice: process.env.SYBIL_VOICE_NAME || 'alloy' }),
      });
      if (!r.ok) {
        const j: any = await r.json().catch(() => null);
        const msg = j?.error?.message || 'Sybil voice failed (' + r.status + ').';
        console.error('Sybil TTS error:', r.status, msg);
        return Response.json({ error: String(msg).slice(0, 300), fallback: 'browser' }, { status: 502 });
      }
      const audio = await r.arrayBuffer();
      if (!audio.byteLength) {
        return Response.json({ error: 'Sybil returned no audio.', fallback: 'browser' }, { status: 502 });
      }
      return new Response(audio, {
        headers: {
          'Content-Type': r.headers.get('content-type')?.split(';')[0] || 'audio/mpeg',
          'Cache-Control': 'no-store',
          'X-Voice-Provider': 'sybil',
        },
      });
    } catch (error) {
      console.error('Sybil TTS error:', error);
      return Response.json({ error: 'Sybil voice unreachable.', fallback: 'browser' }, { status: 502 });
    }
  }

  return Response.json(
    { error: 'No server voice configured.', fallback: 'browser' },
    { status: 501 },
  );
}
