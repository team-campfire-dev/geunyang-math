import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * What a learner reads carries no em dash. They were taken out of every lesson, question and
 * definition on 2026-11-30 (#165), and a model writing new ones puts them back unless something
 * stops it. Old versions kept in the seeds for the record are not read, so only the current lesson,
 * the newest version of each problem set and the newest glossary are checked.
 */
const versionOf = (id: string) => Number(/:v(\d+)$/.exec(id)?.[1] ?? 0);

function stringsIn(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') found.push(value);
  else if (Array.isArray(value)) value.forEach((item) => stringsIn(item, found));
  else if (value && typeof value === 'object') Object.values(value).forEach((item) => stringsIn(item, found));
  return found;
}

type Seed = { lessons?: unknown[]; problemSets?: { problemSetId: string; versionId: string }[] };
const seeds = readdirSync('prisma/seed').filter((name) => name.endsWith('.json'))
  .map((name) => ({ name, seed: JSON.parse(readFileSync(`prisma/seed/${name}`, 'utf8')) as Seed }));

const glossaries = readdirSync('content').filter((name) => /^glossary-v\d+\.json$/.test(name));
const newestGlossary = glossaries.reduce((a, b) => (Number(/\d+/.exec(b)) > Number(/\d+/.exec(a)) ? b : a));

function newestSets(seed: Seed) {
  const newest = new Map<string, { versionId: string }>();
  for (const set of seed.problemSets ?? []) {
    const held = newest.get(set.problemSetId);
    if (!held || versionOf(set.versionId) > versionOf(held.versionId)) newest.set(set.problemSetId, set);
  }
  return [...newest.values()];
}

const withDash = (strings: string[]) => strings.filter((text) => text.includes('—')).map((text) => text.slice(0, 60));

describe('what a learner reads', () => {
  it.each(seeds)('has no em dash in $name', ({ seed }) => {
    expect(withDash(stringsIn([seed.lessons ?? [], newestSets(seed)]))).toEqual([]);
  });

  it('has no em dash in the newest glossary', () => {
    expect(withDash(stringsIn(JSON.parse(readFileSync(`content/${newestGlossary}`, 'utf8'))))).toEqual([]);
  });
});
