import { config } from '../config.ts';
import { HttpError } from '../lib/errors.ts';

/** A thin client for the Claude Messages API (no SDK needed), with a daily cap per user so cost stays predictable. */
export const aiProvider = () => (config.GEMINI_API_KEY ? 'gemini' : config.ANTHROPIC_API_KEY ? 'anthropic' : null);
export const aiEnabled = () => aiProvider() !== null;

export type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown>; sig?: string } | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };
export type Msg = { role: 'user' | 'assistant'; content: string | Block[] };
export type ToolDef = { name: string; description: string; input_schema: Record<string, unknown> };

const used = new Map<string, number>();
export function takeAiQuota(userId: number) {
  const key = `${new Date().toISOString().slice(0, 10)}:${userId}`;
  const n = (used.get(key) ?? 0) + 1;
  if (n > config.AI_DAILY_LIMIT) throw new HttpError(429, `بلغتَ الحد اليومي لاستخدام المساعد (${config.AI_DAILY_LIMIT} طلبًا). يتجدد غدًا.`);
  used.set(key, n);
  if (used.size > 2000) for (const k of used.keys()) if (!k.startsWith(key.slice(0, 10))) used.delete(k);
}
export const aiRemaining = (userId: number) => Math.max(0, config.AI_DAILY_LIMIT - (used.get(`${new Date().toISOString().slice(0, 10)}:${userId}`) ?? 0));

type Reply = { content: Block[]; stop_reason: string };

/** Asks the configured model (Gemini when its key is set, otherwise Claude) and returns the answer in one common shape. */
export async function claude(o: { system: string; messages: Msg[]; tools?: ToolDef[]; maxTokens?: number }): Promise<Reply> {
  return aiProvider() === 'gemini' ? gemini(o) : anthropic(o);
}

async function gemini(o: { system: string; messages: Msg[]; tools?: ToolDef[]; maxTokens?: number }): Promise<Reply> {
  const names = new Map<string, string>();
  const contents = o.messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: typeof m.content === 'string' ? [{ text: m.content }] : m.content.map((b) => {
      if (b.type === 'text') return { text: b.text };
      if (b.type === 'tool_use') { names.set(b.id, b.name); return { functionCall: { name: b.name, args: b.input }, ...(b.sig ? { thoughtSignature: b.sig } : {}) }; }
      return { functionResponse: { name: names.get(b.tool_use_id) ?? 'tool', response: b.is_error ? { error: b.content } : { result: JSON.parse(b.content) } } };
    }),
  }));
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: o.system }] }, contents,
    generationConfig: { maxOutputTokens: Math.max(o.maxTokens ?? 1024, 4096), thinkingConfig: { thinkingLevel: 'minimal' } },
    ...(o.tools?.length ? { tools: [{ functionDeclarations: o.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.input_schema })) }] } : {}),
  });
  const models = [config.GEMINI_MODEL, ...config.GEMINI_FALLBACK_MODELS.split(',').map((s) => s.trim()).filter(Boolean)];
  let last = 0;
  for (const model of models) {
    let r: Response | undefined;
    for (let attempt = 0; attempt < 2 && !r; attempt++) {
    try { r = await fetch(`${config.GEMINI_BASE}/v1beta/models/${model}:generateContent`, { method: 'POST', signal: AbortSignal.timeout(60_000), headers: { 'content-type': 'application/json', 'x-goog-api-key': config.GEMINI_API_KEY! }, body }); }
    catch (e) { console.error('AI fetch failed', model, String(e)); if (attempt) throw new HttpError(502, 'تعذّر الاتصال بخدمة الذكاء الاصطناعي. تحقق من الإنترنت وحاول لاحقًا.'); }
    }
    if (!r) throw new HttpError(502, 'تعذّر الاتصال بخدمة الذكاء الاصطناعي.');
    if (r.status === 429 || r.status === 503 || r.status === 404) console.error('AI model skipped', model, r.status);
    if (r.status === 429 || r.status === 503 || r.status === 404) { last = r.status; continue; } // this model's quota ran out: try the next one
    if (!r.ok) { console.error('AI error', r.status, (await r.text().catch(() => '')).slice(0, 300)); throw new HttpError(502, r.status === 400 || r.status === 403 ? 'مفتاح الذكاء الاصطناعي غير صحيح أو غير مسموح.' : 'تعذّر الحصول على إجابة من خدمة الذكاء الاصطناعي.'); }
    const j = (await r.json()) as { candidates?: { content?: { parts?: Record<string, any>[] } }[] };
    const parts = j.candidates?.[0]?.content?.parts ?? [];
    if (process.env.AI_DEBUG) console.log('GEMINI parts', JSON.stringify(parts.map((p) => ({ k: Object.keys(p), t: String(p.text ?? '').slice(0, 80), th: p.thought }))));
    const content: Block[] = [];
    parts.forEach((p, i) => {
      if (p.functionCall) content.push({ type: 'tool_use', id: `${p.functionCall.name}-${i}`, name: p.functionCall.name, input: p.functionCall.args ?? {}, sig: p.thoughtSignature });
      else if (typeof p.text === 'string' && !p.thought) content.push({ type: 'text', text: p.text });
    });
    return { content, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' };
  }
  throw new HttpError(last === 429 ? 429 : 502, last === 429 ? 'نفدت حصة الذكاء الاصطناعي المجانية لهذا اليوم، جرّب لاحقًا.' : 'خدمة الذكاء الاصطناعي غير متاحة حاليًا.');
}

async function anthropic(o: { system: string; messages: Msg[]; tools?: ToolDef[]; maxTokens?: number }): Promise<Reply> {
  if (!config.ANTHROPIC_API_KEY) throw new HttpError(503, 'المساعد الذكي غير مفعّل: أضف GEMINI_API_KEY أو ANTHROPIC_API_KEY في إعدادات الخادم.');
  let r: Response;
  try {
    r = await fetch(`${config.ANTHROPIC_BASE}/v1/messages`, {
      method: 'POST', signal: AbortSignal.timeout(60_000),
      headers: { 'content-type': 'application/json', 'x-api-key': config.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: config.AI_MODEL, max_tokens: o.maxTokens ?? 1024, system: o.system, messages: o.messages, ...(o.tools?.length ? { tools: o.tools } : {}) }),
    });
  } catch { throw new HttpError(502, 'تعذّر الاتصال بخدمة الذكاء الاصطناعي. تحقق من الإنترنت وحاول لاحقًا.'); }
  if (!r.ok) {
    console.error('AI error', r.status, (await r.text().catch(() => '')).slice(0, 300));
    throw new HttpError(502, r.status === 401 ? 'مفتاح الذكاء الاصطناعي غير صحيح.' : r.status === 429 ? 'خدمة الذكاء الاصطناعي مشغولة حاليًا، حاول بعد قليل.' : 'تعذّر الحصول على إجابة من خدمة الذكاء الاصطناعي.');
  }
  return (await r.json()) as Reply;
}
export const textOf = (c: Block[]) => c.filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('\n').trim();
