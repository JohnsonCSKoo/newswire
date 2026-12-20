// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { executeActionHref, loadReplyForm, submitReplyForm } from './hn-actions';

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

describe('loadReplyForm', () => {
  const page = (body: string) =>
    replying({ ok: true, status: 200, text: async () => `<html><body>${body}</body></html>` });
  const link = 'reply?id=101&goto=item%3Fid%3D100%23101';

  it('reads the form and its hidden fields from the page behind the link', async () => {
    const opts = page(
      '<form action="comment" method="post"><input type="hidden" name="parent" value="101"><input type="hidden" name="hmac" value="abc"><textarea name="text"></textarea></form>',
    );
    expect(await loadReplyForm(link, opts)).toEqual({
      ok: true,
      form: { action: 'comment', hidden: { parent: '101', hmac: 'abc' }, textField: 'text' },
    });
    expect(opts.fetchFn).toHaveBeenCalledWith(
      `${origin}/${link}`,
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('offers the login page when signed out', async () => {
    const res = await loadReplyForm(
      link,
      page('You have to be logged in to reply.<form method="post"><input name="acct"></form>'),
    );
    expect(res).toEqual({
      ok: false,
      error: 'Log in to Hacker News to reply.',
      loginUrl: `${origin}/${link}`,
    });
  });

  it('never leaves Hacker News', async () => {
    const opts = page('');
    expect((await loadReplyForm('https://evil.test/reply', opts)).ok).toBe(false);
    expect(opts.fetchFn).not.toHaveBeenCalled();
  });
});
