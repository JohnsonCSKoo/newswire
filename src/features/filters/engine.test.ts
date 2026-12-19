import { describe, expect, it } from 'vitest';
import type { Comment, FilterRule, Story } from '@core/types';
import { createTestServices } from '@core/testing';
import {
  DEFAULT_FILTER_ACTION,
  compileRules,
  compileSafeRegex,
  deleteFilterRule,
  evaluateCommentFilters,
  evaluateStoryFilters,
  isSafeRegexPattern,
  listFilterRules,
  pruneExpiredRules,
  saveFilterRule,
  type ScopedFilterRule,
} from './engine';

function makeStory(overrides: Partial<Story> = {}): Story {
  return {
    id: 1001,
    kind: 'story',
    title: 'Show HN: Fast Rust Compiler',
    url: 'https://blog.example.com/rust-compiler',
    domain: 'blog.example.com',
    text: '<p>Built with <b>zero</b> dependencies &amp; fast builds.</p>',
    by: 'alice',
    time: 1_700_000_000,
    score: 120,
    descendants: 42,
    rank: 1,
    ...overrides,
  };
}

function makeComment(overrides: Partial<Comment> = {}): Comment {
  return {
    id: 2001,
    storyId: 1001,
    parent: 1001,
    depth: 0,
    order: 0,
    by: 'bob',
    time: 1_700_000_100,
    html: '<p>Check out <a href="https://spam.example.org/deal">this link</a> about crypto!</p>',
    ...overrides,
  };
}

function makeRule(overrides: Partial<ScopedFilterRule> = {}): ScopedFilterRule {
  return {
    id: 'r1',
    enabled: true,
    target: 'title',
    mode: 'contains',
    pattern: 'rust',
    action: 'collapse',
    createdAt: 1_000,
    ...overrides,
  };
}

describe('filters/engine', () => {
  describe('targets and match modes on stories', () => {
    it('matches title, url, domain, user, text, and any targets', () => {
      const story = makeStory();

      expect(
        evaluateStoryFilters(story, [makeRule({ target: 'title', pattern: 'Rust' })]).matched,
      ).toBe(true);
      expect(
        evaluateStoryFilters(story, [makeRule({ target: 'url', pattern: '/rust-compiler' })])
          .matched,
      ).toBe(true);
      expect(
        evaluateStoryFilters(story, [
          makeRule({ target: 'domain', mode: 'exact', pattern: 'blog.example.com' }),
        ]).matched,
      ).toBe(true);
      expect(
        evaluateStoryFilters(story, [makeRule({ target: 'user', mode: 'exact', pattern: 'ALICE' })])
          .matched,
      ).toBe(true);
      expect(
        evaluateStoryFilters(story, [
          makeRule({ target: 'text', pattern: 'zero dependencies & fast' }),
        ]).matched,
      ).toBe(true);
      expect(
        evaluateStoryFilters(story, [makeRule({ target: 'any', pattern: 'dependencies' })]).matched,
      ).toBe(true);
      expect(
        evaluateStoryFilters(story, [makeRule({ target: 'any', pattern: 'nonexistent' })]).matched,
      ).toBe(false);
    });

    it('supports case sensitivity', () => {
      const story = makeStory({ title: 'Show HN: Fast Rust Compiler' });
      expect(
        evaluateStoryFilters(story, [makeRule({ pattern: 'rust', caseSensitive: true })]).matched,
      ).toBe(false);
      expect(
        evaluateStoryFilters(story, [makeRule({ pattern: 'Rust', caseSensitive: true })]).matched,
      ).toBe(true);
    });

    it('supports exact, glob, and regex match modes', () => {
      const story = makeStory({ domain: 'sub.example.com', title: 'Show HN: My Tool (2026)' });

      expect(
        evaluateStoryFilters(story, [
          makeRule({ target: 'domain', mode: 'glob', pattern: '*.example.com' }),
        ]).matched,
      ).toBe(true);
      expect(
        evaluateStoryFilters(story, [
          makeRule({ target: 'domain', mode: 'glob', pattern: 'other.*' }),
        ]).matched,
      ).toBe(false);
      expect(
        evaluateStoryFilters(story, [
          makeRule({ target: 'title', mode: 'regex', pattern: '^(Show|Ask) HN:.*\\(202\\d\\)$' }),
        ]).matched,
      ).toBe(true);
      expect(
        evaluateStoryFilters(story, [
          makeRule({ target: 'title', mode: 'exact', pattern: 'Show HN: My Tool (2026)' }),
        ]).matched,
      ).toBe(true);
    });
  });

  describe('ReDoS guard and safe regex compilation', () => {
    it('rejects catastrophic backtracking patterns and invalid regexes', () => {
      expect(isSafeRegexPattern('(a+)+')).toBe(false);
      expect(isSafeRegexPattern('([a-zA-Z]+)*')).toBe(false);
      expect(isSafeRegexPattern('(a|aa)+')).toBe(false);
      expect(isSafeRegexPattern('(a|b){2,}')).toBe(false);
      expect(isSafeRegexPattern('(.*a){5}')).toBe(false);
      expect(isSafeRegexPattern('(foo)\\1+')).toBe(false);
      expect(isSafeRegexPattern('a'.repeat(300))).toBe(false);
      expect(compileSafeRegex('[unclosed')).toBeNull();
    });

    it('allows safe user regexes', () => {
      expect(isSafeRegexPattern('^(Show|Ask) HN:')).toBe(true);
      expect(isSafeRegexPattern('\\b(AI|LLM)\\b')).toBe(true);
      expect(isSafeRegexPattern('https?://example\\.com/\\d+')).toBe(true);
      expect(compileSafeRegex('^(Show|Ask) HN:')).toBeInstanceOf(RegExp);
    });

    it('never throws on unsafe or malformed regex rules during evaluation', () => {
      const story = makeStory({ title: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa!' });
      const rules = [
        makeRule({ id: 'bad1', mode: 'regex', pattern: '(a+)+' }),
        makeRule({ id: 'bad2', mode: 'regex', pattern: '[invalid' }),
      ];
      const decision = evaluateStoryFilters(story, rules, 2_000);
      expect(decision.matched).toBe(false);
      expect(decision.action).toBe('none');
    });
  });

  describe('actions, default collapse, scope, feeds, and expiry', () => {
    it('defaults invalid/missing action to collapse and only hides when explicitly requested', () => {
      const story = makeStory();
      const ruleWithoutAction = {
        ...makeRule({ pattern: 'rust' }),
        action: undefined as unknown as FilterRule['action'],
      };
      const decision = evaluateStoryFilters(story, [ruleWithoutAction], 2_000);
      expect(decision.matched).toBe(true);
      expect(decision.action).toBe(DEFAULT_FILTER_ACTION);
      expect(decision.action).toBe('collapse');

      const hideDecision = evaluateStoryFilters(story, [makeRule({ action: 'hide' })], 2_000);
      expect(hideDecision.action).toBe('hide');
    });

    it('combines multiple matching rules by action precedence and collects tags/highlights', () => {
      const story = makeStory();
      const rules: ScopedFilterRule[] = [
        makeRule({ id: 'r1', action: 'tag', label: 'systems', pattern: 'rust' }),
        makeRule({ id: 'r2', action: 'highlight', label: 'favorite', pattern: 'compiler' }),
        makeRule({ id: 'r3', action: 'dim', pattern: 'show hn' }),
      ];
      const decision = evaluateStoryFilters(story, rules, 2_000);
      expect(decision.matched).toBe(true);
      expect(decision.action).toBe('dim');
      expect(decision.tags).toEqual(['systems']);
      expect(decision.highlightLabels).toEqual(['favorite']);
      expect(decision.highlighted).toBe(true);
      expect(decision.matchedRules).toHaveLength(3);
    });

    it('respects scope (feed/thread/both) and appliesTo', () => {
      const story = makeStory({ by: 'troll', title: 'bait' });
      const comment = makeComment({ by: 'troll', html: '<p>bait</p>' });

      const feedOnly = makeRule({ id: 'f1', target: 'user', pattern: 'troll', scope: 'feed' });
      const threadOnly = makeRule({ id: 't1', target: 'user', pattern: 'troll', scope: 'thread' });
      const both = makeRule({ id: 'b1', target: 'text', pattern: 'bait', scope: 'both' });

      expect(evaluateStoryFilters(story, [feedOnly], 2_000).matched).toBe(true);
      expect(evaluateCommentFilters(comment, [feedOnly], 2_000).matched).toBe(false);

      expect(evaluateStoryFilters(story, [threadOnly], 2_000).matched).toBe(false);
      expect(evaluateCommentFilters(comment, [threadOnly], 2_000).matched).toBe(true);

      expect(evaluateCommentFilters(comment, [both], 2_000).matched).toBe(true);
    });

    it('evaluates comment targets including extracted URLs and domains', () => {
      const comment = makeComment();
      expect(
        evaluateCommentFilters(comment, [
          makeRule({ target: 'domain', mode: 'exact', pattern: 'spam.example.org' }),
        ]).matched,
      ).toBe(true);
      expect(
        evaluateCommentFilters(comment, [makeRule({ target: 'url', pattern: '/deal' })]).matched,
      ).toBe(true);
      expect(
        evaluateCommentFilters(comment, [makeRule({ target: 'title', pattern: 'crypto' })]).matched,
      ).toBe(false);
    });

    it('skips disabled and expired rules and respects feed restrictions', () => {
      const story = makeStory();
      const rules: ScopedFilterRule[] = [
        makeRule({ id: 'disabled', enabled: false, pattern: 'rust' }),
        makeRule({ id: 'expired', enabled: true, pattern: 'rust', expiresAt: 5_000 }),
        makeRule({ id: 'show-only', enabled: true, pattern: 'rust', feeds: ['show'] }),
      ];

      expect(evaluateStoryFilters(story, rules, 6_000, 'top').matched).toBe(false);
      expect(evaluateStoryFilters(story, rules, 6_000, 'show').matched).toBe(true);
      // Before expiry, the expired rule still matches
      const beforeExpiry = evaluateStoryFilters(story, [rules[1]!], 4_000, 'top');
      expect(beforeExpiry.matched).toBe(true);
    });

    it('supports pre-compiled rules via compileRules', () => {
      const compiled = compileRules([makeRule({ pattern: 'rust', action: 'highlight' })], 2_000);
      expect(evaluateStoryFilters(makeStory(), compiled, 2_000).action).toBe('highlight');
    });
  });

  describe('storage CRUD helpers', () => {
    it('saves, lists, prunes expired, and deletes rules using Services', async () => {
      const services = createTestServices();
      services.clock.set(10_000);

      const r1 = await saveFilterRule(services, {
        enabled: true,
        target: 'title',
        mode: 'contains',
        pattern: 'crypto',
        expiresAt: 15_000,
      });
      expect(r1.action).toBe('collapse');

      services.clock.advance(1_000);
      const r2 = await saveFilterRule(services, {
        enabled: true,
        target: 'domain',
        mode: 'exact',
        pattern: 'spam.com',
        action: 'hide',
      });

      expect((await listFilterRules(services)).map((r) => r.id)).toEqual([r1.id, r2.id]);

      services.clock.set(20_000);
      const pruned = await pruneExpiredRules(services);
      expect(pruned).toBe(1);
      expect((await listFilterRules(services)).map((r) => r.id)).toEqual([r2.id]);

      await deleteFilterRule(services, r2.id);
      expect(await listFilterRules(services)).toEqual([]);
    });
  });
});

describe('matching cost', () => {
  it('rejects patterns that repeat too often', () => {
    expect(isSafeRegexPattern('a*a*a*a*a*a*b')).toBe(false);
    expect(isSafeRegexPattern('.*rust.*')).toBe(true);
  });

  it('matches globs in linear time', () => {
    const rule = (pattern: string) =>
      compileRules([makeRule({ target: 'title', mode: 'glob', pattern })]);
    const hit = (pattern: string, title: string) =>
      evaluateStoryFilters(makeStory({ title }), rule(pattern)).reasons.length > 0;
    expect(hit('*rust*2?', 'Why Rust in 25')).toBe(true);
    expect(hit('rust*', 'Why Rust')).toBe(false);
    const started = performance.now();
    expect(hit('*a'.repeat(40) + 'b', 'a'.repeat(5000))).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
