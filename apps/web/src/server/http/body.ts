import type { NextRequest } from 'next/server';

export async function readBody(request: Request, limit: number): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = []; let total = 0;
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { void reader.cancel(); reject(new Error('BODY_DEADLINE_EXCEEDED')); }, 30_000);
  });
  try {
    while (true) {
      const { done, value } = await Promise.race([reader.read(), deadline]);
      if (done) break;
      total += value.byteLength;
      if (total > limit) { await reader.cancel(); throw new Error('PAYLOAD_TOO_LARGE'); }
      chunks.push(value);
    }
  } finally { clearTimeout(timer!); reader.releaseLock(); }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
export async function readJson(request: Request): Promise<unknown> {
  const bytes = await readBody(request, 1_048_576);
  return JSON.parse(new TextDecoder().decode(bytes));
}
export async function readFormData(request: NextRequest): Promise<FormData> {
  const bytes = await readBody(request, 100 * 1_048_576);
  return new Response(bytes as BodyInit, { headers: { 'Content-Type': request.headers.get('content-type') ?? '' } }).formData();
}
