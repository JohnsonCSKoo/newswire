import { describe, expect, it } from 'vitest';
import { createTestServices } from '@core/testing';
import type { SearchDoc } from '@core/types';
import { buildStorySearchDocs, createMiniSearchBackend, stripHtmlToText } from './search';

describe('createMiniSearchBackend', () => {
  const sampleDocs: SearchDoc[] = [
    {
      id: 'story:1',
      kind: 'story',
      storyId: 1,
      title: 'Rust Async Runtime Deep Dive',
      domain: 'rust-lang.org',
      author: 'alice',
      text: 'Building a fast work-stealing executor in Rust.',
      time: 1_700_000_100,
      points: 250,
    },
    {
      id: 'comment:101',
      kind: 'comment',
      storyId: 1,
      author: 'bob',
      text: 'Tokio and async Rust executors handle IO polling nicely.',
      time: 1_700_000_200,
    },
    {
      id: 'story:2',
      kind: 'story',
      storyId: 2,
      title: 'SQLite in the Browser with WebAssembly',
      domain: 'sqlite.org',
      author: 'carol',
      text: 'Running SQLite offline with OPFS and IndexedDB.',
      time: 1_700_000_500,
      points: 80,
    },
    {
      id: 'article:art-2',
      kind: 'article',
      storyId: 2,
      title: 'SQLite WASM Guide',
      domain: 'sqlite.org',
      author: 'carol',
      text: 'Full article text about SQLite persistence and Rust bindings.',
      time: 1_700_000_500,
    },
    {
      id: 'note:2',
      kind: 'note',
      storyId: 2,
      title: 'SQLite in the Browser with WebAssembly',
      domain: 'sqlite.org',
      text: 'Revisit later for offline storage architecture',
      time: 1_700_000_900,
    },
  ];

  it('indexes, searches, upserts, removes, and clears documents', async () => {
    const search = createMiniSearchBackend();
    await search.add(sampleDocs);
    expect(await search.size()).toBe(5);

    const hits = await search.search('Rust');
    expect(hits.length).toBeGreaterThanOrEqual(2);
    // Title match gets boosted above body-only matches
    expect(hits[0]!.id).toBe('story:1');
    expect(hits[0]!.matched).toContain('title');

    // Empty query returns empty array
    expect(await search.search('   ')).toEqual([]);

    // Upsert (replace existing id without throwing)
    await search.add([
      {
        id: 'story:1',
        kind: 'story',
        storyId: 1,
        title: 'Zig Systems Programming',
        domain: 'ziglang.org',
        author: 'alice',
        time: 1_700_000_100,
        points: 300,
      },
    ]);
    expect(await search.size()).toBe(5);
    const zigHits = await search.search('Zig');
    expect(zigHits.map((h) => h.id)).toEqual(['story:1']);

    // Remove
    await search.remove(['story:1', 'nonexistent:99']);
    expect(await search.size()).toBe(4);
    expect(await search.search('Zig')).toEqual([]);

    // Clear
    await search.clear();
    expect(await search.size()).toBe(0);
  });

  it('supports filters: kinds, domain, author, since, until, minPoints, savedOnly, tags, and limit', async () => {
    const services = createTestServices();
    await services.storage.readState.put({
      storyId: 1,
      read: true,
      saved: true,
      tags: ['systems', 'favorite'],
      updatedAt: services.clock.now(),
    });
    await services.storage.readState.put({
      storyId: 2,
      read: false,
      saved: false,
      tags: ['database'],
      updatedAt: services.clock.now(),
    });

    const search = createMiniSearchBackend({ storage: services.storage });
    await search.add(sampleDocs);

    // kinds
    const commentsOnly = await search.search('Rust', { kinds: ['comment'] });
    expect(commentsOnly.map((h) => h.id)).toEqual(['comment:101']);

    // domain (case-insensitive)
    const sqliteDomain = await search.search('Rust', { domain: 'SQLITE.ORG' });
    expect(sqliteDomain.map((h) => h.id)).toEqual(['article:art-2']);

    // author
    const byBob = await search.search('Rust', { author: 'bob' });
    expect(byBob.map((h) => h.id)).toEqual(['comment:101']);

    // since / until
    const windowed = await search.search('Rust', { since: 1_700_000_150, until: 1_700_000_300 });
    expect(windowed.map((h) => h.id)).toEqual(['comment:101']);

    // minPoints (stories only)
    const highPoints = await search.search('Rust', { minPoints: 200 });
    expect(highPoints.map((h) => h.id)).toEqual(['story:1']);
    const tooHigh = await search.search('SQLite', { minPoints: 200 });
    expect(tooHigh).toEqual([]);

    // savedOnly
    const saved = await search.search('Rust', { savedOnly: true });
    expect(saved.every((h) => h.storyId === 1)).toBe(true);
    expect(saved.length).toBe(2);

    // tags
    const tagged = await search.search('SQLite', { tags: ['database'] });
    expect(tagged.length).toBeGreaterThanOrEqual(2);
    expect(tagged.every((h) => h.storyId === 2)).toBe(true);

    // limit
    const limited = await search.search('Rust', undefined, 1);
    expect(limited).toHaveLength(1);
  });

  it('serializes and restores the index via exportIndex / importIndex', async () => {
    const search1 = createMiniSearchBackend();
    await search1.add(sampleDocs);
    const snapshot = await search1.exportIndex();

    const search2 = createMiniSearchBackend();
    expect(await search2.size()).toBe(0);
    await search2.importIndex(snapshot);
    expect(await search2.size()).toBe(5);

    const hits = await search2.search('SQLite');
    expect(hits.length).toBeGreaterThanOrEqual(2);
  });

  it('builds SearchDocs from story, thread, article, and readState while stripping HTML', () => {
    expect(stripHtmlToText('<p>Hello &amp; <b>world</b></p>')).toBe('Hello & world');

    const docs = buildStorySearchDocs({
      story: {
        story: {
          id: 5,
          kind: 'story',
          title: 'Show HN: Fast Search',
          domain: 'example.com',
          by: 'dave',
          time: 1_700_000_000,
          score: 55,
          text: '<p>Ask &amp; answer</p>',
        },
        firstSeenAt: 1,
        lastFetchedAt: 1,
        lastAccessedAt: 1,
        sizeBytes: 100,
      },
      thread: {
        storyId: 5,
        sizeBytes: 100,
        lastAccessedAt: 1,
        thread: {
          story: { id: 5, kind: 'story', title: 'Show HN: Fast Search', time: 1_700_000_000 },
          comments: [
            {
              id: 50,
              storyId: 5,
              parent: 5,
              depth: 0,
              order: 0,
              by: 'eve',
              time: 1_700_000_010,
              html: '<p>Great project!</p>',
            },
            {
              id: 51,
              storyId: 5,
              parent: 5,
              depth: 0,
              order: 1,
              time: 1_700_000_020,
              html: '',
              deleted: true,
            },
          ],
          source: 'algolia',
          fetchedAt: 1,
        },
      },
      readState: {
        storyId: 5,
        read: true,
        note: 'Bookmark this',
        tags: ['search'],
        updatedAt: 1_700_000_050_000,
      },
    });

    expect(docs.map((d) => d.id)).toEqual(['story:5', 'comment:50', 'note:5']);
    expect(docs[0]!.text).toBe('Ask & answer');
    expect(docs[1]!.text).toBe('Great project!');
    expect(docs[2]!.text).toBe('Bookmark this search');
  });
});
