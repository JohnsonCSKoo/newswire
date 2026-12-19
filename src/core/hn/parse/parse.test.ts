// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@core/testing/fake-clock';
import { PARSER_VERSION, createHnParser } from './index';

const fixturesRoot = resolve(process.cwd(), 'tests/fixtures');
const readFixture = (rel: string): string => readFileSync(resolve(fixturesRoot, rel), 'utf8');

const clock = new FakeClock(Date.UTC(2026, 11, 18, 15, 30, 0));
const parser = createHnParser({ clock });

describe('HnParser against captured HN fixtures', () => {
  it('parses front.html (page 1)', () => {
    const html = readFixture('hn/front.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/');
    expect(page.kind).toBe('feed');
    expect(page.parserVersion).toBe(PARSER_VERSION);
    expect(page.viewer).toBeUndefined();
    expect(page.warnings).toEqual([]);
    expect(page.feed).toBeDefined();
    expect(page.feed!.ref).toEqual({ kind: 'top' });
    expect(page.feed!.stories).toHaveLength(30);
    expect(page.feed!.stories[0]!.rank).toBe(1);
    expect(page.feed!.stories[29]!.rank).toBe(30);
    expect(page.feed!.moreHref).toBeTruthy();
    for (const s of page.feed!.stories) {
      expect(s.id).toBeGreaterThan(0);
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.time).toBeGreaterThan(0);
      expect(s.actions).toBeUndefined();
      expect(s.viewer).toBeUndefined();
    }
    // Must survive structuredClone
    expect(structuredClone(page)).toEqual(page);
  });

  it('parses front-p2.html (page 2)', () => {
    const html = readFixture('hn/front-p2.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/?p=2');
    expect(page.kind).toBe('feed');
    expect(page.warnings).toEqual([]);
    expect(page.feed!.ref).toEqual({ kind: 'top', page: 2 });
    expect(page.feed!.stories).toHaveLength(30);
    expect(page.feed!.stories[0]!.rank).toBe(31);
    expect(page.feed!.stories[29]!.rank).toBe(60);
    expect(page.feed!.moreHref).toBeTruthy();
  });

  it('parses newest.html', () => {
    const html = readFixture('hn/newest.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/newest');
    expect(page.kind).toBe('feed');
    expect(page.warnings).toEqual([]);
    expect(page.feed!.ref.kind).toBe('new');
    expect(page.feed!.stories.length).toBeGreaterThanOrEqual(25);
    expect(page.feed!.moreHref).toBeTruthy();
  });

  it('parses ask.html and detects Ask HN flavor', () => {
    const html = readFixture('hn/ask.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/ask');
    expect(page.kind).toBe('feed');
    expect(page.warnings).toEqual([]);
    expect(page.feed!.ref.kind).toBe('ask');
    expect(page.feed!.stories.length).toBeGreaterThan(0);
    const askStories = page.feed!.stories.filter((s) => s.flavor === 'ask');
    expect(askStories.length).toBeGreaterThan(0);
    // Self posts have no external URL
    expect(askStories.some((s) => s.url === undefined)).toBe(true);
  });

  it('parses show.html and detects Show HN flavor', () => {
    const html = readFixture('hn/show.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/show');
    expect(page.kind).toBe('feed');
    expect(page.warnings).toEqual([]);
    expect(page.feed!.ref.kind).toBe('show');
    expect(page.feed!.stories.length).toBeGreaterThan(0);
    expect(page.feed!.stories.some((s) => s.flavor === 'show')).toBe(true);
  });

  it('parses jobs.html as job items', () => {
    const html = readFixture('hn/jobs.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/jobs');
    expect(page.kind).toBe('feed');
    expect(page.warnings).toEqual([]);
    expect(page.feed!.ref.kind).toBe('jobs');
    expect(page.feed!.stories.length).toBeGreaterThan(0);
    for (const s of page.feed!.stories) {
      expect(s.kind).toBe('job');
      expect(s.score).toBeUndefined();
    }
  });

  it('parses newcomments.html', () => {
    const html = readFixture('hn/newcomments.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/newcomments');
    expect(page.kind).toBe('comments');
    expect(page.warnings).toEqual([]);
    expect(page.commentFeed).toBeDefined();
    expect(page.commentFeed!.ref.kind).toBe('newcomments');
    expect(page.commentFeed!.comments.length).toBeGreaterThan(0);
    for (const c of page.commentFeed!.comments) {
      expect(c.id).toBeGreaterThan(0);
      expect(c.onStoryId).toBeGreaterThan(0);
      expect(c.storyTitle).toBeTruthy();
      expect(c.time).toBeGreaterThan(0);
    }
    expect(page.commentFeed!.moreHref).toBeTruthy();
  });

  it('parses item-8863.html (classic Dropbox story)', () => {
    const html = readFixture('hn/item-8863.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/item?id=8863');
    expect(page.kind).toBe('item');
    expect(page.warnings).toEqual([]);
    const thread = page.thread!;
    expect(thread.source).toBe('html');
    expect(thread.fetchedAt).toBe(clock.now());
    expect(thread.story.id).toBe(8863);
    expect(thread.story.title).toContain('Dropbox');
    expect(thread.story.by).toBe('dhouston');
    expect(thread.story.url).toContain('getdropbox.com');
    expect(thread.story.domain).toBe('getdropbox.com');
    expect(thread.story.score).toBeGreaterThan(0);
    expect(thread.comments.length).toBeGreaterThan(50);

    // Check OP marking
    const opComments = thread.comments.filter((c) => c.by === 'dhouston');
    expect(opComments.length).toBeGreaterThan(0);
    for (const c of opComments) expect(c.op).toBe(true);

    // Check DFS order and parent links
    const ids = new Set(thread.comments.map((c) => c.id));
    thread.comments.forEach((c, idx) => {
      expect(c.order).toBe(idx);
      expect(c.storyId).toBe(8863);
      if (c.depth === 0) expect(c.parent).toBe(8863);
      else expect(ids.has(c.parent)).toBe(true);
    });
  });

  it('parses item-deep-50936753.html (deep thread with 500+ comments)', () => {
    const html = readFixture('hn/item-deep-50936753.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/item?id=50936753');
    expect(page.kind).toBe('item');
    expect(page.warnings).toEqual([]);
    const thread = page.thread!;
    expect(thread.story.id).toBe(50936753);
    expect(thread.comments.length).toBeGreaterThan(500);
    const maxDepth = Math.max(...thread.comments.map((c) => c.depth));
    expect(maxDepth).toBeGreaterThanOrEqual(8);

    const byId = new Map(thread.comments.map((c) => [c.id, c]));
    for (const c of thread.comments) {
      if (c.depth > 0) {
        const parent = byId.get(c.parent);
        expect(parent).toBeDefined();
        expect(parent!.depth).toBe(c.depth - 1);
      }
    }
  });

  it('parses item-ask.html (Ask HN with body text)', () => {
    const html = readFixture('hn/item-ask.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/item?id=50950472');
    expect(page.kind).toBe('item');
    expect(page.warnings).toEqual([]);
    expect(page.thread!.story.flavor).toBe('ask');
    expect(page.thread!.story.url).toBeUndefined();
    expect(page.thread!.story.text).toBeTruthy();
  });

  it('parses item-job.html (job item page, no comments)', () => {
    const html = readFixture('hn/item-job.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/item?id=50950255');
    expect(page.kind).toBe('item');
    expect(page.warnings).toEqual([]);
    expect(page.thread!.story.id).toBe(50950255);
    expect(page.thread!.story.kind).toBe('job');
    expect(page.thread!.comments).toEqual([]);
  });

  it('parses user-pg.html', () => {
    const html = readFixture('hn/user-pg.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/user?id=pg');
    expect(page.kind).toBe('user');
    expect(page.warnings).toEqual([]);
    expect(page.user).toEqual({
      id: 'pg',
      created: 1160418092,
      karma: 157316,
      about: 'Bug fixer.',
      fetchedAt: clock.now(),
    });
  });

  it('parses submitted-pg.html', () => {
    const html = readFixture('hn/submitted-pg.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/submitted?id=pg');
    expect(page.kind).toBe('feed');
    expect(page.warnings).toEqual([]);
    expect(page.feed!.ref).toEqual({ kind: 'submitted', user: 'pg' });
    expect(page.feed!.stories.length).toBeGreaterThan(0);
    expect(page.feed!.stories[0]!.by).toBe('pg');
  });

  it('parses threads-pg.html', () => {
    const html = readFixture('hn/threads-pg.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/threads?id=pg');
    expect(page.kind).toBe('comments');
    expect(page.warnings).toEqual([]);
    expect(page.commentFeed!.ref).toEqual({ kind: 'threads', user: 'pg' });
    expect(page.commentFeed!.comments.length).toBeGreaterThan(0);
    const maxDepth = Math.max(...page.commentFeed!.comments.map((c) => c.depth));
    expect(maxDepth).toBeGreaterThanOrEqual(5);
  });

  it('parses item-comment-8952.html (comment permalink)', () => {
    const html = readFixture('hn-extra/item-comment-8952.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/item?id=8952');
    expect(page.kind).toBe('item');
    expect(page.warnings.some((w) => w.code === 'info.item.comment-permalink')).toBe(true);
    const thread = page.thread!;
    expect(thread.story.id).toBe(8863);
    expect(thread.story.title).toContain('Dropbox');
    expect(thread.comments.length).toBe(3);
    expect(thread.comments[0]!.id).toBe(8952);
    expect(thread.comments[0]!.depth).toBe(0);
    expect(thread.comments[0]!.descendantCount).toBe(2);
    expect(thread.comments[1]!.id).toBe(9153);
    expect(thread.comments[1]!.depth).toBe(1);
    expect(thread.comments[1]!.parent).toBe(8952);
    expect(thread.comments[2]!.id).toBe(9235);
    expect(thread.comments[2]!.depth).toBe(2);
    expect(thread.comments[2]!.parent).toBe(9153);
  });

  it('parses item-poll-126809.html (poll with options)', () => {
    const html = readFixture('hn-extra/item-poll-126809.html');
    const page = parser.parseHtml(html, 'https://news.ycombinator.com/item?id=126809');
    expect(page.kind).toBe('item');
    expect(page.warnings).toEqual([]);
    const thread = page.thread!;
    expect(thread.story.id).toBe(126809);
    expect(thread.story.kind).toBe('poll');
    expect(thread.story.pollOptions).toHaveLength(3);
    expect(thread.story.pollOptions![0]!.id).toBe(126812);
    expect(thread.story.pollOptions![0]!.score).toBe(179);
    expect(thread.story.pollOptions![0]!.text).toContain('same number of polls');
    expect(thread.comments.length).toBeGreaterThan(20);
  });
});

describe('HnParser synthetic logged-in markup & tombstones', () => {
  it('captures viewer, opaque action links, reply form, viewer state, and tombstones', () => {
    const html = `<!doctype html><html><body>
      <table id="hnmain">
        <tr><td><span class="pagetop">
          <a id="me" href="user?id=alice">alice</a> (4,210) |
          <a id="logout" href="logout?auth=FAKE_LOGOUT_TOKEN&amp;goto=item%3Fid%3D100">logout</a>
        </span></td></tr>
        <tr id="bigbox"><td>
          <table class="fatitem">
            <tr class="athing submission" id="100">
              <td class="votelinks"><a id="up_100" href="vote?id=100&amp;how=up&amp;auth=TOK_UP&amp;goto=item%3Fid%3D100"></a></td>
              <td class="title"><span class="titleline"><a href="https://example.com/a">Test Story</a></span></td>
            </tr>
            <tr><td colspan="2"></td><td class="subtext">
              <span class="score">12 points</span> by <a href="user?id=alice">alice</a>
              <span class="age" title="2026-12-18T12:00:00"><a href="item?id=100">3 hours ago</a></span>
              | <a href="vote?id=100&amp;how=un&amp;auth=TOK_UN">unvote</a>
              | <a href="fave?id=100&amp;auth=TOK_FAVE&amp;un=t">un-favorite</a>
              | <a href="hide?id=100&amp;auth=TOK_HIDE">hide</a>
              | <a href="flag?id=100&amp;auth=TOK_FLAG">flag</a>
              | <a href="edit?id=100">edit</a>
              | <a href="delete-confirm?id=100">delete</a>
              | <a href="item?id=100">3 comments</a>
            </td></tr>
            <tr><td colspan="2"></td><td>
              <form method="post" action="comment">
                <input type="hidden" name="parent" value="100">
                <input type="hidden" name="goto" value="item?id=100">
                <input type="hidden" name="hmac" value="FAKE_HMAC_123">
                <textarea name="text" rows="6" cols="60"></textarea>
                <input type="submit" value="add comment">
              </form>
            </td></tr>
          </table>
          <table class="comment-tree">
            <tr class="athing comtr coll" id="101"><td><table><tr>
              <td class="ind" indent="0"><img src="s.gif" width="0"></td>
              <td class="votelinks">
                <a href="vote?id=101&amp;how=up&amp;auth=C_UP"></a>
                <a href="vote?id=101&amp;how=down&amp;auth=C_DOWN"></a>
              </td>
              <td class="default">
                <span class="comhead">
                  <span class="score">5 points</span>
                  <a href="user?id=bob">bob</a>
                  <span class="age" title="2026-12-18T12:05:00"><a href="item?id=101">3 hours ago</a></span>
                  <a href="vote?id=101&amp;how=un&amp;auth=C_UNDOWN">undown</a>
                  | <a href="flag?id=101&amp;auth=C_FLAG&amp;un=t">unflag</a>
                  <span class="navs"><a class="togg" n="2">[+]</a></span>
                </span>
                <div class="comment">
                  <div class="commtext c00">Hello <b>world</b><script>evil()</script></div>
                  <div class="reply"><a href="reply?id=101&amp;goto=item%3Fid%3D100">reply</a></div>
                </div>
              </td>
            </tr></table></td></tr>
            <tr class="athing comtr" id="102"><td><table><tr>
              <td class="ind" indent="1"><img src="s.gif" width="40"></td>
              <td class="default">
                <span class="comhead">
                  <span class="age" title="2026-12-18T12:06:00"><a href="item?id=102">3 hours ago</a></span>
                  [deleted]
                </span>
                <div class="comment">[deleted]</div>
              </td>
            </tr></table></td></tr>
            <tr class="athing comtr" id="103"><td><table><tr>
              <td class="ind" indent="0"><img src="s.gif" width="0"></td>
              <td class="default">
                <span class="comhead">
                  <a href="user?id=troll">troll</a>
                  <span class="age" title="2026-12-18T12:07:00"><a href="item?id=103">3 hours ago</a></span>
                  [dead]
                </span>
                <div class="comment"><div class="commtext">[dead]</div></div>
              </td>
            </tr></table></td></tr>
          </table>
        </td></tr>
      </table>
    </body></html>`;

    const page = parser.parseHtml(html, 'https://news.ycombinator.com/item?id=100');
    expect(page.warnings).toEqual([]);
    expect(page.viewer).toEqual({
      username: 'alice',
      karma: 4210,
      logout: 'logout?auth=FAKE_LOGOUT_TOKEN&goto=item%3Fid%3D100',
    });

    const story = page.thread!.story;
    expect(story.actions).toEqual({
      upvote: 'vote?id=100&how=up&auth=TOK_UP&goto=item%3Fid%3D100',
      unvote: 'vote?id=100&how=un&auth=TOK_UN',
      unfave: 'fave?id=100&auth=TOK_FAVE&un=t',
      hide: 'hide?id=100&auth=TOK_HIDE',
      flag: 'flag?id=100&auth=TOK_FLAG',
      edit: 'edit?id=100',
      delete: 'delete-confirm?id=100',
      reply: {
        action: 'comment',
        hidden: { parent: '100', goto: 'item?id=100', hmac: 'FAKE_HMAC_123' },
        textField: 'text',
      },
    });
    expect(story.viewer).toEqual({ vote: 'up', faved: true, own: true });

    const [c1, c2, c3] = page.thread!.comments;
    expect(c1!.collapsedByHn).toBe(true);
    expect(c1!.score).toBe(5);
    expect(c1!.html).toBe('Hello <b>world</b>');
    expect(c1!.actions).toEqual({
      upvote: 'vote?id=101&how=up&auth=C_UP',
      downvote: 'vote?id=101&how=down&auth=C_DOWN',
      unvote: 'vote?id=101&how=un&auth=C_UNDOWN',
      unflag: 'flag?id=101&auth=C_FLAG&un=t',
      replyLink: 'reply?id=101&goto=item%3Fid%3D100',
    });
    expect(c1!.viewer).toEqual({ vote: 'down', flagged: true });

    expect(c2!.deleted).toBe(true);
    expect(c2!.html).toBe('');
    expect(c2!.parent).toBe(101);

    expect(c3!.dead).toBe(true);
    expect(c3!.html).toBe('');
  });
});

describe('HnParser layout-drift warnings', () => {
  it('warns without throwing on broken item page', () => {
    const page = parser.parseHtml(
      '<html><body><div>unexpected</div></body></html>',
      'https://news.ycombinator.com/item?id=1',
    );
    expect(page.kind).toBe('item');
    expect(page.thread).toBeUndefined();
    expect(page.warnings.map((w) => w.code)).toContain('layout.item.no-fatitem');
  });

  it('warns on missing story id/title/subtext and depth gaps', () => {
    const feedHtml = `<html><body><table>
      <tr class="athing submission"><td><span class="titleline"><a href="https://a.com">No ID</a></span></td></tr>
      <tr class="athing submission" id="50"><td><span class="titleline"></span></td></tr>
      <tr class="athing submission" id="51"><td><span class="titleline"><a href="https://b.com">No Subtext</a></span></td></tr>
    </table></body></html>`;
    const feedPage = parser.parseHtml(feedHtml, 'https://news.ycombinator.com/news');
    const codes = feedPage.warnings.map((w) => w.code);
    expect(codes).toContain('layout.row.no-id');
    expect(codes).toContain('layout.row.no-title');
    expect(codes).toContain('layout.row.no-subtext');
    expect(feedPage.feed!.stories).toHaveLength(1);
    expect(feedPage.feed!.stories[0]!.id).toBe(51);

    const gapHtml = `<html><body>
      <table class="fatitem">
        <tr class="athing submission" id="200"><td class="title"><span class="titleline"><a href="https://a.com">S</a></span></td></tr>
        <tr><td class="subtext"><span class="age" title="2026-12-18T12:00:00">1h</span></td></tr>
      </table>
      <table class="comment-tree">
        <tr class="athing comtr" id="201"><td><table><tr>
          <td class="ind" indent="0"></td>
          <td class="default"><span class="comhead"><a href="user?id=u1">u1</a><span class="age" title="2026-12-18T12:01:00">1h</span></span><div class="comment"><div class="commtext">top</div></div></td>
        </tr></table></td></tr>
        <tr class="athing comtr" id="202"><td><table><tr>
          <td class="ind" indent="3"></td>
          <td class="default"><span class="comhead"><a href="user?id=u2">u2</a><span class="age" title="2026-12-18T12:02:00">1h</span><span class="navs"><a href="#201">parent</a></span></span><div class="comment"><div class="commtext">skipped</div></div></td>
        </tr></table></td></tr>
      </table>
    </body></html>`;
    const itemPage = parser.parseHtml(gapHtml, 'https://news.ycombinator.com/item?id=200');
    expect(itemPage.warnings.map((w) => w.code)).toContain('layout.comment.depth-gap');
    expect(itemPage.thread!.comments[1]!.parent).toBe(201);
    expect(itemPage.thread!.comments[1]!.depth).toBe(1);
  });

  it('warns on missing user profile row and handles other pages', () => {
    const userPage = parser.parseHtml(
      '<html><body><div id="bigbox"></div></body></html>',
      'https://news.ycombinator.com/user?id=ghost',
    );
    expect(userPage.kind).toBe('user');
    expect(userPage.user).toBeUndefined();
    expect(userPage.warnings.map((w) => w.code)).toContain('layout.user.no-user');

    const otherPage = parser.parseHtml(
      '<html><body>submit</body></html>',
      'https://news.ycombinator.com/submit',
    );
    expect(otherPage.kind).toBe('other');
    expect(otherPage.warnings).toEqual([]);
  });
});
