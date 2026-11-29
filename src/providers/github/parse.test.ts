import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError, PluginError } from '@kiosko/sdk';
import { computeBoard } from '../../board.ts';
import { fakeFetch, readDeps, NO_GITLAB } from '../../fakes.ts';
import { fixture } from '../../fixtures.ts';
import type { RawBoard } from '../../types.ts';
import type { ProviderOptions } from '../provider.ts';
import { github, graphqlUrl } from './index.ts';
import { parseProjectRef } from './parse.ts';

const NOW = Date.parse('2026-11-26T10:00:00Z');
const opts = (o: Partial<ProviderOptions> = {}): ProviderOptions => ({
  provider: 'github', githubProject: 'https://github.com/orgs/octo-org/projects/3', githubField: 'Status', githubIterationField: 'Iteration',
  githubToken: 'ghp_fake0000', githubHost: '', ghBin: 'gh', trelloBoard: '', trelloKey: '', trelloToken: '', linearTeam: '', linearKey: '', ...NO_GITLAB, ...o,
});

/** GitHub's GraphQL endpoint, paging with `after`. */
const pages = () => fakeFetch((r) => ({ body: fixture(r.body.variables.after === 'Mw' ? 'github-project-page2.json' : 'github-project-page1.json') }));

test('project refs: org and user URLs, owner/number (either), orgs/ and users/ prefixes', () => {
  assert.deepEqual(parseProjectRef('https://github.com/orgs/octo-org/projects/3'), { login: 'octo-org', number: 3, org: true, user: false });
  assert.deepEqual(parseProjectRef('https://github.com/users/octocat/projects/1/views/2'), { login: 'octocat', number: 1, org: false, user: true });
  assert.deepEqual(parseProjectRef('octo-org/3'), { login: 'octo-org', number: 3, org: true, user: true });
  assert.deepEqual(parseProjectRef('users/octocat/1'), { login: 'octocat', number: 1, org: false, user: true });
  assert.equal(parseProjectRef('octo-org'), null);
  assert.equal(graphqlUrl(''), 'https://api.github.com/graphql');
  assert.equal(graphqlUrl('github.acme.com'), 'https://github.acme.com/api/graphql');
});

test('github: two pages of items, columns from Status, no status, archived left out, time in column from the field', async () => {
  const f = pages();
  const b = (await github.read(opts(), readDeps(f.fetch, NOW))) as RawBoard;
  assert.equal(f.seen.length, 2);
  assert.equal(f.seen[0]!.url, 'https://api.github.com/graphql');
  assert.equal(f.seen[0]!.headers.authorization, 'Bearer ghp_fake0000');
  assert.deepEqual(f.seen[0]!.body.variables, { login: 'octo-org', number: 3, org: true, user: false, field: 'Status', iteration: 'Iteration', first: 100, after: null });
  assert.equal(f.seen[1]!.body.variables.after, 'Mw');
  assert.equal(b.title, 'Web platform roadmap');
  assert.deepEqual(b.me, ['octocat']);
  assert.deepEqual(b.columns.map((c) => c.name), ['Todo', 'In Progress', 'In Review', 'Done']);
  assert.equal(b.cards.length, 5, 'the archived one is left out');
  const [webhooks, dark, draft, v1] = b.cards;
  assert.equal(webhooks!.ref, 'web-app#412');
  assert.equal(webhooks!.columnId, '47fc9ee4');
  assert.equal(webhooks!.enteredAt, Date.parse('2026-11-23T09:12:00Z'));
  assert.deepEqual(dark!.assignees, ['hubot', 'octocat']);
  assert.deepEqual(dark!.labels, ['enhancement', 'Blocked']);
  assert.equal(draft!.columnId, '', 'a draft with no status');
  assert.equal(draft!.ref, undefined);
  assert.equal(draft!.enteredAt, Date.parse('2026-11-25T08:15:00Z'), 'no field value: its last update');
  assert.deepEqual(v1!.assignees, []);
  // The iteration running on the 26th: Iteration 7, with three items in it.
  assert.equal(b.cycle?.name, 'Iteration 7');
  assert.equal(b.cycle?.startsAt, Date.parse('2026-11-23T00:00:00Z'));
  assert.equal(b.cycle?.endsAt, Date.parse('2026-12-07T00:00:00Z'));
  assert.equal(b.cycle?.cardIds?.length, 3);

  const { data } = computeBoard(b, { people: [], wipLimits: { 'in progress': '1' }, wipAlertExtra: 2, doneColumns: ['done'], staleDays: 5, blockedLabels: ['blocked'], alertWip: false }, NOW, { provider: 'github', key: github.key(opts()) });
  assert.deepEqual(data.columns.map((c) => [c.name, c.count]), [['', 1], ['Todo', 1], ['In Progress', 1], ['In Review', 1], ['Done', 1]]);
  assert.deepEqual(data.mine.map((c) => c.ref), ['web-app#418', 'web-app#412'], "octocat's, furthest along first, the done one left out");
  assert.deepEqual(data.stuck.map((c) => [c.ref, c.blocked, c.days]), [['web-app#418', true, 8], ['api#77', false, 16]]);
  assert.deepEqual(data.cycle && [data.cycle.done, data.cycle.total], [1, 3]);
  assert.equal(data.key, 'github:github.com/octo-org/3');
});

test('github: owner/number asks as organisation and user; the NOT_FOUND half is fine', async () => {
  const f = fakeFetch(() => ({ body: fixture('github-user-project.json') }));
  const b = (await github.read(opts({ githubProject: 'octocat/1' }), readDeps(f.fetch, NOW))) as RawBoard;
  assert.deepEqual([f.seen[0]!.body.variables.org, f.seen[0]!.body.variables.user], [true, true]);
  assert.equal(b.title, 'My tasks');
  assert.equal(b.cards.length, 1);
});

test('github: no token uses gh auth token for the host; neither: unconfigured, nothing asked', async () => {
  const f = pages();
  const calls: string[][] = [];
  const d = readDeps(f.fetch, NOW, { exec: async (bin, args) => (calls.push([bin, ...args]), 'gho_fromgh\n') });
  await github.read(opts({ githubToken: '', githubHost: 'github.acme.com' }), d);
  assert.deepEqual(calls[0], ['gh', 'auth', 'token', '--hostname', 'github.acme.com']);
  assert.equal(f.seen[0]!.url, 'https://github.acme.com/api/graphql');
  assert.equal(f.seen[0]!.headers.authorization, 'Bearer gho_fromgh');

  const none = fakeFetch(() => ({ body: {} }));
  const r = await github.read(opts({ githubToken: '' }), readDeps(none.fetch, NOW, { exec: async () => { throw new Error('gh: not found'); } }));
  assert.equal(r, 'unconfigured');
  assert.equal(none.seen.length, 0);
  assert.equal(await github.read(opts({ githubProject: '' }), readDeps(none.fetch, NOW)), 'unconfigured');
});

test('github: a token without read:project, bad credentials, a rate limit', async () => {
  const scopes = fakeFetch(() => ({ body: fixture('github-insufficient-scopes.json') }));
  await assert.rejects(github.read(opts(), readDeps(scopes.fetch, NOW)), (e: unknown) => e instanceof PluginError && /read:project/.test(e.message) && /gh auth refresh/.test(e.message));
  const bad = fakeFetch(() => ({ status: 401, body: { message: 'Bad credentials' } }));
  await assert.rejects(github.read(opts(), readDeps(bad.fetch, NOW)), (e: unknown) => e instanceof PluginError && /401/.test(e.message));
  const reset = Math.floor(NOW / 1000) + 900;
  const limited = fakeFetch(() => ({ body: fixture('github-rate-limited.json'), headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } }));
  await assert.rejects(github.read(opts(), readDeps(limited.fetch, NOW)), (e: unknown) => e instanceof HttpError && e.retryAt === reset * 1000);
  const secondary = fakeFetch(() => ({ status: 403, body: { message: 'You have exceeded a secondary rate limit' }, headers: { 'retry-after': '60' } }));
  await assert.rejects(github.read(opts(), readDeps(secondary.fetch, NOW)), (e: unknown) => e instanceof HttpError && e.retryAt === NOW + 60_000);
});

test('github: a field that is not single-select, or a project not found, say so', async () => {
  const noField = fakeFetch(() => {
    const p = fixture('github-project-page2.json');
    p.data.organization.projectV2.columnField = null;
    return { body: p };
  });
  await assert.rejects(github.read(opts({ githubField: 'Priority' }), readDeps(noField.fetch, NOW)), /single-select field "Priority"/);
  const missing = fakeFetch(() => ({ body: { data: { viewer: { login: 'octocat' }, organization: { projectV2: null } } } }));
  await assert.rejects(github.read(opts(), readDeps(missing.fetch, NOW)), /no project octo-org\/3/);
});

test('github: stops after ten pages and says the board is cut', async () => {
  const f = fakeFetch(() => ({ body: fixture('github-project-page1.json') }));
  const b = (await github.read(opts(), readDeps(f.fetch, NOW))) as RawBoard;
  assert.equal(f.seen.length, 10);
  assert.equal(b.truncated, true);
});
