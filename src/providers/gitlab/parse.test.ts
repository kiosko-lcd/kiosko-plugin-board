import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError, PluginError } from '@kiosko/sdk';
import { computeBoard, DEFAULT_DONE } from '../../board.ts';
import { fakeFetch, NO_GITLAB, readDeps, type Route, type Seen } from '../../fakes.ts';
import { fixture } from '../../fixtures.ts';
import { readBoard, resetState, type Options } from '../../read.ts';
import type { RawBoard } from '../../types.ts';
import type { ProviderOptions } from '../provider.ts';
import { apiBase, gitlab, gitlabRetryAt, nextPage } from './index.ts';
import { inList, issueRef, labelAddedAt, parseTarget, pickBoard, place, type GlBoard, type GlIssue, type GlList } from './parse.ts';

const NOW = Date.parse('2026-11-26T10:00:00Z');
const DAY = 86_400_000;
const opts = (o: Partial<ProviderOptions> = {}): ProviderOptions => ({
  provider: 'gitlab', githubProject: '', githubField: 'Status', githubIterationField: 'Iteration', githubToken: '', githubHost: '', ghBin: 'gh',
  trelloBoard: '', trelloKey: '', trelloToken: '', linearTeam: '', linearKey: '',
  ...NO_GITLAB, gitlabGroup: 'acme', gitlabToken: 'glpat-fake0000', staleDays: 5, wipLimits: {}, ...o,
});

const lists = fixture<GlList[]>('gitlab-group-lists.json');
const boards = fixture<GlBoard[]>('gitlab-group-boards.json');
const issues = [...fixture<GlIssue[]>('gitlab-group-issues-page1.json'), ...fixture<GlIssue[]>('gitlab-group-issues-page2.json')];

interface FakeGitLab {
  /** Issue updated_at to change, by iid. */
  updated?: Record<number, string>;
  /** ETag on the lists. */
  etag?: boolean;
  /** Paging by X-Next-Page only, without Link (an older or proxied GitLab). */
  noLink?: boolean;
  /** Answer only this token (either header). */
  token?: string;
  /** A Free group: no iterations. */
  free?: boolean;
  /** The path is a project. */
  project?: boolean;
}

/** GitLab's REST API v4 as the fixtures have it, for any host. */
function gitLabApi(f: FakeGitLab = {}) {
  return fakeFetch((r: Seen): ReturnType<Route> => {
    const u = new URL(r.url);
    const p = u.pathname.replace(/^\/api\/v4/, '');
    const q = u.searchParams;
    const tok = r.headers['private-token'] ?? r.headers.authorization?.replace(/^Bearer /, '');
    if (f.token && tok !== f.token) return { status: 401, body: fixture('gitlab-401.json') };
    const base = `${u.origin}/api/v4`;
    if (p === '/user') return { body: fixture('gitlab-user.json') };
    if (p === '/projects/acme') return { status: 404, body: fixture('gitlab-404.json') };
    if (p === '/groups/acme') return { body: fixture('gitlab-group.json') };
    if (p === '/projects/acme%2Fplatform%2Fweb' || p === '/projects/acme/platform/web') return { body: fixture('gitlab-project.json') };
    const scope = f.project ? '/projects/812' : '/groups/4711';
    if (p === `${scope}/boards`) return { body: f.project ? boards.map((b) => ({ ...b, group: undefined, project: { id: 812, path_with_namespace: 'acme/platform/web' } })) : boards };
    if (p === `${scope}/boards/301/lists`) return r.headers['if-none-match'] === 'W/"lists-1"' ? { status: 304 } : { body: lists, headers: f.etag ? { etag: 'W/"lists-1"' } : {} };
    if (p === `${scope}/iterations`) return f.free ? { status: 403, body: { message: '403 Forbidden' } } : { body: fixture('gitlab-iterations-current.json') };
    if (p === `${scope}/milestones`) return { body: fixture('gitlab-milestones-active.json') };
    if (p === `${scope}/issues` && q.get('state') === 'closed') {
      const total = q.get('iteration_id') === '77' ? '4' : q.get('milestone') === 'Release 3.2' ? '2' : '5';
      return { body: [], headers: { 'x-total': total, 'x-page': '1', 'x-per-page': '1' } };
    }
    if (p === `${scope}/issues`) {
      const second = q.get('page') === '2' || q.get('cursor') === 'eyJpZCI6IjkwMDAzIn0';
      const page = (second ? issues.slice(3) : issues.slice(0, 3)).map((i) => (f.updated?.[i.iid] ? { ...i, updated_at: f.updated[i.iid]! } : i));
      if (second) return { body: page, headers: { 'x-page': '2', 'x-next-page': '' } };
      const next = new URL(r.url);
      if (f.project) next.searchParams.set('cursor', 'eyJpZCI6IjkwMDAzIn0');
      else next.searchParams.set('page', '2');
      return { body: page, headers: { 'x-page': '1', 'x-next-page': f.project ? '' : '2', ...(f.noLink ? {} : { link: `<${next}>; rel="next", <${base}${p}?page=1>; rel="first"` }) } };
    }
    const ev = /^\/projects\/(\d+)\/issues\/(\d+)\/resource_label_events$/.exec(p);
    if (ev) {
      try {
        return { body: fixture(`gitlab-label-events-${ev[2]}.json`) };
      } catch {
        return { body: [] };
      }
    }
    return { status: 404, body: { message: '404 Not Found' } };
  });
}

test('targets: group and project paths, board addresses with their id', () => {
  assert.deepEqual(parseTarget('acme'), { kind: 'auto', path: 'acme' });
  assert.deepEqual(parseTarget('https://gitlab.com/groups/acme/platform/-/boards/301'), { kind: 'group', path: 'acme/platform', board: '301' });
  assert.deepEqual(parseTarget('https://gitlab.example.com/acme/platform/web/-/boards'), { kind: 'auto', path: 'acme/platform/web' });
  assert.equal(parseTarget(''), null);
  assert.equal(pickBoard(boards, '')!.name, 'Development');
  assert.equal(pickBoard(boards, '302')!.name, 'Ops');
  assert.equal(pickBoard(boards, 'ops')!.id, 302);
  assert.equal(pickBoard(boards, 'Nope'), null);
  assert.equal(apiBase(''), 'https://gitlab.com/api/v4');
  assert.equal(apiBase('gitlab.example.com'), 'https://gitlab.example.com/api/v4');
  assert.equal(apiBase('http://127.0.0.1:37883'), 'http://127.0.0.1:37883/api/v4');
});

test('membership: label lists by label, milestone lists by milestone; two list labels, in both lists; none, in Open; status lists left out', () => {
  const placed = place(issues, lists, boards[0]!);
  const where = Object.fromEntries(placed.map((p) => [p.issue.iid, [p.primary?.id ?? 'open', ...p.others.map((l) => l.id)]]));
  assert.deepEqual(where, { 41: [12], 42: [13, 12], 17: [11], 18: [12], 43: ['open'], 44: [14] });
  assert.equal(inList(lists[4]!, issues[0]!), false, 'a status list holds nothing the REST API can tell');
  // With Open hidden, an issue in no list is not on the board at all.
  assert.equal(place(issues, lists, { ...boards[0]!, hide_backlog_list: true }).length, 5);
  assert.equal(issueRef(issues[0]!, 'group'), 'web#41');
  assert.equal(issueRef(issues[0]!, 'project'), '#41');
});

test('label events: the last time the label was added', () => {
  const ev = fixture('gitlab-label-events-41.json');
  assert.equal(labelAddedAt(ev, 'Doing'), Date.parse('2026-11-20T08:00:00.000Z'));
  assert.equal(labelAddedAt(ev, 'To Do'), Date.parse('2026-11-12T09:00:00.000Z'));
  assert.equal(labelAddedAt(ev, 'Review'), null);
});

test('gitlab: a group board, two pages, Open and Closed, max_issue_count as the limit, label-event times, the current iteration', async () => {
  const f = gitLabApi();
  const b = (await gitlab.read(opts(), readDeps(f.fetch, NOW, { pageSize: 3 }))) as RawBoard;
  for (const r of f.seen) assert.equal(r.headers['private-token'], 'glpat-fake0000');
  const issueCalls = f.seen.filter((r) => /\/groups\/4711\/issues\?state=opened/.test(r.url));
  assert.equal(issueCalls.length, 2);
  assert.ok(issueCalls[0]!.url.includes('per_page=3') && issueCalls[1]!.url.includes('page=2'));
  assert.ok(!f.seen.some((r) => r.url.includes('pagination=keyset')), 'groups page by offset');

  assert.equal(b.title, 'Acme · Development');
  assert.equal(b.url, 'https://gitlab.com/groups/acme/-/boards/301');
  assert.deepEqual(b.me, ['ana.garcia']);
  assert.deepEqual(b.columns.map((c) => [c.name, c.limit ?? null, c.builtin ?? null]), [
    ['Open', null, 'open'], ['To Do', null, null], ['Doing', 3, null], ['Review', 2, null], ['Release 3.2', null, null], ['Closed', null, 'closed'],
  ]);
  assert.equal(b.columns.at(-1)!.count, 5, 'issues closed in the last 14 days, counted by X-Total');
  assert.ok(f.seen.some((r) => /state=closed&updated_after=2026-11-12T10%3A00%3A00.000Z&per_page=1/.test(r.url)));

  const by = Object.fromEntries(b.cards.map((c) => [c.ref, c]));
  assert.equal(by['web#42']!.columnId, 'list-13');
  assert.deepEqual(by['web#42']!.alsoIn, ['list-12']);
  assert.equal(by['web#41']!.enteredAt, Date.parse('2026-11-20T08:00:00.000Z'));
  assert.equal(by['web#41']!.approx, undefined);
  assert.equal(by['web#42']!.enteredAt, Date.parse('2026-11-17T14:30:00.000Z'), 'when the label of the list it shows in was added');
  assert.equal(by['web#43']!.approx, true, 'Open: its last update');
  assert.equal(by['web#44']!.approx, true, 'a milestone list: its last update');
  assert.equal(b.timeInColumn, 'mixed');
  assert.equal(f.seen.filter((r) => r.url.includes('resource_label_events')).length, 4, 'only the cards in label lists');
  assert.deepEqual(b.cycle, { name: 'Iteration 14', startsAt: Date.parse('2026-11-23T00:00:00Z'), endsAt: Date.parse('2026-12-07T00:00:00Z'), done: 4, total: 7 });

  const { data } = computeBoard(b, { people: [], wipLimits: {}, wipAlertExtra: 2, doneColumns: DEFAULT_DONE, staleDays: 5, blockedLabels: ['blocked'], alertWip: false }, NOW, { provider: 'gitlab', key: gitlab.key(opts()) });
  assert.deepEqual(data.columns.map((c) => [c.name, c.count, c.level]), [['Open', 1, 'none'], ['To Do', 1, 'none'], ['Doing', 3, 'at'], ['Review', 1, 'none'], ['Release 3.2', 1, 'none'], ['Closed', 5, 'none']]);
  assert.ok(data.columns.at(-1)!.done);
  assert.deepEqual(data.mine.map((c) => c.ref), ['web#41', 'api#18', 'web#43'], "ana.garcia's (the token's user): Doing, the latest into it first, then Open");
  assert.deepEqual(data.stuck.map((c) => [c.ref, c.blocked, c.days, !!c.approx]), [['api#18', true, 21, false], ['api#17', false, 23, false], ['web#43', false, 16, true], ['web#42', false, 8, false], ['web#41', false, 6, false], ['web#44', false, 6, true]]);
  assert.equal(data.timeInColumn, 'mixed');
  // Override the list's own limit, as with Trello: Doing at 2 → over.
  const o2 = computeBoard(b, { people: [], wipLimits: { doing: '2', review: '0' }, wipAlertExtra: 2, doneColumns: DEFAULT_DONE, staleDays: 5, blockedLabels: ['blocked'], alertWip: false }, NOW, { provider: 'gitlab', key: 'k' }).data;
  assert.deepEqual(o2.columns.filter((c) => ['Doing', 'Review'].includes(c.name)).map((c) => [c.limit, c.level]), [[2, 'warn'], [null, 'none']]);
});

test('gitlab: label events are kept per issue until it changes; only the changed one is asked again', async () => {
  const d = readDeps(gitLabApi().fetch, NOW);
  await gitlab.read(opts(), d);
  const changed = gitLabApi({ updated: { 41: '2026-11-26T09:00:00.000Z' } });
  await gitlab.read(opts(), { ...d, fetch: changed.fetch });
  const ev = changed.seen.filter((r) => r.url.includes('resource_label_events'));
  assert.deepEqual(ev.map((r) => new URL(r.url).pathname), ['/api/v4/projects/812/issues/41/resource_label_events']);
  assert.ok(!changed.seen.some((r) => r.url.endsWith('/user')), 'who the token is: asked once');
});

test('gitlab: with stale days off and no limits, no label events; or never, by choice', async () => {
  const f = gitLabApi();
  const b = (await gitlab.read(opts({ gitlabTimeInColumn: 'updated' }), readDeps(f.fetch, NOW))) as RawBoard;
  assert.equal(f.seen.filter((r) => r.url.includes('resource_label_events')).length, 0);
  assert.equal(b.timeInColumn, 'approx');
  const g = gitLabApi();
  await gitlab.read(opts({ staleDays: 0 }), readDeps(g.fetch, NOW));
  // Doing and Review have limits (max_issue_count): their cards only.
  assert.deepEqual(g.seen.filter((r) => r.url.includes('resource_label_events')).map((r) => /issues\/(\d+)/.exec(r.url)![1]).sort(), ['18', '41', '42']);
});

test('gitlab: a project board pages by keyset; refs without the project; Free tier: the milestone under way', async () => {
  const f = gitLabApi({ project: true, free: true });
  const b = (await gitlab.read(opts({ gitlabGroup: 'https://gitlab.com/acme/platform/web/-/boards/301' }), readDeps(f.fetch, NOW, { pageSize: 3 }))) as RawBoard;
  const calls = f.seen.filter((r) => /\/projects\/812\/issues\?state=opened/.test(r.url));
  assert.ok(calls[0]!.url.includes('pagination=keyset&order_by=updated_at&sort=desc'));
  assert.ok(calls[1]!.url.includes('cursor=eyJpZCI6IjkwMDAzIn0'));
  assert.equal(b.cards.length, 6);
  assert.ok(b.cards.every((c) => /^#\d+$/.test(c.ref!)));
  assert.deepEqual(b.cycle, { name: 'Release 3.2', startsAt: Date.parse('2026-11-16T00:00:00Z'), endsAt: Date.parse('2026-12-06T00:00:00Z'), done: 2, total: 3 });
  assert.ok(f.seen.some((r) => r.url.includes('/projects/812/milestones?state=active&per_page=100&include_ancestors=true')));
});

test('gitlab: X-Next-Page alone pages too; an ETag comes back as If-None-Match', async () => {
  const f = gitLabApi({ noLink: true, etag: true });
  const d = readDeps(f.fetch, NOW, { pageSize: 3 });
  const a = (await gitlab.read(opts(), d)) as RawBoard;
  assert.equal(a.cards.length, 6);
  f.seen.length = 0;
  const b = (await gitlab.read(opts(), d)) as RawBoard;
  assert.equal(f.seen.find((r) => r.url.includes('/lists'))!.headers['if-none-match'], 'W/"lists-1"');
  assert.deepEqual(b.columns, a.columns);
  assert.equal(nextPage('https://h/api/v4/x?page=1', null, '3'), 'https://h/api/v4/x?page=3');
  assert.equal(nextPage('https://h/api/v4/x', null, ''), null);
});

test('gitlab: no token uses glab\'s for the host (Bearer); without glab, unconfigured and nothing asked', async () => {
  const f = gitLabApi({ token: 'glab-oauth-fake' });
  const runs: string[][] = [];
  const d = readDeps(f.fetch, NOW, { exec: async (bin, args) => (runs.push([bin, ...args]), args[0] === 'config' ? 'glab-oauth-fake\n' : '') });
  await gitlab.read(opts({ gitlabToken: '', gitlabHost: 'gitlab.example.com' }), d);
  assert.deepEqual(runs[0], ['glab', 'config', 'get', 'token', '--host', 'gitlab.example.com']);
  assert.ok(f.seen.every((r) => r.headers.authorization === 'Bearer glab-oauth-fake' && r.url.startsWith('https://gitlab.example.com/api/v4/')));

  // `config get` prints nothing: `auth token` is tried next.
  const second: string[][] = [];
  const g = gitLabApi({ token: 'from-auth-token' });
  await gitlab.read(opts({ gitlabToken: '' }), readDeps(g.fetch, NOW, { exec: async (bin, args) => (second.push(args), args[0] === 'auth' ? 'from-auth-token' : '') }));
  assert.deepEqual(second.map((a) => a.slice(0, 2)), [['config', 'get'], ['auth', 'token']]);

  const none = gitLabApi();
  const r = await gitlab.read(opts({ gitlabToken: '' }), readDeps(none.fetch, NOW, { exec: async () => { throw new Error('glab: not found'); } }));
  assert.equal(r, 'unconfigured');
  assert.equal(none.seen.length, 0);
  assert.equal(await gitlab.read(opts({ gitlabGroup: '' }), readDeps(none.fetch, NOW)), 'unconfigured');
});

test('gitlab: bad token, unknown path, unknown board, a rate limit', async () => {
  await assert.rejects(gitlab.read(opts(), readDeps(gitLabApi({ token: 'other' }).fetch, NOW)), (e: unknown) => e instanceof PluginError && /GitLab: credentials refused/.test(e.message));
  await assert.rejects(gitlab.read(opts({ gitlabGroup: 'nope/nothing' }), readDeps(gitLabApi().fetch, NOW)), /no group or project nope\/nothing/);
  await assert.rejects(gitlab.read(opts({ gitlabBoard: 'Marketing' }), readDeps(gitLabApi().fetch, NOW)), /no board "Marketing" in acme/);
  const limited = fakeFetch(() => ({ status: 429, body: fixture('gitlab-429.json'), headers: { 'ratelimit-reset': String(NOW / 1000 + 300), 'ratelimit-limit': '2000', 'ratelimit-remaining': '0' } }));
  await assert.rejects(gitlab.read(opts(), readDeps(limited.fetch, NOW)), (e: unknown) => e instanceof HttpError && e.status === 429 && e.retryAt === NOW + 300_000);
  const h = (o: Record<string, string>) => new Headers(o);
  assert.equal(gitlabRetryAt(h({ 'retry-after': '60', 'ratelimit-reset': String(NOW / 1000 + 300) }), NOW), NOW + 60_000, 'Retry-After first');
  assert.equal(gitlabRetryAt(h({ 'ratelimit-resettime': 'Thu, 26 Nov 2026 10:10:00 GMT' }), NOW), NOW + 600_000);
  assert.equal(gitlabRetryAt(h({}), NOW), NOW + 60_000);
});

const options = (o: Partial<Options> = {}): Options =>
  ({ ...opts(), people: [], wipLimits: {}, wipAlertExtra: 2, doneColumns: DEFAULT_DONE, staleDays: 5, blockedLabels: ['blocked'], alertWip: false, ...o }) as Options;

test('backoff: a 429 rests the profile until Retry-After, the last board meanwhile', async () => {
  resetState();
  let limited = false;
  const ok = gitLabApi();
  const route = (async (u: string | URL | Request, i?: RequestInit) => (limited ? new Response('{"message":"Retry later"}', { status: 429, headers: { 'retry-after': '900' } }) : ok.fetch(u, i))) as typeof fetch;
  let now = NOW;
  const deps = { fetch: route, exec: async () => '', now: () => now };
  const a = await readBoard(options(), deps);
  limited = true;
  now += 3 * 60_000;
  const b = await readBoard(options(), deps);
  assert.equal(b.rateLimitedUntil, now + 900_000);
  assert.deepEqual(b.columns, a.columns);
  resetState();
});

test('profiles: gitlab.com and a company host side by side, each its token, "me", ETags and label-event cache', async () => {
  resetState();
  const com = gitLabApi({ token: 'glpat-com', etag: true });
  const corp = gitLabApi({ token: 'glpat-corp', etag: true });
  const route = (async (u: string | URL | Request, i?: RequestInit) => (String(u).startsWith('https://gitlab.com/') ? com.fetch(u, i) : corp.fetch(u, i))) as typeof fetch;
  const deps = { fetch: route, exec: async () => '', now: () => NOW };
  const a = await readBoard(options({ gitlabToken: 'glpat-com' }), deps);
  const b = await readBoard(options({ gitlabToken: 'glpat-corp', gitlabHost: 'gitlab.corp.example' }), deps, 'corp');
  assert.ok(a.key.startsWith('gitlab:gitlab.com/') && b.key.startsWith('gitlab:gitlab.corp.example/'));
  assert.ok(com.seen.every((r) => r.headers['private-token'] === 'glpat-com'));
  assert.ok(corp.seen.every((r) => r.headers['private-token'] === 'glpat-corp' && r.url.startsWith('https://gitlab.corp.example/')));
  assert.ok(corp.seen.some((r) => r.url.endsWith('/user')), 'the second profile asks who it is');
  assert.equal(corp.seen.filter((r) => r.url.includes('resource_label_events')).length, 4, 'and fetches its own label events');
  assert.equal(corp.seen.find((r) => r.url.includes('/lists'))!.headers['if-none-match'], undefined, 'borrowing no ETag');
  resetState();
});
