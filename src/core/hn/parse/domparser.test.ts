// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createHnParser } from './index';

describe('HnParser with globalThis.DOMParser (jsdom)', () => {
  it('uses globalThis.DOMParser when opts.domParser is omitted', () => {
    const parser = createHnParser();
    const html = `<html><body><table>
      <tr class="athing submission" id="42">
        <td class="title"><span class="titleline"><a href="https://example.com">Hello</a></span></td>
      </tr>
      <tr><td class="subtext">
        <span class="score">10 points</span> by <a href="user?id=bob">bob</a>
        <span class="age" title="2026-12-18T12:00:00"><a href="item?id=42">1 hour ago</a></span>
        | <a href="item?id=42">discuss</a>
      </td></tr>
    </table></body></html>`;

    const page = parser.parseHtml(html, 'https://news.ycombinator.com/news');
    expect(page.kind).toBe('feed');
    expect(page.warnings).toEqual([]);
    expect(page.feed?.stories).toHaveLength(1);
    expect(page.feed?.stories[0]?.id).toBe(42);
    expect(page.feed?.stories[0]?.descendants).toBe(0);
  });
});
