import { describe, expect, it, vi } from 'vitest';
import { executeActionHref, submitReplyForm } from './hn-actions';

const origin = 'https://news.ycombinator.com';
const form = { action: 'comment', hidden: { parent: '1' }, textField: 'text' } as never;
const replying = (res: Partial<Response>) => ({
  origin,
  fetchFn: vi.fn(async () => res as Response) as unknown as typeof fetch,
});

describe('HN actions', () => {
  it('treats the redirect back as success', async () => {
    const opts = replying({ type: 'opaqueredirect', status: 0, ok: false });
    expect((await executeActionHref('vote?id=1&how=up', opts)).ok).toBe(true);
    expect((await submitReplyForm(form, 'hi', opts)).ok).toBe(true);
  });

  it('treats a 200 page as HN refusing', async () => {
    const opts = replying({ type: 'basic', status: 200, ok: true });
    expect((await executeActionHref('vote?id=1&how=up', opts)).ok).toBe(false);
    const res = await submitReplyForm(form, 'hi', opts);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('did not accept');
  });

  it('never leaves HN', async () => {
    const opts = replying({ type: 'opaqueredirect', status: 0 });
    expect((await executeActionHref('https://evil.test/vote', opts)).ok).toBe(false);
    expect(opts.fetchFn).not.toHaveBeenCalled();
  });
});
