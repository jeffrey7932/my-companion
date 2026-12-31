import { getCurrentUser } from '@/lib/auth';
import { jsonError } from '@/lib/http';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const user = await getCurrentUser();
  if (!user) return jsonError('Unauthorized.', 401);
  const image = await prisma.generatedImage.findFirst({
    where: { id: params.id, userId: user.id },
    select: { data: true, mime: true },
  });
  if (!image) return jsonError('Not found.', 404);
  return new Response(Buffer.from(image.data), {
    headers: {
      'Content-Type': image.mime || 'image/png',
      'Cache-Control': 'private, max-age=86400',
      'Content-Disposition': 'inline',
    },
  });
}
