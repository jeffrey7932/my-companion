import { readFileSync, writeFileSync } from 'node:fs';

const files = {};
const missing = [];
const read = (f) => (files[f] ??= readFileSync(f, 'utf8').replace(/\r/g, ''));
// Whitespace-tolerant find and replace.
function edit(file, find, replace) {
  const re = new RegExp(find.trim().split(/\s+/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'));
  if (!re.test(read(file))) return missing.push(`${file}: ${find.trim().split('\n')[0]}`);
  files[file] = files[file].replace(re, () => replace);
}

edit('package.json', '"next": "14.2.15"', '"next": "14.2.35"');
edit('lib/defaults.ts', 'memoryEnabled: true', 'memoryEnabled: false');
edit('prisma/schema.prisma', 'memoryEnabled    Boolean  @default(true)', 'memoryEnabled    Boolean  @default(false)');
edit('prisma/schema.prisma', 'content        String       @db.Text', 'content        String       @db.Text\n  extractedAt    DateTime?');

// No automatic model choice.
edit('lib/sybil.ts', `if (models.length === 0) {
    if (preferred) return preferred;
    throw new Error('Sybil returned no available models.');
  }
  return models[0];`, `throw new Error('Choose an available chat model in Settings.');`);
edit('components/SettingsForm.tsx', 'Auto — first available model', 'Choose a chat model');

// Delete button visible on touch screens.
edit('components/ChatApp.tsx', 'opacity-0 hover:bg-red-500/10 hover:text-red-300 group-hover:opacity-100', 'hover:bg-red-500/10 hover:text-red-300');
// Restore the typed text when a send fails.
edit('components/ChatApp.tsx', 'previous.filter((message) => message.id !== assistantId)', 'previous.filter((message) => message.id !== assistantId && message.id !== userMessage.id)');
edit('components/ChatApp.tsx', "setError(err instanceof Error ? err.message : 'Something went wrong.');", "setError(err instanceof Error ? err.message : 'Something went wrong.');\n      setInput(text);");

// Chat route: moderate before saving, roll back failed sends.
const chat = 'app/api/chat/route.ts';
edit(chat, "import { checkUserMessage } from '@/lib/safety';", "import { isAllowed } from '@/lib/safety';");
edit(chat, `const safety = checkUserMessage(parsed.data.message);
  if (!safety.allowed) {
    return jsonError(safety.reason || 'That request is not supported.', 400);
  }`, '');
edit(chat, 'let conversation: { id: string };', `const prior = parsed.data.conversationId
    ? await prisma.message.findMany({
        where: { conversationId: parsed.data.conversationId, conversation: { userId: user.id } },
        orderBy: { createdAt: 'desc' },
        take: 6,
      })
    : [];
  const saved = settings.memoryEnabled
    ? await prisma.memory.findMany({ where: { userId: user.id }, orderBy: { updatedAt: 'desc' }, take: 50 })
    : [];

  let model: string;
  try {
    model = await resolveModel(settings.model);
    const allowed = await isAllowed(model, buildSystemPrompt(settings, saved), [
      ...prior.reverse().map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
      { role: 'user', content: parsed.data.message },
    ]);
    if (!allowed) return jsonError('This app only supports consensual roleplay between adults.', 400);
  } catch (error) {
    console.error('Model or safety check error:', error);
    return jsonError('Could not send. Check your model in Settings and try again.', 502);
  }

  let conversation: { id: string };`);
edit(chat, `await prisma.message.create({
    data: {
      conversationId: conversation.id,
      role: 'user',
      content: parsed.data.message,
    },
  });`, `const sent = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      role: 'user',
      content: parsed.data.message,
      extractedAt: settings.memoryEnabled ? null : new Date(),
    },
  });
  const rollback = async () => {
    if (parsed.data.conversationId) await prisma.message.deleteMany({ where: { id: sent.id } });
    else await prisma.conversation.deleteMany({ where: { id: conversation.id, userId: user.id } });
  };`);
edit(chat, `let model: string;
  try {
    model = await resolveModel(settings.model);
  } catch (error) {
    console.error('Model resolution error:', error);
    return jsonError('The AI service is not configured or unavailable.', 502);
  }`, '');
edit(chat, "console.error('Sybil request error:', error);", "console.error('Sybil request error:', error);\n    await rollback();");
edit(chat, "const detail = await upstream.text().catch(() => '');", "await rollback();\n    const detail = await upstream.text().catch(() => '');");
edit(chat, 'if (assistant.trim()) {', 'if (!assistant.trim()) await rollback();\n          else {');

// Extract each user message once, so deleted memories stay deleted.
const ex = 'app/api/memories/extract/route.ts';
edit(ex, `messages: {
        orderBy: { createdAt: 'desc' },`, `messages: {
        where: { role: 'user', extractedAt: null },
        orderBy: { createdAt: 'desc' },`);
edit(ex, 'try { const model', `if (conversation.messages.length === 0) return NextResponse.json({ created: 0 });

  try {
    const model`);
edit(ex, 'return NextResponse.json({ created: toCreate.length });', `await prisma.message.updateMany({
      where: { id: { in: conversation.messages.map((m) => m.id) } },
      data: { extractedAt: new Date() },
    });

    return NextResponse.json({ created: toCreate.length });`);

if (missing.length) {
  console.error('Nothing changed. Could not find:\n' + missing.join('\n'));
  process.exit(1);
}
for (const [f, s] of Object.entries(files)) writeFileSync(f, s);
console.log('Fixes applied.');
