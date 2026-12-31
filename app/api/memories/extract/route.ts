import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { ensureSettings } from '@/lib/settings';
import { jsonError, requireSameOrigin } from '@/lib/http';
import { prisma } from '@/lib/prisma';
import { createChatCompletion, parseMemoryJson, resolveModel } from '@/lib/sybil';
export const runtime = 'nodejs';
// Extract each user message once (extractedAt), so deleted memories stay deleted.
export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;
  const user = await getCurrentUser();
  if (!user) return jsonError('Unauthorized.', 401);
  const settings = await ensureSettings(user.id);
  if (!settings.memoryEnabled) return NextResponse.json({ created: 0 });
  const { conversationId } = await req.json().catch(() => ({}));
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId: user.id },
    include: { messages: { where: { role: 'user', extractedAt: null }, orderBy: { createdAt: 'desc' }, take: 16 } },
  });
  if (!conversation) return jsonError('Not found.', 404);
  if (conversation.messages.length === 0) return NextResponse.json({ created: 0 });
  try {
    const model = await resolveModel(settings.model);
    const raw = await createChatCompletion({
      model, temperature: 0.2,
      messages: [
        { role: 'system', content: 'Return JSON only {"memories":[{"content":"...","category":"general"}]}. Only explicit user facts, no secrets.' },
        { role: 'user', content: [...conversation.messages].reverse().map((m: any) => m.role + ': ' + m.content).join('\n').slice(-12000) },
      ],
    });
    const items = parseMemoryJson(raw).slice(0, 5);
    for (const item of items) {
      await prisma.memory.create({ data: { userId: user.id, content: String(item.content).slice(0, 240), category: item.category || 'general', sourceConversationId: conversation.id } });
    }
    await prisma.message.updateMany({ where: { id: { in: conversation.messages.map((m: any) => m.id) } }, data: { extractedAt: new Date() } });
    return NextResponse.json({ created: items.length });
  } catch { return NextResponse.json({ created: 0 }); }
}
