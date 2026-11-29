import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError, PluginError } from '@kiosko/sdk';
import { computeBoard } from '../../board.ts';
import { fakeFetch, readDeps, NO_GITLAB } from '../../fakes.ts';
import { fixture } from '../../fixtures.ts';
import type { RawBoard } from '../../types.ts';
import type { ProviderOptions } from '../provider.ts';
import { API, linear } from './index.ts';
import { parseStates } from './parse.ts';

const NOW = Date.parse('2026-11-26T10:00:00Z');
const opts = (o: Partial<ProviderOptions> = {}): ProviderOptions => ({
  provider: 'linear', githubProject: '', githubField: 'Status', githubIterationField: 'Iteration', githubToken: '', githubHost: '', ghBin: 'gh',
  trelloBoard: '', trelloKey: '', trelloToken: '', linearTeam: 'eng', linearKey: 'lin_api_fake000', ...NO_GITLAB, ...o,
});

/** Linear's GraphQL endpoint: the team, then issues paged with `after`. */
const api = () =>
  fakeFetch((r) => {
    if (/query Team/.test(r.body.query)) return { body: fixture('linear-team.json') };
    return { body: fixture(r.body.variables.after ? 'linear-issues-page2.json' : 'linear-issues-page1.json') };
  });

test('linear: states in workflow order, the finished ones left out', () => {
  const t = fixture('linear-team.json').data.teams.nodes[0];
  assert.deepEqual(parseStates(t.states.nodes).map((s) => s.name), ['Triage', 'Backlog', 'Todo', 'In Progress', 'In Review']);
});

test('linear: the team by key, two pages of open issues, time in state from stateHistory, the active cycle', async () => {
  const f = api();
  const b = (await linear.read(opts(), readDeps(f.fetch, NOW, { pageSize: 2 }))) as RawBoard;
  assert.equal(f.seen.length, 3);
  for (const r of f.seen) {
    assert.equal(r.url, API);
    assert.equal(r.headers.authorization, 'lin_api_fake000', 'the key as it is, no Bearer');
  }
  assert.deepEqual(f.seen[0]!.body.variables, { key: 'eng' });
  assert.deepEqual(f.seen[1]!.body.variables, { team: '5e1f3a2b-7c4d-4e8f-9a0b-1c2d3e4f5a6c', first: 2, after: null });
  assert.equal(f.seen[2]!.body.variables.after, '8b2f0c4e-aaaa-4bbb-8ccc-000000000101');
  assert.match(f.seen[1]!.body.query, /nin: \["completed", "canceled", "duplicate"\]/);

  assert.equal(b.title, 'Engineering');
  assert.equal(b.url, 'https://linear.app/acme/team/ENG/active');
  assert.deepEqual(b.me, ['ana', 'Ana García', 'ana@example.com']);
  assert.deepEqual(b.people, ['ana', 'mei', 'luis']);
  assert.deepEqual(b.cards.map((c) => c.ref), ['ENG-101', 'ENG-102', 'ENG-103', 'ENG-104']);
  const [sync, crash, , onboarding] = b.cards;
  assert.equal(sync!.enteredAt, Date.parse('2026-11-24T09:00:00.000Z'));
  assert.deepEqual(crash!.labels, ['Bug', 'Blocked']);
  assert.equal(onboarding!.enteredAt, Date.parse('2026-11-21T10:00:00.000Z'), 'no state span: its last update');
  assert.deepEqual(b.cycle, { name: 'Cycle 12', startsAt: Date.parse('2026-11-20T00:00:00.000Z'), endsAt: Date.parse('2026-12-04T00:00:00.000Z'), total: 24, done: 10, progress: 0.4125 });

  const { data } = computeBoard(b, { people: [], wipLimits: { 'In Review': '1' }, wipAlertExtra: 2, doneColumns: [], staleDays: 5, blockedLabels: ['blocked'], alertWip: false }, NOW, { provider: 'linear', key: linear.key(opts()) });
  assert.equal(data.key, 'linear:ENG');
  assert.deepEqual(data.columns.map((c) => [c.name, c.count, c.level]), [['Triage', 0, 'none'], ['Backlog', 1, 'none'], ['Todo', 1, 'none'], ['In Progress', 1, 'none'], ['In Review', 1, 'at']]);
  assert.deepEqual(data.mine.map((c) => c.ref), ['ENG-101', 'ENG-104'], "ana's, by her display name");
  assert.deepEqual(data.stuck.map((c) => c.ref), ['ENG-102', 'ENG-103', 'ENG-104'], 'blocked first, then the longest in its state; 5 days to the hour is stale');
  assert.deepEqual(data.cycle, { name: 'Cycle 12', startsAt: Date.parse('2026-11-20T00:00:00.000Z'), endsAt: Date.parse('2026-12-04T00:00:00.000Z'), done: 10, total: 24, progress: 0.4125 });
});

test('linear: no key or team is unconfigured; an unknown team, a bad key and a rate limit say so', async () => {
  const f = api();
  assert.equal(await linear.read(opts({ linearKey: '' }), readDeps(f.fetch, NOW)), 'unconfigured');
  assert.equal(f.seen.length, 0);
  const none = fakeFetch(() => ({ body: { data: { viewer: null, teams: { nodes: [] } } } }));
  await assert.rejects(linear.read(opts({ linearTeam: 'XYZ' }), readDeps(none.fetch, NOW)), /no team with the key XYZ/);
  const auth = fakeFetch(() => ({ status: 400, body: fixture('linear-auth-error.json') }));
  await assert.rejects(linear.read(opts(), readDeps(auth.fetch, NOW)), (e: unknown) => e instanceof PluginError && /Linear: credentials refused/.test(e.message));
  const limited = fakeFetch(() => ({ status: 429, body: fixture('linear-ratelimited.json'), headers: { 'retry-after': '300', 'x-ratelimit-requests-remaining': '0', 'x-ratelimit-requests-reset': String(NOW + 1_800_000) } }));
  await assert.rejects(linear.read(opts(), readDeps(limited.fetch, NOW)), (e: unknown) => e instanceof HttpError && e.retryAt === NOW + 300_000);
  // A RATELIMITED error in a 400 with only the reset header: its reset (epoch ms).
  const body400 = fakeFetch(() => ({ status: 400, body: fixture('linear-ratelimited.json'), headers: { 'x-ratelimit-requests-remaining': '0', 'x-ratelimit-requests-reset': String(NOW + 1_800_000) } }));
  await assert.rejects(linear.read(opts(), readDeps(body400.fetch, NOW)), (e: unknown) => e instanceof HttpError && e.retryAt === NOW + 1_800_000);
});
