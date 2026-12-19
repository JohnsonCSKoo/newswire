/** Size measuring and optional gzip for large bodies. Pure; works in any context with streams. */

const enc = new TextEncoder();
const dec = new TextDecoder();

export const gzipSupported =
  typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

/** Approximate stored size of a JSON-safe value (UTF-16 chars of its JSON). Cheap and monotonic. */
export function approxSize(value: unknown): number {
  if (typeof value === 'string') return value.length;
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

async function pipe(bytes: Uint8Array, t: CompressionStream | DecompressionStream) {
  const src = new Blob([bytes as unknown as BlobPart]).stream();
  const out = await new Response(
    src.pipeThrough(t as ReadableWritablePair<Uint8Array, BufferSource>),
  ).arrayBuffer();
  return new Uint8Array(out);
}

export function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  return pipe(bytes, new CompressionStream('gzip'));
}

export function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  return pipe(bytes, new DecompressionStream('gzip'));
}

/** gzip magic bytes. */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export interface PackedBody {
  enc: 'json' | 'gzip';
  /** JSON text (enc json) or gzip bytes. */
  data: string | Uint8Array;
  /** Bytes actually stored. */
  bytes: number;
  /** Uncompressed UTF-8 JSON bytes (logical size). */
  rawBytes: number;
}

export interface PackOptions {
  /** Compress when the JSON is at least this many bytes. 0/Infinity disables. Default 32 KiB. */
  gzipOverBytes?: number;
}

export const DEFAULT_GZIP_OVER = 32 * 1024;

/** Serialise a value for a body store. Always async so callers do it BEFORE opening a transaction. */
export async function packJson(value: unknown, opts: PackOptions = {}): Promise<PackedBody> {
  const json = JSON.stringify(value);
  const limit = opts.gzipOverBytes ?? DEFAULT_GZIP_OVER;
  if (gzipSupported && limit > 0 && Number.isFinite(limit) && json.length >= limit) {
    const raw = enc.encode(json);
    const z = await gzip(raw);
    if (z.length < raw.length)
      return { enc: 'gzip', data: z, bytes: z.length, rawBytes: raw.length };
    return { enc: 'json', data: json, bytes: raw.length, rawBytes: raw.length };
  }
  return { enc: 'json', data: json, bytes: json.length, rawBytes: json.length };
}

export async function unpackJson<T>(p: {
  enc: 'json' | 'gzip';
  data: string | Uint8Array;
}): Promise<T> {
  if (p.enc === 'gzip') return JSON.parse(dec.decode(await gunzip(p.data as Uint8Array))) as T;
  return JSON.parse(p.data as string) as T;
}
