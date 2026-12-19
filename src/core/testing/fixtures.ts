// Node-only helpers (tests). Never import from extension runtime code.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../tests/fixtures/', import.meta.url));

/** Read a captured fixture, e.g. readFixture('hn/front.html'). */
export function readFixture(rel: string): string {
  return readFileSync(root + rel, 'utf8');
}

export function readFixtureJson<T = unknown>(rel: string): T {
  return JSON.parse(readFixture(rel)) as T;
}
