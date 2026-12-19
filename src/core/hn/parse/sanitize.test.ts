import { describe, expect, it } from 'vitest';
import { cleanHref, htmlToText, sanitizeHtml } from './sanitize';

describe('sanitizeHtml', () => {
  it('preserves allowlisted tags and strips disallowed attributes', () => {
    const input =
      '<p class="x" onclick="alert(1)">Hello <i>world</i> <em>em</em> <b>bold</b> <strong>strong</strong></p>' +
      '<pre data-x="1"><code>const x = 1 &lt; 2;</code></pre>' +
      '<blockquote>quoted</blockquote><br><ul><li>one</li></ul><ol><li>two</li></ol>';
    const out = sanitizeHtml(input);
    expect(out).toBe(
      '<p>Hello <i>world</i> <em>em</em> <b>bold</b> <strong>strong</strong>' +
        '<pre><code>const x = 1 &lt; 2;</code></pre>' +
        '<blockquote>quoted</blockquote><br><ul><li>one</li></ul><ol><li>two</li></ol>',
    );
  });

  it('enforces safe href schemes and fixed rel on links', () => {
    expect(
      sanitizeHtml(
        '<a href="https://example.com/a?b=1&amp;c=2" onclick="evil()" target="_blank">link</a>',
      ),
    ).toBe(
      '<a href="https://example.com/a?b=1&amp;c=2" rel="noopener noreferrer nofollow">link</a>',
    );

    expect(sanitizeHtml('<a href="http://example.com">http</a>')).toBe(
      '<a href="http://example.com" rel="noopener noreferrer nofollow">http</a>',
    );
    expect(sanitizeHtml('<a href="mailto:test@example.com">mail</a>')).toBe(
      '<a href="mailto:test@example.com" rel="noopener noreferrer nofollow">mail</a>',
    );
    expect(sanitizeHtml('<a href="//example.com/path">proto-rel</a>')).toBe(
      '<a href="https://example.com/path" rel="noopener noreferrer nofollow">proto-rel</a>',
    );
  });

  it('drops dangerous link schemes while keeping link text', () => {
    const vectors = [
      '<a href="javascript:alert(1)">js</a>',
      '<a href="JAVASCRIPT:alert(1)">JS</a>',
      '<a href="&#106;avascript:alert(1)">entity</a>',
      '<a href="&#x6a;avascript:alert(1)">hex-entity</a>',
      '<a href="java\tscript:alert(1)">tab</a>',
      '<a href="java\nscript:alert(1)">newline</a>',
      '<a href=" \x00javascript:alert(1)">nul</a>',
      '<a href="java\u200bscript:alert(1)">zwsp</a>',
      '<a href="data:text/html,<script>alert(1)</script>">data</a>',
      '<a href="vbscript:msgbox(1)">vbs</a>',
      '<a href="file:///etc/passwd">file</a>',
    ];
    for (const v of vectors) {
      const out = sanitizeHtml(v);
      expect(out).not.toContain('<a');
      expect(out).not.toContain('javascript:');
      expect(out).not.toContain('alert(');
    }
    expect(sanitizeHtml('<a href="javascript:alert(1)">click me</a>')).toBe('click me');
  });

  it('completely drops script, style, iframe, svg and other dangerous element contents', () => {
    expect(sanitizeHtml('before<script>alert(1)</script>after')).toBe('beforeafter');
    expect(sanitizeHtml('before<SCRIPT type="text/javascript">evil()</SCRIPT>after')).toBe(
      'beforeafter',
    );
    expect(sanitizeHtml('before<script>unclosed')).toBe('before');
    expect(sanitizeHtml('a<style>body{display:none}</style>b')).toBe('ab');
    expect(sanitizeHtml('a<iframe src="https://evil.com">fallback</iframe>b')).toBe('ab');
    expect(sanitizeHtml('a<svg onload="alert(1)"><script>alert(2)</script></svg>b')).toBe('ab');
    expect(sanitizeHtml('a<math><mtext>x</mtext></math>b')).toBe('ab');
    expect(sanitizeHtml('a<form action="evil"><input><button>go</button></form>b')).toBe('ab');
  });

  it('unwraps non-allowlisted safe-text tags and strips event handlers', () => {
    expect(sanitizeHtml('<div onclick="x"><span style="color:red">hi</span></div>')).toBe('hi');
    expect(sanitizeHtml('<img src="x" onerror="alert(1)">text')).toBe('text');
    expect(sanitizeHtml('<font color="#000">poll text</font>')).toBe('poll text');
  });

  it('handles nested anchors, unclosed tags, comments and stray angle brackets', () => {
    expect(sanitizeHtml('<a href="https://a.com">outer<a href="https://b.com">inner</a></a>')).toBe(
      '<a href="https://a.com" rel="noopener noreferrer nofollow">outerinner</a>',
    );
    expect(sanitizeHtml('<i><b>unclosed')).toBe('<i><b>unclosed</b></i>');
    expect(sanitizeHtml('a<!-- secret <script> -->b')).toBe('ab');
    expect(sanitizeHtml('1 < 2 && 3 > 2')).toBe('1 &lt; 2 &amp;&amp; 3 &gt; 2');
    expect(sanitizeHtml(null)).toBe('');
    expect(sanitizeHtml(undefined)).toBe('');
  });

  it('rejects overly long hrefs in cleanHref', () => {
    expect(cleanHref(`https://example.com/${'a'.repeat(5000)}`)).toBeUndefined();
    expect(cleanHref('')).toBeUndefined();
  });
});

describe('htmlToText', () => {
  it('converts paragraphs, breaks and entities to plain text', () => {
    expect(htmlToText('Hello &amp; world<p>Second<br>line')).toBe('Hello & world\n\nSecond\nline');
    expect(htmlToText('')).toBe('');
    expect(htmlToText(null)).toBe('');
  });
});
