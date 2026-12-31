import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { ensureSettings } from '@/lib/settings';
import { jsonError, requireSameOrigin } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';
import { prisma } from '@/lib/prisma';
import { buildSystemPrompt } from '@/lib/prompt';
import { isAllowed } from '@/lib/safety';
import { createChatStream, readSseText, resolveModel } from '@/lib/sybil';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;
  const user = await getCurrentUser();
  if (!user) return jsonError('Unauthorized.', 401);
  if (!user.ageConfirmedAt) return jsonError('Confirm 18+ first.', 403);
  if (!rateLimit('chat:' + user.id, 30, 60000).ok) return jsonError('Too fast.', 429);
  const parsed = z.object({ conversationId: z.string().nullable().optional(), message: z.string().trim().min(1).max(8000) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('Message empty/too long.', 400);
  const settings = await ensureSettings(user.id);
  let conversation = parsed.data.conversationId
    ? await prisma.conversation.findFirst({ where: { id: parsed.data.conversationId, userId: user.id } })
    : null;
  if (parsed.data.conversationId && !conversation) return jsonError('Not found.', 404);
  const prior = conversation
    ? (await prisma.message.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: 'desc' }, take: 6 })).reverse()
    : [];
  const saved = settings.memoryEnabled
    ? await prisma.memory.findMany({ where: { userId: user.id }, orderBy: { updatedAt: 'desc' }, take: 50 })
    : [];
  let model: string;
  try {
    model = await resolveModel(settings.model);
    const allowed = await isAllowed(model, buildSystemPrompt(settings, saved), [
      ...prior.map((m: any) => ({ role: m.role, content: m.content })),
      { role: 'user', content: parsed.data.message },
    ]);
    if (!allowed) return jsonError('This app only supports consensual roleplay between adults.', 400);
  } catch (error) {
    console.error('Model or safety check error:', error);
    return jsonError('Could not send. Check your model in Settings and try again.', 502);
  }
  if (!conversation) {
    conversation = await prisma.conversation.create({ data: { userId: user.id, title: parsed.data.message.slice(0, 48) } });
  }
  const conversationId = conversation.id;
  const sent = await prisma.message.create({
    data: { conversationId, role: 'user', content: parsed.data.message, extractedAt: settings.memoryEnabled ? null : new Date() },
  });
  const rollback = async () => {
    if (parsed.data.conversationId) await prisma.message.deleteMany({ where: { id: sent.id } });
    else await prisma.conversation.deleteMany({ where: { id: conversationId, userId: user.id } });
  };
  const history = (await prisma.message.findMany({ where: { conversationId }, orderBy: { createdAt: 'desc' }, take: 40 })).reverse();
  let upstream: Response;
  try {
    upstream = await createChatStream({
      model, temperature: settings.temperature,
      messages: [{ role: 'system', content: buildSystemPrompt(settings, saved) }, ...history.map((m: any) => ({ role: m.role, content: m.content }))],
    });
  } catch (error) {
    console.error('Sybil request error:', error);
    await rollback();
    return jsonError('AI service error.', 502);
  }
  if (!upstream.ok || !upstream.body) { await rollback(); return jsonError('AI service error.', 502); }
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let full = '';
      try { full = await readSseText(upstream, (delta) => controller.enqueue(encoder.encode(delta))); }
      finally {
        if (!full.trim()) await rollback();
        else {
          await prisma.message.create({ data: { conversationId, role: 'assistant', content: full } });
          await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
        }
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Conversation-Id': conversationId } });
}
