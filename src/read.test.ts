/**
 * Rate limits and backoff, with a fake clock and fake APIs: the last good
 * board is served while the provider is resting, nothing is asked until
 * the later of its Retry-After and our doubling wait, and a good read starts
 * over. Plus profiles: each its own client, data and backoff.
 */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { PluginError } from '@kiosko/sdk';
import { DEFAULT_DONE } from './board.ts';
import { fakeFetch, type Route, NO_GITLAB } from './fakes.ts';
import { fixture } from './fixtures.ts';
import { BACKOFF_BASE_MS, BACKOFF_MAX_MS, nextBackoff, readBoard, resetState, type Deps, type Options } from './read.ts';

const T0 = Date.parse('2026-11-26T10:00:00Z');
const MIN = 60_000;

const options = (o: Partial<Options> = {}): Options => ({
  provider: 'github', githubProject: 'octo-org/3', githubField: 'Status', githubIterationField: 'Iteration', githubToken: 'ghp_fake', githubHost: '', ghBin: 'gh',
  trelloBoard: '', trelloKey: '', trelloToken: '', linearTeam: '', linearKey: '', ...NO_GITLAB,
  people: [], wipLimits: {}, wipAlertExtra: 2, doneColumns: DEFAULT_DONE, staleDays: 5, blockedLabels: ['blocked'], alertWip: false, ...o,
});

/** A GitHub that answers one page, or rate-limits while `limited.on`. */
function gitHub(limited: { on: boolean; headers?: Record<string, string> }) {
  return fakeFetch(() => (limited.on ? { status: 429, body: { message: 'rate limited' }, headers: limited.headers ?? {} } : { body: fixture('github-project-page2.json') }));
}

const clock = { now: T0 };
const deps = (f: typeof fetch): Deps => ({ fetch: f, exec: async () => '', now: () => clock.now });

beforeEach(() => {
  resetState();
  clock.now = T0;
});

test('backoff: doubles from 2 min up to an hour, never before the server says', () => {
  let b = { until: 0, strikes: 0 };
  const waits: number[] = [];
  for (let i = 0; i < 8; i++) {
    b = nextBackoff(b, T0, undefined);
    waits.push((b.until - T0) / MIN);
  }
  assert.deepEqual(waits, [2, 4, 8, 16, 32, 60, 60, 60]);
  assert.equal(nextBackoff({ until: 0, strikes: 0 }, T0, T0 + 15 * MIN).until, T0 + 15 * MIN);
  assert.equal(BACKOFF_BASE_MS, 2 * MIN);
  assert.equal(BACKOFF_MAX_MS, 60 * MIN);
});

test('rate-limited: the last board, flagged; nothing asked until it may; a good read starts over', async () => {
  const limited: { on: boolean; headers: Record<string, string> } = { on: false, headers: { 'retry-after': '30' } };
  const f = gitHub(limited);
  const good = await readBoard(options(), deps(f.fetch));
  assert.equal(good.rateLimitedUntil, undefined);

  // Three minutes later GitHub says 30 s; our wait (2 min) is longer.
  limited.on = true;
  clock.now = T0 + 3 * MIN;
  const a = await readBoard(options(), deps(f.fetch));
  assert.equal(a.rateLimitedUntil, T0 + 5 * MIN);
  assert.deepEqual(a.columns, good.columns, 'the last good board');

  // In the meantime: not one request.
  const asked = f.seen.length;
  clock.now = T0 + 4 * MIN;
  const b = await readBoard(options(), deps(f.fetch));
  assert.equal(f.seen.length, asked);
  assert.equal(b.rateLimitedUntil, T0 + 5 * MIN);

  // Limited again: 4 min this time.
  clock.now = T0 + 5 * MIN;
  const c = await readBoard(options(), deps(f.fetch));
  assert.equal(f.seen.length, asked + 1);
  assert.equal(c.rateLimitedUntil, T0 + 9 * MIN);

  // A long Retry-After wins over our wait.
  limited.headers = { 'retry-after': '1800' };
  clock.now = T0 + 9 * MIN;
  const d = await readBoard(options(), deps(f.fetch));
  assert.equal(d.rateLimitedUntil, T0 + 39 * MIN);

  // Back: a fresh board, and the next limit waits 2 min again.
  limited.on = false;
  clock.now = T0 + 40 * MIN;
  const e = await readBoard(options(), deps(f.fetch));
  assert.equal(e.rateLimitedUntil, undefined);
  assert.equal(e.fetchedAt, T0 + 40 * MIN);
  limited.on = true;
  limited.headers = {};
  clock.now = T0 + 43 * MIN;
  assert.equal((await readBoard(options(), deps(f.fetch))).rateLimitedUntil, T0 + 45 * MIN);
});

test('rate-limited before any board: an error that says when, not an empty board', async () => {
  const f = gitHub({ on: true, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(T0 / 1000) + 600) } });
  await assert.rejects(readBoard(options(), deps(f.fetch)), (e: unknown) => e instanceof PluginError && /10:10 UTC/.test(e.message));
});

test('another board in the same profile does not get the last one\'s data while resting', async () => {
  const limited = { on: false };
  const f = gitHub(limited);
  await readBoard(options(), deps(f.fetch));
  limited.on = true;
  clock.now = T0 + 3 * MIN;
  await readBoard(options(), deps(f.fetch));
  await assert.rejects(readBoard(options({ githubProject: 'octo-org/9' }), deps(f.fetch)), /Rate-limited/);
});

test('profiles: one rate-limited keeps its own board and backoff; the other is still read', async () => {
  let workLimited = false;
  const route: Route = (r) => {
    const work = r.headers.authorization === 'Bearer ghp_work';
    if (work && workLimited) return { status: 429, body: {}, headers: { 'retry-after': '600' } };
    const page = fixture('github-project-page2.json');
    page.data.organization.projectV2.title = work ? 'Work board' : 'Home board';
    return { body: page };
  };
  const f = fakeFetch(route);
  const home = options({ githubToken: 'ghp_home' });
  const work = options({ githubToken: 'ghp_work', githubProject: 'acme/1' });
  assert.equal((await readBoard(home, deps(f.fetch))).title, 'Home board');
  assert.equal((await readBoard(work, deps(f.fetch), 'work')).title, 'Work board');

  workLimited = true;
  clock.now = T0 + 3 * MIN;
  const w = await readBoard(work, deps(f.fetch), 'work');
  assert.equal(w.title, 'Work board');
  assert.equal(w.rateLimitedUntil, T0 + 13 * MIN);
  const h = await readBoard(home, deps(f.fetch));
  assert.equal(h.title, 'Home board');
  assert.equal(h.rateLimitedUntil, undefined, 'the default profile is not resting');

  f.seen.length = 0;
  clock.now = T0 + 6 * MIN;
  await readBoard(home, deps(f.fetch));
  await readBoard(work, deps(f.fetch), 'work');
  assert.ok(f.seen.every((r) => r.headers.authorization === 'Bearer ghp_home'), 'only the home profile asked');
});

test('profiles: the same Trello token in two profiles shares no ETag or "me"', async () => {
  const route: Route = (r) => {
    const p = new URL(r.url).pathname;
    if (p.endsWith('/lists')) return r.headers['if-none-match'] === '"l1"' ? { status: 304 } : { body: fixture('trello-lists.json'), headers: { etag: '"l1"' } };
    if (p.endsWith('/cards/open')) return { body: fixture('trello-cards-page2.json') };
    if (p.endsWith('/members')) return { body: fixture('trello-members.json') };
    if (p.endsWith('/actions')) return { body: fixture('trello-actions.json') };
    if (p === '/1/members/me') return { body: fixture('trello-me.json') };
    return { body: fixture('trello-board.json') };
  };
  const f = fakeFetch(route);
  const o = options({ provider: 'trello', trelloBoard: 'nC8QJJoZ', trelloKey: 'k', trelloToken: 't0ken' });
  await readBoard(o, deps(f.fetch), 'a');
  f.seen.length = 0;
  await readBoard(o, deps(f.fetch), 'b');
  assert.ok(f.seen.some((r) => r.url.includes('/members/me')), 'profile b asks who it is');
  assert.equal(f.seen.find((r) => r.url.includes('/lists'))!.headers['if-none-match'], undefined, 'and borrows no ETag');
  f.seen.length = 0;
  await readBoard(o, deps(f.fetch), 'a');
  assert.ok(!f.seen.some((r) => r.url.includes('/members/me')));
  assert.equal(f.seen.find((r) => r.url.includes('/lists'))!.headers['if-none-match'], '"l1"');
});

test('not set up: an unconfigured board, without asking anyone', async () => {
  const f = gitHub({ on: false });
  const d = await readBoard(options({ provider: 'linear' }), deps(f.fetch));
  assert.equal(d.state, 'unconfigured');
  assert.equal(d.provider, 'linear');
  assert.equal(f.seen.length, 0);
});
