import { useEffect, useState } from 'preact/hooks';
import type { ColorScheme } from '@core/types';

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** Resolves `auto` to the system scheme and follows it when it changes. */
export function useColorScheme(mode: ColorScheme): 'light' | 'dark' {
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia?.(DARK_QUERY).matches ?? false,
  );
  useEffect(() => {
    const list = window.matchMedia?.(DARK_QUERY);
    if (!list) return;
    const onChange = () => setSystemDark(list.matches);
    onChange();
    list.addEventListener?.('change', onChange);
    return () => list.removeEventListener?.('change', onChange);
  }, []);
  if (mode === 'auto') return systemDark ? 'dark' : 'light';
  return mode;
}
