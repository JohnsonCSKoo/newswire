import type {
  Comment,
  EpochMs,
  FeedKind,
  FilterAction,
  FilterMatchMode,
  FilterRule,
  FilterTarget,
  Story,
} from '@core/types';
import type { Services } from '@core/adapters';

/** Optional scope alias for rules (`feed` -> story, `thread` -> comment, `both` -> both). */
export type FilterScope = 'feed' | 'thread' | 'both';

/** FilterRule with optional `scope` convenience field. */
export type ScopedFilterRule = FilterRule & { scope?: FilterScope };

/** Default action when a rule matches: collapse, never silently delete. */
export const DEFAULT_FILTER_ACTION: FilterAction = 'collapse';

export const MAX_REGEX_LENGTH = 256;
export const MAX_REGEX_INPUT_LENGTH = 2_000;
/** Backtracking grows with input length to this power, so two is the most a page can afford. */
const MAX_REPEATING_QUANTIFIERS = 2;

const VALID_ACTIONS: ReadonlySet<FilterAction> = new Set([
  'collapse',
  'dim',
  'hide',
  'highlight',
  'tag',
]);

/**
 * Precedence when multiple rules match the same item.
 * `hide` only wins if a matching rule explicitly specifies `hide`.
 */
const ACTION_PRIORITY: Record<FilterAction, number> = {
  hide: 5,
  collapse: 4,
  dim: 3,
  highlight: 2,
  tag: 1,
};

export interface CompiledFilterRule {
  rule: ScopedFilterRule;
  action: FilterAction;
  matches: (value: string) => boolean;
  /** Non-null if compilation failed (e.g. unsafe or invalid regex). */
  error?: string;
}

export interface FilterDecision {
  /** True if at least one active rule matched. */
  matched: boolean;
  /** Highest-priority action among matching rules, or `'none'` if no rule matched. */
  action: FilterAction | 'none';
  /** Deduplicated labels collected from matching `tag` rules. */
  tags: string[];
  /** Deduplicated labels collected from matching `highlight` rules. */
  highlightLabels: string[];
  /** True if any matching rule has `action === 'highlight'`. */
  highlighted: boolean;
  /** All rules that matched this item, in evaluation order. */
  matchedRules: ScopedFilterRule[];
  /** Human-readable reasons for each matched rule. */
  reasons: string[];
}

// ---------------------------------------------------------------------------
// Safe regex compilation (ReDoS guard)
// ---------------------------------------------------------------------------

/**
 * Reads a `{m,n}` quantifier starting at `pattern[start]` (where `pattern[start] === '{'`).
 * Returns `{ end, repeatsMultiple }` if valid, or `null` if it's a literal `{`.
 */
function parseBraceQuantifier(
  pattern: string,
  start: number,
): { end: number; repeatsMultiple: boolean } | null {
  const rest = pattern.slice(start);
  const match = /^\{(\d+)(?:,(\d*))?\}/.exec(rest);
  if (!match) return null;
  const min = Number(match[1]);
  const hasComma = match[0].includes(',');
  const maxStr = match[2];
  // {0}, {1}, {0,1} do not repeat more than once.
  const repeatsMultiple = hasComma ? maxStr === '' || Number(maxStr) > 1 : min > 1;
  return { end: start + match[0].length - 1, repeatsMultiple };
}

/**
 * Static ReDoS guard for user-supplied regex patterns.
 * Rejects overly long patterns, backreferences, and nested repeating quantifiers
 * (such as `(a+)+`, `(a|aa)+`, `([a-z]+)*`, `(.*a){2,}`).
 */
export function isSafeRegexPattern(pattern: string): boolean {
  if (!pattern || pattern.length > MAX_REGEX_LENGTH) return false;

  interface GroupFrame {
    hasRepeatingQuantifier: boolean;
    hasAlternation: boolean;
  }

  const stack: GroupFrame[] = [{ hasRepeatingQuantifier: false, hasAlternation: false }];
  let inCharClass = false;
  let lastClosedGroup: GroupFrame | null = null;
  let totalQuantifiers = 0;
  let repeatingQuantifiers = 0;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;

    if (ch === '\\') {
      const next = pattern[i + 1];
      if (next === undefined) return false; // trailing backslash
      // Reject numeric backreferences (\1..\9) which can cause exponential backtracking
      if (!inCharClass && next >= '1' && next <= '9') return false;
      lastClosedGroup = null;
      i++; // skip escaped char
      continue;
    }

    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }

    if (ch === '[') {
      inCharClass = true;
      lastClosedGroup = null;
      continue;
    }

    if (ch === '(') {
      stack.push({ hasRepeatingQuantifier: false, hasAlternation: false });
      lastClosedGroup = null;
      continue;
    }

    if (ch === ')') {
      if (stack.length <= 1) return false; // unbalanced
      const closed = stack.pop()!;
      const parent = stack[stack.length - 1]!;
      if (closed.hasRepeatingQuantifier) parent.hasRepeatingQuantifier = true;
      lastClosedGroup = closed;
      continue;
    }

    if (ch === '|') {
      stack[stack.length - 1]!.hasAlternation = true;
      lastClosedGroup = null;
      continue;
    }

    let isRepeating = false;
    let isQuantifier = false;

    if (ch === '+' || ch === '*') {
      isQuantifier = true;
      isRepeating = true;
      // Optional lazy modifier `?`
      if (pattern[i + 1] === '?') i++;
    } else if (ch === '?') {
      isQuantifier = true;
      isRepeating = false;
    } else if (ch === '{') {
      const brace = parseBraceQuantifier(pattern, i);
      if (brace) {
        isQuantifier = true;
        isRepeating = brace.repeatsMultiple;
        i = brace.end;
        if (pattern[i + 1] === '?') i++;
      }
    }

    if (isQuantifier) {
      totalQuantifiers++;
      if (totalQuantifiers > 16) return false;
      if (isRepeating) {
        if (++repeatingQuantifiers > MAX_REPEATING_QUANTIFIERS) return false;
        if (
          lastClosedGroup &&
          (lastClosedGroup.hasRepeatingQuantifier || lastClosedGroup.hasAlternation)
        ) {
          return false;
        }
        stack[stack.length - 1]!.hasRepeatingQuantifier = true;
      }
      lastClosedGroup = null;
    } else {
      lastClosedGroup = null;
    }
  }

  return !inCharClass && stack.length === 1;
}

/**
 * Safely compiles a user regex pattern. Returns `null` if the pattern is invalid or unsafe.
 */
export function compileSafeRegex(pattern: string, caseSensitive = false): RegExp | null {
  if (!isSafeRegexPattern(pattern)) return null;
  try {
    return new RegExp(pattern, caseSensitive ? '' : 'i');
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Glob & string matching helpers
// ---------------------------------------------------------------------------

/** `*` is any run of characters, `?` is any one. Only the last `*` is ever retried. */
function matchesGlob(value: string, glob: string): boolean {
  let v = 0;
  let g = 0;
  let star = -1;
  let starValue = 0;
  while (v < value.length) {
    if (glob[g] === '*') {
      star = g++;
      starValue = v;
    } else if (g < glob.length && (glob[g] === '?' || glob[g] === value[v])) {
      g++;
      v++;
    } else if (star !== -1) {
      g = star + 1;
      v = ++starValue;
    } else {
      return false;
    }
  }
  while (glob[g] === '*') g++;
  return g === glob.length;
}

function buildMatcher(
  mode: FilterMatchMode,
  pattern: string,
  caseSensitive: boolean,
): { matches: (value: string) => boolean; error?: string } {
  if (pattern.length === 0) {
    return { matches: () => false, error: 'Empty pattern' };
  }

  switch (mode) {
    case 'contains': {
      const needle = caseSensitive ? pattern : pattern.toLowerCase();
      return {
        matches: (value) => {
          if (!value) return false;
          const haystack = caseSensitive ? value : value.toLowerCase();
          return haystack.includes(needle);
        },
      };
    }
    case 'exact': {
      const needle = caseSensitive ? pattern : pattern.toLowerCase();
      return {
        matches: (value) => {
          if (!value) return false;
          const haystack = caseSensitive ? value : value.toLowerCase();
          return haystack === needle;
        },
      };
    }
    case 'glob': {
      if (pattern.length > MAX_REGEX_LENGTH) {
        return { matches: () => false, error: 'Glob pattern is too long' };
      }
      const glob = caseSensitive ? pattern : pattern.toLowerCase();
      return {
        matches: (value) =>
          Boolean(value) && matchesGlob(caseSensitive ? value : value.toLowerCase(), glob),
      };
    }
    case 'regex': {
      const re = compileSafeRegex(pattern, caseSensitive);
      if (!re) return { matches: () => false, error: 'Invalid or unsafe regex pattern' };
      return {
        matches: (value) => {
          if (!value) return false;
          const bounded =
            value.length > MAX_REGEX_INPUT_LENGTH ? value.slice(0, MAX_REGEX_INPUT_LENGTH) : value;
          return re.test(bounded);
        },
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Text / HTML extraction helpers
// ---------------------------------------------------------------------------

/** Strips HTML tags and decodes common entities into plain text for matching. */
export function stripHtmlToText(html: string | undefined): string {
  if (!html) return '';
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDomainFromUrl(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function extractUrlsFromHtml(html: string | undefined): string[] {
  if (!html) return [];
  const urls = new Set<string>();
  const hrefRe = /href=["'](https?:\/\/[^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = hrefRe.exec(html)) !== null) {
    if (m[1]) urls.add(m[1]);
  }
  const plainRe = /https?:\/\/[^\s<>"']+/gi;
  while ((m = plainRe.exec(stripHtmlToText(html))) !== null) {
    urls.add(m[0]);
  }
  return [...urls];
}

// ---------------------------------------------------------------------------
// Rule compilation & scope checks
// ---------------------------------------------------------------------------

function normalizeAction(action: FilterAction | undefined): FilterAction {
  if (action && VALID_ACTIONS.has(action)) return action;
  return DEFAULT_FILTER_ACTION;
}

export function isRuleExpired(rule: ScopedFilterRule, now?: EpochMs): boolean {
  return now !== undefined && rule.expiresAt !== undefined && rule.expiresAt <= now;
}

function ruleAppliesToKind(rule: ScopedFilterRule, kind: 'story' | 'comment'): boolean {
  if (rule.scope) {
    if (rule.scope === 'feed' && kind !== 'story') return false;
    if (rule.scope === 'thread' && kind !== 'comment') return false;
  }
  if (rule.appliesTo && rule.appliesTo.length > 0) {
    if (!rule.appliesTo.includes(kind)) return false;
  }
  return true;
}

/** Compiles a single filter rule into a reusable matcher. */
export function compileRule(rule: ScopedFilterRule): CompiledFilterRule {
  const { matches, error } = buildMatcher(rule.mode, rule.pattern, rule.caseSensitive ?? false);
  return {
    rule,
    action: normalizeAction(rule.action),
    matches,
    error,
  };
}

/** Compiles all enabled, non-expired rules for repeated evaluation. */
export function compileRules(
  rules: readonly ScopedFilterRule[],
  now?: EpochMs,
): CompiledFilterRule[] {
  const compiled: CompiledFilterRule[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (isRuleExpired(rule, now)) continue;
    compiled.push(compileRule(rule));
  }
  return compiled;
}

// ---------------------------------------------------------------------------
// Target value resolution
// ---------------------------------------------------------------------------

function storyTargetValues(story: Story, target: FilterTarget): string[] {
  const domain = story.domain ?? extractDomainFromUrl(story.url);
  switch (target) {
    case 'title':
      return [story.title];
    case 'url':
      return story.url ? [story.url] : [];
    case 'domain':
      return domain ? [domain] : [];
    case 'user':
      return story.by ? [story.by] : [];
    case 'text': {
      const text = stripHtmlToText(story.text);
      return text ? [text] : [];
    }
    case 'any': {
      const vals = [story.title];
      if (story.url) vals.push(story.url);
      if (domain) vals.push(domain);
      if (story.by) vals.push(story.by);
      const text = stripHtmlToText(story.text);
      if (text) vals.push(text);
      return vals;
    }
  }
}

function commentTargetValues(comment: Comment, target: FilterTarget): string[] {
  switch (target) {
    case 'title':
      return [];
    case 'user':
      return comment.by ? [comment.by] : [];
    case 'text': {
      const text = stripHtmlToText(comment.html);
      return text ? [text] : [];
    }
    case 'url':
      return extractUrlsFromHtml(comment.html);
    case 'domain':
      return extractUrlsFromHtml(comment.html)
        .map((u) => extractDomainFromUrl(u))
        .filter(Boolean);
    case 'any': {
      const vals: string[] = [];
      if (comment.by) vals.push(comment.by);
      const text = stripHtmlToText(comment.html);
      if (text) vals.push(text);
      for (const u of extractUrlsFromHtml(comment.html)) {
        vals.push(u);
        const d = extractDomainFromUrl(u);
        if (d) vals.push(d);
      }
      return vals;
    }
  }
}

function describeRule(rule: ScopedFilterRule): string {
  if (rule.name?.trim()) return rule.name.trim();
  return `${rule.target} ${rule.mode} "${rule.pattern}"`;
}

function evaluateCompiled(
  compiled: readonly CompiledFilterRule[],
  kind: 'story' | 'comment',
  getValues: (target: FilterTarget) => string[],
  now?: EpochMs,
  feed?: FeedKind,
): FilterDecision {
  const matchedRules: ScopedFilterRule[] = [];
  const reasons: string[] = [];
  const tags = new Set<string>();
  const highlightLabels = new Set<string>();
  let highlighted = false;
  let winningAction: FilterAction | 'none' = 'none';
  let winningPriority = 0;

  for (const entry of compiled) {
    const { rule, action, matches } = entry;
    if (!rule.enabled) continue;
    if (isRuleExpired(rule, now)) continue;
    if (!ruleAppliesToKind(rule, kind)) continue;
    if (feed && rule.feeds && rule.feeds.length > 0 && !rule.feeds.includes(feed)) {
      continue;
    }

    const values = getValues(rule.target);
    if (!values.some((v) => matches(v))) continue;

    matchedRules.push(rule);
    reasons.push(describeRule(rule));

    if (action === 'tag' && rule.label?.trim()) {
      tags.add(rule.label.trim());
    }
    if (action === 'highlight') {
      highlighted = true;
      if (rule.label?.trim()) highlightLabels.add(rule.label.trim());
    }

    const prio = ACTION_PRIORITY[action];
    if (prio > winningPriority) {
      winningPriority = prio;
      winningAction = action;
    }
  }

  return {
    matched: matchedRules.length > 0,
    action: winningAction,
    tags: [...tags],
    highlightLabels: [...highlightLabels],
    highlighted,
    matchedRules,
    reasons,
  };
}

// ---------------------------------------------------------------------------
// Public evaluation functions
// ---------------------------------------------------------------------------

/** Evaluates filter rules against a Story. */
export function evaluateStoryFilters(
  story: Story,
  rules: readonly ScopedFilterRule[] | readonly CompiledFilterRule[],
  now?: EpochMs,
  feed?: FeedKind,
): FilterDecision {
  const compiled = isCompiledArray(rules) ? rules : compileRules(rules, now);
  return evaluateCompiled(
    compiled,
    'story',
    (target) => storyTargetValues(story, target),
    now,
    feed,
  );
}

/** Evaluates filter rules against a Comment. */
export function evaluateCommentFilters(
  comment: Comment,
  rules: readonly ScopedFilterRule[] | readonly CompiledFilterRule[],
  now?: EpochMs,
): FilterDecision {
  const compiled = isCompiledArray(rules) ? rules : compileRules(rules, now);
  return evaluateCompiled(
    compiled,
    'comment',
    (target) => commentTargetValues(comment, target),
    now,
  );
}

function isCompiledArray(
  rules: readonly ScopedFilterRule[] | readonly CompiledFilterRule[],
): rules is readonly CompiledFilterRule[] {
  const first = rules[0];
  return first !== undefined && 'matches' in first && typeof first.matches === 'function';
}

// ---------------------------------------------------------------------------
// Storage CRUD helpers for filter rules
// ---------------------------------------------------------------------------

export async function listFilterRules(services: Pick<Services, 'storage'>): Promise<FilterRule[]> {
  const rules = await services.storage.filters.all();
  return rules.sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveFilterRule(
  services: Pick<Services, 'clock' | 'ids' | 'storage'>,
  input: Omit<FilterRule, 'id' | 'createdAt' | 'action'> & {
    id?: string;
    createdAt?: EpochMs;
    action?: FilterAction;
  },
): Promise<FilterRule> {
  const rule: FilterRule = {
    ...input,
    id: input.id ?? services.ids.next(),
    action: normalizeAction(input.action),
    createdAt: input.createdAt ?? services.clock.now(),
  };
  await services.storage.filters.put(rule);
  return rule;
}

export async function deleteFilterRule(
  services: Pick<Services, 'storage'>,
  id: string,
): Promise<void> {
  await services.storage.filters.delete(id);
}

export async function pruneExpiredRules(
  services: Pick<Services, 'clock' | 'storage'>,
): Promise<number> {
  const now = services.clock.now();
  const rules = await services.storage.filters.all();
  let removed = 0;
  for (const rule of rules) {
    if (isRuleExpired(rule, now)) {
      await services.storage.filters.delete(rule.id);
      removed++;
    }
  }
  return removed;
}
