import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a,b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 ||
      a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 168 || b === 0) ||
      a === 100 && b >= 64 && b <= 127 || a === 198 && (b === 18 || b === 19));
  }
  return isIP(address) === 6 && /^[23]/i.test(address) && !/^2001:db8:/i.test(address);
}

// Resolve and pin the socket to a validated address; fetch alone would resolve
// again after validation and leave a DNS-rebinding window. Redirects are checked
// independently under one deadline. Response buffering is bounded.
export async function publicFetch(raw: string, init: { method?: string; headers?: Record<string,string>; body?: string } = {}): Promise<Response> {
  const deadline = Date.now() + 10_000;
  let url = new URL(raw);
  for (let hop = 0; hop <= 4; hop++) {
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Public HTTP URL required');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = await Promise.race([
      lookup(host, { all: true }),
      new Promise<never>((_, reject) => { const timer = setTimeout(() => reject(new Error('DNS deadline exceeded')), Math.max(1, deadline - Date.now())); timer.unref(); }),
    ]);
    if (!addresses.length || addresses.some(a => !isPublicAddress(a.address))) throw new Error('Private network destination refused');
    const address = addresses[0];
    const response = await new Promise<Response>((resolve, reject) => {
      const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
        method: init.method ?? 'POST', headers: init.headers, family: address.family,
        lookup: (_host, _options, callback) => callback(null, address.address, address.family),
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      }, incoming => {
        const chunks: Buffer[] = []; let size = 0;
        incoming.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 1_048_576) incoming.destroy(new Error('Response too large')); else chunks.push(chunk); });
        incoming.on('error', reject);
        incoming.on('end', () => {
          const headers = new Headers();
          for (const [name,value] of Object.entries(incoming.headers)) if (value) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
          const status = incoming.statusCode ?? 502;
          resolve(new Response([204,205,304].includes(status) ? null : Buffer.concat(chunks), { status, headers }));
        });
      });
      request.on('error', reject);
      request.end(init.body);
    });
    if (![301,302,303,307,308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) throw new Error('Redirect without destination');
    const next = new URL(location, url);
    // Never forward webhook credentials or bodies to another origin.
    if (next.origin !== url.origin) throw new Error('Cross-origin redirect refused');
    url = next;
  }
  throw new Error('Too many redirects');
}
