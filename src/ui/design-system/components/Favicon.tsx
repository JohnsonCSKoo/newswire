import { useEffect, useState } from 'preact/hooks';

export interface FaviconProps {
  domain: string;
  src?: string;
  size?: number;
  class?: string;
}

// Deterministic monogram hues strictly outside OKLCH 270deg-330deg (no violet/lavender).
const MONOGRAM_COLORS = [
  '#BD3F00',
  '#12529C',
  '#176640',
  '#8C5A00',
  '#0C666E',
  '#A83242',
  '#455C73',
  '#526619',
] as const;

function hashDomain(domain: string): number {
  let hash = 0;
  for (let i = 0; i < domain.length; i++) {
    hash = (hash * 31 + domain.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function extractLetter(domain: string): string {
  const clean = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
  const ch = clean.charAt(0);
  return ch ? ch.toUpperCase() : '?';
}

export function Favicon({ domain, src, size = 16, class: className }: FaviconProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src, domain]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        class={['nw-favicon', className].filter(Boolean).join(' ')}
        onError={() => setFailed(true)}
      />
    );
  }

  const color = MONOGRAM_COLORS[hashDomain(domain) % MONOGRAM_COLORS.length]!;
  const letter = extractLetter(domain);

  return (
    <span
      class={['nw-favicon-fallback', className].filter(Boolean).join(' ')}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        fontSize: `${Math.max(10, Math.round(size * 0.62))}px`,
        backgroundColor: color,
      }}
      aria-hidden="true"
      data-domain={domain}
    >
      {letter}
    </span>
  );
}
