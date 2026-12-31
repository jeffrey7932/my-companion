import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { ensureSettings } from '@/lib/settings';
import { jsonError, requireSameOrigin } from '@/lib/http';
import { rateLimit } from '@/lib/rate-limit';
import { prisma } from '@/lib/prisma';
import { buildSystemPrompt } from '@/lib/prompt';
import { isAllowed } from '@/lib/safety';
import { generateImage, resolveImageModel, resolveModel } from '@/lib/sybil';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const schema = z.object({
  conversationId: z.string().nullable().optional(),
  prompt: z.string().trim().min(1).max(2000),
  size: z.enum(['1024x1024', '1024x1536', '1536x1024']).optional(),
});

export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;
  const user = await getCurrentUser();
  if (!user) return jsonError('Unauthorized.', 401);
  if (!user.ageConfirmedAt) return jsonError('Confirm 18+ first.', 403);
  if (!rateLimit('image:' + user.id, 10, 60000).ok) return jsonError('Too fast.', 429);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('Describe the image first (2000 characters max).', 400);
  const settings = await ensureSettings(user.id);
  let conversation = parsed.data.conversationId
    ? await prisma.conversation.findFirst({ where: { id: parsed.data.conversationId, userId: user.id } })
    : null;
  if (parsed.data.conversationId && !conversation) return jsonError('Not found.', 404);

  let imageModel: string;
  try {
    imageModel = await resolveImageModel((settings as any).imageModel);
    const chatModel = await resolveModel(settings.model);
    const allowed = await isAllowed(chatModel, buildSystemPrompt(settings, []), [
      { role: 'user', content: 'Generate an image: ' + parsed.data.prompt },
    ]);
    if (!allowed) return jsonError('This app only supports consensual roleplay between adults.', 400);
  } catch (error: any) {
    console.error('Image model or safety check error:', error);
    return jsonError(error?.message || 'Could not generate. Check your models in Settings.', 502);
  }

  let result;
  try {
    result = await generateImage({ model: imageModel, prompt: parsed.data.prompt, size: parsed.data.size });
  } catch (error: any) {
    console.error('Sybil image error:', error);
    return jsonError(error?.message || 'Image service error.', 502);
  }

  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: { userId: user.id, title: ('Image: ' + parsed.data.prompt).slice(0, 48) },
    });
  }
  const image = await prisma.generatedImage.create({
    data: {
      userId: user.id,
      conversationId: conversation.id,
      prompt: parsed.data.prompt,
      model: result.model,
      mime: result.mime,
      data: result.bytes,
    },
    select: { id: true },
  });
  const imageUrl = '/api/images/' + image.id;
  await prisma.message.create({
    data: { conversationId: conversation.id, role: 'user', content: 'Generate an image: ' + parsed.data.prompt, extractedAt: new Date() },
  });
  const assistant = await prisma.message.create({
    data: { conversationId: conversation.id, role: 'assistant', content: '![Generated image](' + imageUrl + ')' },
  });
  await prisma.conversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } });
  return NextResponse.json({ imageUrl, conversationId: conversation.id, messageId: assistant.id, model: result.model });
}
