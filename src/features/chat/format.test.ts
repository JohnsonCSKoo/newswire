import { describe, expect, it } from 'vitest';
import { parseReply } from './format';

const known = (id: number) => id === 51000001 || id === 51000002;

describe('parseReply', () => {
  it('reads paragraphs, lists, headings and code', () => {
    const blocks = parseReply(
      '## Views\nTwo camps:\n\n- **Fans** like it\n  a lot\n- Others use `awk`\n\n3. third\n\n```js\na < b\n```',
    );
    expect(blocks).toEqual([
      { type: 'heading', spans: [{ type: 'text', text: 'Views' }] },
      { type: 'paragraph', spans: [{ type: 'text', text: 'Two camps:' }] },
      {
        type: 'list',
        ordered: false,
        start: 1,
        items: [
          [
            { type: 'strong', text: 'Fans' },
            { type: 'text', text: ' like it' },
            { type: 'text', text: ' a lot' },
          ],
          [
            { type: 'text', text: 'Others use ' },
            { type: 'code', text: 'awk' },
          ],
        ],
      },
      {
        type: 'list',
        ordered: true,
        start: 3,
        items: [[{ type: 'text', text: 'third' }]],
      },
      { type: 'code', text: 'a < b' },
    ]);
  });

  it('links only comments that exist, including grouped and bold ones', () => {
    const [block] = parseReply(
      '**Yes [51000001]** and [#51000002, 59999999] or [59999998].',
      known,
    );
    expect(block).toMatchObject({
      spans: [
        { type: 'strong', text: 'Yes ' },
        { type: 'cite', commentId: 51000001 },
        { type: 'text', text: ' and ' },
        { type: 'cite', commentId: 51000002 },
        { type: 'text', text: ' or ' },
        { type: 'text', text: '.' },
      ],
    });
  });

  it('keeps markup, links and stray asterisks as plain text', () => {
    const text = '<img src=x onerror=alert(1)> [here](https://evil.example/?q=1) 2 * 3 * 4';
    expect(parseReply(text)).toEqual([{ type: 'paragraph', spans: [{ type: 'text', text }] }]);
  });

  it('shows a code block before its closing fence has arrived', () => {
    expect(parseReply('```\nlet x')).toEqual([{ type: 'code', text: 'let x' }]);
  });
});
