import { useCallback, useEffect, useState } from 'preact/hooks';
import { COPY } from '../copy';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { CloseIcon } from './Icons';

export type ToastTone = 'default' | 'success' | 'danger';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastInput {
  message: string;
  tone?: ToastTone;
  durationMs?: number;
  action?: ToastAction;
}

export interface ToastItem extends ToastInput {
  id: string;
  tone: ToastTone;
  durationMs: number;
}

type ToastListener = (items: ToastItem[]) => void;

const DEFAULT_DURATION_MS = 4000;
let seq = 0;
let queue: ToastItem[] = [];
const listeners = new Set<ToastListener>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function emit(): void {
  const snapshot = [...queue];
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function dismissToast(id: string): void {
  const timer = timers.get(id);
  if (timer) {
    clearTimeout(timer);
    timers.delete(id);
  }
  const next = queue.filter((t) => t.id !== id);
  if (next.length !== queue.length) {
    queue = next;
    emit();
  }
}

export function clearToasts(): void {
  for (const timer of timers.values()) {
    clearTimeout(timer);
  }
  timers.clear();
  if (queue.length > 0) {
    queue = [];
    emit();
  }
}

export function pushToast(input: ToastInput): string {
  const id = `nw-toast-${++seq}`;
  const durationMs = input.durationMs ?? DEFAULT_DURATION_MS;
  const item: ToastItem = {
    ...input,
    id,
    tone: input.tone ?? 'default',
    durationMs,
  };
  queue = [...queue, item];
  emit();

  if (durationMs > 0) {
    const timer = setTimeout(() => {
      dismissToast(id);
    }, durationMs);
    timers.set(id, timer);
  }
  return id;
}

export function useToast() {
  const [toasts, setToasts] = useState<ToastItem[]>(() => [...queue]);

  useEffect(() => {
    const listener: ToastListener = (items) => setToasts(items);
    listeners.add(listener);
    setToasts([...queue]);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const show = useCallback((input: ToastInput) => pushToast(input), []);
  const dismiss = useCallback((id: string) => dismissToast(id), []);
  const clear = useCallback(() => clearToasts(), []);

  return { toasts, show, dismiss, clear };
}

export interface ToastHostProps {
  class?: string;
}

export function ToastHost({ class: className }: ToastHostProps) {
  const { toasts, dismiss } = useToast();

  if (toasts.length === 0) return null;

  return (
    <div
      class={['nw-toast-host', className].filter(Boolean).join(' ')}
      aria-live="polite"
      aria-relevant="additions removals"
    >
      {toasts.map((item) => (
        <div
          key={item.id}
          role={item.tone === 'danger' ? 'alert' : 'status'}
          class={['nw-toast', item.tone !== 'default' ? `nw-toast--${item.tone}` : '']
            .filter(Boolean)
            .join(' ')}
        >
          <span class="nw-toast-msg">{item.message}</span>
          {item.action ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                item.action?.onClick();
                dismiss(item.id);
              }}
            >
              {item.action.label}
            </Button>
          ) : null}
          <IconButton aria-label={COPY.common.dismiss} size="sm" onClick={() => dismiss(item.id)}>
            <CloseIcon size={14} />
          </IconButton>
        </div>
      ))}
    </div>
  );
}
