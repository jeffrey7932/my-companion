import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { jsonError, requireSameOrigin } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const schema = z.object({ text: z.string().trim().min(1).max(4000) });

// Server voice, in order:
// 1. ElevenLabs, only if ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID are set (server-only).
// 2. Sybil /audio/speech, only if SYBIL_VOICE_MODEL is set. As of 2026-12-31 Sybil
//    returns 404 "Unknown endpoint." for this route and lists no voice model, so this
//    stays off until Sybil actually opens it — then set the model name, no code change.
// 3. Otherwise 501 with fallback:"browser" and the client uses speechSynthesis (free).
export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;
  const user = await getCurrentUser();
  if (!user) return jsonError('Unauthorized.', 401);
  if (!user.ageConfirmedAt) return jsonError('Confirm 18+ first.', 403);
  if (!rateLimit('voice:' + user.id, 30, 60000).ok) return jsonError('Too fast.', 429);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('Nothing to speak (4000 characters max).', 400);
  const text = parsed.data.text;

  const elevenKey = process.env.ELEVENLABS_API_KEY;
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
