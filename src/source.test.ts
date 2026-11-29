import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createBaseContext, toJsonSchema, validate } from '@kiosko/sdk';
import { sourceAlerts } from '@kiosko/sdk/testing';
import { computeBoard } from './board.ts';
import { DEMO_OPTIONS, demoData, demoRaw } from './demo.ts';
import { fakeFetch } from './fakes.ts';
import { fixture } from './fixtures.ts';
import { resetState } from './read.ts';
import { boardSource, SOURCE_ID } from './source.ts';
import type { BoardData } from './types.ts';
import { board } from './widget-board.ts';

const NOW = Date.parse('2026-11-26T10:00:00Z');
const tr = { locale: 'en', t: (x: unknown) => (typeof x === 'string' ? x : (x as { en: string }).en) };
const choices = (list: string, d: BoardData) => boardSource.choices![list]!(d, tr as never);

test('source: profiles, a polite interval, background alerts', () => {
  assert.equal(boardSource.profiles, true);
  assert.equal(boardSource.intervalMs, 3 * 60_000);
  assert.equal(boardSource.minIntervalMs, 2 * 60_000);
  assert.equal(boardSource.background, true);
});

test('choices: the real column names (with their counts), labels and people of the board', () => {
  const d = demoData(NOW);
  assert.deepEqual(choices('columns', d), [
    { value: 'Backlog', label: 'Backlog (7)' },
    { value: 'Ready', label: 'Ready (3)' },
    { value: 'In progress', label: 'In progress (4)' },
    { value: 'Review', label: 'Review (4)' },
    { value: 'Done', label: 'Done (12)' },
  ]);
  assert.deepEqual(choices('labels', d).map((c) => c.value), ['blocked', 'bug', 'docs', 'feature', 'security', 'tech-debt']);
  assert.deepEqual(choices('people', d).map((c) => c.value), ['ana', 'luis', 'mei', 'you']);
  // Before any data, and with none: empty lists, no throw.
  assert.deepEqual(choices('columns', undefined as never), []);
});

test('choices: the options ask for them: WIP limits by column, done columns, blocked labels, people, the widget\'s columns', () => {
  const s = toJsonSchema(boardSource.options!) as any;
  assert.deepEqual(s.properties.wipLimits['x-ui'].keyChoices, { source: SOURCE_ID, list: 'columns' });
  assert.deepEqual(s.properties.doneColumns['x-ui'].choices, { source: SOURCE_ID, list: 'columns' });
  assert.deepEqual(s.properties.blockedLabels['x-ui'].choices, { source: SOURCE_ID, list: 'labels' });
  assert.deepEqual(s.properties.people['x-ui'].choices, { source: SOURCE_ID, list: 'people' });
  for (const k of ['githubToken', 'trelloKey', 'trelloToken', 'linearKey']) assert.equal(s.properties[k]['x-ui'].secret, true, k);
  const w = toJsonSchema(board.options!) as any;
  assert.deepEqual(w.properties.hideColumns['x-ui'].choices, { source: SOURCE_ID, list: 'columns' });
});

test('choices: made from the data of the profile the form is for', () => {
  const a = demoData(NOW);
  const raw = demoRaw(NOW);
  raw.columns = [{ id: 'x', name: 'Inbox' }, { id: 'y', name: 'Shipped' }];
  raw.cards = raw.cards.map((c, i) => ({ ...c, columnId: i % 2 ? 'x' : 'y', labels: ['ops'] }));
  const b = computeBoard(raw, DEMO_OPTIONS, NOW, { provider: 'trello', key: 'trello:b' }).data;
  assert.ok(choices('columns', a).every((c) => !['Inbox', 'Shipped'].includes(c.value)));
  assert.deepEqual(choices('columns', b).map((c) => c.value), ['Inbox', 'Shipped']);
  assert.deepEqual(choices('labels', b).map((c) => c.value), ['ops']);
});

test('alerts: off by default; on, one per column over its limit, its id stable while it lasts', () => {
  const d = demoData(NOW);
  assert.deepEqual(sourceAlerts(boardSource, { data: d, options: {}, now: NOW }), []);
  const al = sourceAlerts(boardSource, { data: d, options: { alertWip: true }, now: NOW });
  assert.deepEqual(al.map((a) => a.id), [`wip-github:github.com/acme/3-doing-${NOW}`, `wip-github:github.com/acme/3-review-${NOW}`]);
  assert.equal(al[0]!.level, 'warn');
  assert.equal(al[1]!.title, 'Review 4/2');
  assert.deepEqual(al[1]!.text, { en: 'Over its WIP limit · Acme sprint board', es: 'Por encima de su límite WIP · Acme sprint board', de: 'Über dem WIP-Limit · Acme sprint board', 'zh-Hans': '超出 WIP 上限 · Acme sprint board', 'zh-Hant': '超出 WIP 上限 · Acme sprint board' });
  assert.equal(al[0]!.source, 'GitHub');
  assert.deepEqual(sourceAlerts(boardSource, { data: { ...d, state: 'unconfigured' }, options: { alertWip: true }, now: NOW }), []);
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  resetState();
});

test('read: Kiosko\'s ctx.profile picks the profile; options validated with their defaults', async () => {
  const f = fakeFetch((r) => {
    const page = fixture('github-project-page2.json');
    page.data.organization.projectV2.title = r.headers.authorization === 'Bearer ghp_b' ? 'B' : 'A';
    return { body: page };
  });
  globalThis.fetch = f.fetch;
  const ctx = (token: string, profile?: string) => ({
    ...createBaseContext({ now: NOW, locale: 'en' }),
    options: validate(boardSource.options!, { githubProject: 'octo-org/3', githubToken: token }).value as never,
    signal: new AbortController().signal,
    intervalMs: 180_000,
    timeoutMs: 60_000,
    ...(profile ? { profile } : {}),
  });
  const [a, b] = (await Promise.all([boardSource.read!(ctx('ghp_a')), boardSource.read!(ctx('ghp_b', 'second'))])) as BoardData[];
  assert.equal(a!.title, 'A');
  assert.equal(b!.title, 'B');
  assert.equal(a!.staleDays, 5);
  assert.deepEqual(f.seen.map((r) => r.headers.authorization).sort(), ['Bearer ghp_a', 'Bearer ghp_b']);
});
