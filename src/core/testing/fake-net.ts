import { NetError } from '../adapters';
import type { NetAdapter, NetRequest, NetResponse } from '../adapters';

export interface FakeRoute {
  /** String = exact URL, RegExp = tested against the URL. */
  match: string | RegExp;
  /** Method filter; default any. */
  method?: string;
  respond: (req: NetRequest) => FakeReply | Promise<FakeReply>;
}

export interface FakeReply {
  status?: number;
  headers?: Record<string, string>;
  body?: string | object | ArrayBuffer;
  /** Pieces for `textStream()`; default is the whole body at once. */
  chunks?: string[];
  /** Throw a NetError instead of responding. */
  error?: 'network' | 'timeout';
  /** Final URL (redirect simulation). */
  url?: string;
}

function toResponse(req: NetRequest, r: FakeReply): NetResponse {
  const status = r.status ?? 200;
  const raw = r.body ?? r.chunks?.join('') ?? '';
  const isBuf = raw instanceof ArrayBuffer;
  const text = isBuf
    ? new TextDecoder().decode(raw)
    : typeof raw === 'string'
      ? raw
      : JSON.stringify(raw);
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.headers ?? {})) headers[k.toLowerCase()] = v;
  if (!headers['content-type'] && typeof raw === 'object' && !isBuf) {
    headers['content-type'] = 'application/json';
  }
  return {
    status,
    ok: status >= 200 && status < 300,
    url: r.url ?? req.url,
    headers,
    async *textStream() {
      for (const chunk of r.chunks ?? [text]) {
        await Promise.resolve();
        if (req.signal?.aborted) throw new NetError({ kind: 'aborted', message: 'aborted' });
        yield chunk;
      }
    },
    text: async () => text,
    json: async <T>() => JSON.parse(text) as T,
    arrayBuffer: async () => (isBuf ? raw : new TextEncoder().encode(text).buffer),
  };
}

/** Route-table network. Unmatched requests reject so tests never hit the real network. */
export class FakeNet implements NetAdapter {
  readonly calls: NetRequest[] = [];
  private routes: FakeRoute[] = [];

  route(r: FakeRoute): this {
    this.routes.push(r);
    return this;
  }

  /** Shorthand: GET exact url -> body. */
  on(match: string | RegExp, reply: FakeReply | ((req: NetRequest) => FakeReply)): this {
    return this.route({
      match,
      respond: (req) => (typeof reply === 'function' ? reply(req) : reply),
    });
  }

  reset(): void {
    this.calls.length = 0;
    this.routes = [];
  }

  async fetch(req: NetRequest): Promise<NetResponse> {
    this.calls.push(req);
    if (req.signal?.aborted) throw new NetError({ kind: 'aborted', message: 'aborted' });
    const method = req.method ?? 'GET';
    // Later routes win so tests can override defaults.
    for (const route of [...this.routes].reverse()) {
      const ok =
        typeof route.match === 'string' ? route.match === req.url : route.match.test(req.url);
      if (!ok || (route.method && route.method !== method)) continue;
      const reply = await route.respond(req);
      if (reply.error) {
        throw new NetError({ kind: reply.error, message: `fake ${reply.error}: ${req.url}` });
      }
      return toResponse(req, reply);
    }
    throw new NetError({ kind: 'network', message: `FakeNet: no route for ${method} ${req.url}` });
  }
}
