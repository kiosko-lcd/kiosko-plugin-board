import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError, PluginError } from '@kiosko/sdk';
import { computeBoard } from '../../board.ts';
import { fakeFetch, readDeps, type Seen, NO_GITLAB } from '../../fakes.ts';
import { fixture } from '../../fixtures.ts';
import type { RawBoard } from '../../types.ts';
import type { ProviderOptions } from '../provider.ts';
import { trello } from './index.ts';
import { idTime, parseBoardRef, type TrelloCard } from './parse.ts';

const NOW = Date.parse('2026-11-26T10:00:00Z');
const opts = (o: Partial<ProviderOptions> = {}): ProviderOptions => ({
  provider: 'trello', githubProject: '', githubField: 'Status', githubIterationField: 'Iteration', githubToken: '', githubHost: '', ghBin: 'gh',
  trelloBoard: 'https://trello.com/b/nC8QJJoZ/website-relaunch', trelloKey: 'fakekey123', trelloToken: 'ATTAfaketoken456', linearTeam: '', linearKey: '', ...NO_GITLAB, ...o,
});

const page1 = fixture<TrelloCard[]>('trello-cards-page1.json');

/** Trello's REST API as the fixtures have it, with an ETag on the lists. */
function trelloApi(o: { etag?: boolean } = {}) {
  return fakeFetch((r: Seen) => {
    const u = new URL(r.url);
    const p = u.pathname;
    if (p === '/1/boards/nC8QJJoZ') return { body: fixture('trello-board.json') };
    if (p.endsWith('/lists')) return r.headers['if-none-match'] === '"lists-1"' ? { status: 304 } : { body: fixture('trello-lists.json'), headers: o.etag ? { etag: '"lists-1"' } : ({} as Record<string, string>) };
    if (p.endsWith('/cards/open')) return { body: fixture(u.searchParams.get('before') === page1[2]!.id ? 'trello-cards-page2.json' : 'trello-cards-page1.json') };
    if (p.endsWith('/members')) return { body: fixture('trello-members.json') };
    if (p.endsWith('/actions')) return { body: fixture('trello-actions.json') };
    if (p === '/1/members/me') return { body: fixture('trello-me.json') };
    return { status: 404, body: 'not found' };
  });
}

test('board refs and ids: URL, short link, id; the creation time inside an id', () => {
  assert.equal(parseBoardRef('https://trello.com/b/nC8QJJoZ/website-relaunch'), 'nC8QJJoZ');
  assert.equal(parseBoardRef('nC8QJJoZ'), 'nC8QJJoZ');
  assert.equal(parseBoardRef('6b0c1f2e9a1d4c0012ab34cd'), '6b0c1f2e9a1d4c0012ab34cd');
  assert.equal(parseBoardRef('not a board'), null);
  assert.equal(idTime(page1[0]!.id), Date.parse('2026-11-24T09:00:00Z'));
});

test('trello: lists, two pages of cards (before = the oldest of the first), members, list moves; key and token in a header only', async () => {
  const f = trelloApi();
  const b = (await trello.read(opts(), readDeps(f.fetch, NOW, { pageSize: 3 }))) as RawBoard;
  for (const r of f.seen) {
    assert.equal(r.headers.authorization, 'OAuth oauth_consumer_key="fakekey123", oauth_token="ATTAfaketoken456"');
    assert.ok(!/fakekey|ATTAfake/.test(r.url), `no credentials in ${r.url}`);
  }
  const cardCalls = f.seen.filter((r) => r.url.includes('/cards/open'));
  assert.equal(cardCalls.length, 2);
  assert.ok(cardCalls[0]!.url.includes('limit=3') && !cardCalls[0]!.url.includes('before='));
  assert.ok(cardCalls[1]!.url.includes(`before=${page1[2]!.id}`));
  assert.ok(f.seen.some((r) => r.url.includes('/actions?filter=createCard,updateCard:idList,moveCardToBoard,copyCard,convertToCardFromCheckItem&fields=type,date,data')));

  assert.equal(b.title, 'Website relaunch');
  assert.deepEqual(b.me, ['anagarcia']);
  assert.deepEqual(b.columns.map((c) => [c.name, c.limit]), [['To Do', null], ['Doing', 2], ['Review', null], ['Done', null]], 'in pos order, the closed list left out, softLimit as the limit');
  assert.equal(b.cards.length, 5);
  const by = Object.fromEntries(b.cards.map((c) => [c.title, c]));
  assert.deepEqual(by['Contact form spam filter']!.assignees, ['anagarcia', 'luisp']);
  assert.deepEqual(by['Cookie banner']!.labels, ['Blocked']);
  assert.deepEqual(by['Hero image for the landing page']!.labels, ['green'], 'an unnamed label goes by its colour');
  assert.equal(by['Pricing page copy']!.enteredAt, Date.parse('2026-11-20T08:30:00Z'));
  assert.equal(by['Migrate the blog']!.enteredAt, Date.parse('2026-11-13T15:00:00Z'), 'the newest move into the list it is in');
  assert.equal(by['Hero image for the landing page']!.enteredAt, Date.parse('2026-11-24T09:00:00Z'));
  assert.ok(by['Pricing page copy']!.ref?.startsWith('#'));

  const { data } = computeBoard(b, { people: [], wipLimits: {}, wipAlertExtra: 1, doneColumns: ['done'], staleDays: 5, blockedLabels: ['blocked'], alertWip: false }, NOW, { provider: 'trello', key: trello.key(opts()) });
  const doing = data.columns.find((c) => c.name === 'Doing')!;
  assert.deepEqual([doing.count, doing.limit, doing.level], [3, 2, 'alert'], "Trello's own list limit, one over = red with wipAlertExtra 1");
  assert.deepEqual(data.mine.map((c) => c.title), ['Contact form spam filter', 'Pricing page copy'], 'same column: the most recently moved first');
  assert.deepEqual(data.stuck.map((c) => c.title), ['Cookie banner', 'Migrate the blog', 'Pricing page copy'], 'blocked, then 13 and 6 days; 4 d 22 h is not stale yet');
});

test('trello: "me" is asked once per profile; an ETag comes back as If-None-Match and a 304 keeps the lists', async () => {
  const f = trelloApi({ etag: true });
  const d = readDeps(f.fetch, NOW, { pageSize: 3 });
  const a = (await trello.read(opts(), d)) as RawBoard;
  f.seen.length = 0;
  const b = (await trello.read(opts(), d)) as RawBoard;
  assert.ok(!f.seen.some((r) => r.url.includes('/members/me')));
  assert.equal(f.seen.find((r) => r.url.includes('/lists'))!.headers['if-none-match'], '"lists-1"');
  assert.deepEqual(b.columns, a.columns);
});

test('trello: missing options are unconfigured; 401 and 429 are told apart', async () => {
  const f = trelloApi();
  assert.equal(await trello.read(opts({ trelloToken: '' }), readDeps(f.fetch, NOW)), 'unconfigured');
  assert.equal(await trello.read(opts({ trelloBoard: '' }), readDeps(f.fetch, NOW)), 'unconfigured');
  assert.equal(f.seen.length, 0);
  const bad = fakeFetch(() => ({ status: 401, body: 'invalid token' }));
  await assert.rejects(trello.read(opts(), readDeps(bad.fetch, NOW)), (e: unknown) => e instanceof PluginError && /Trello/.test(e.message));
  const limited = fakeFetch(() => ({ status: 429, body: fixture('trello-rate-limited.json') }));
  // Trello sends no Retry-After: the SDK's client rests the host a minute.
  await assert.rejects(trello.read(opts(), readDeps(limited.fetch, NOW)), (e: unknown) => e instanceof HttpError && e.status === 429 && e.retryAt === NOW + 60_000);
});

test('trello: a full page of actions without a card means it moved before the oldest one read', async () => {
  const f = trelloApi();
  // Page size 3: three actions are a full page; "Migrate the blog" isn't in them.
  const actions = fixture<unknown[]>('trello-actions.json').slice(0, 3);
  const route = async (u: string | URL | Request, i?: RequestInit) => (String(u).includes('/actions') ? new Response(JSON.stringify(actions)) : f.fetch(u, i));
  const b = (await trello.read(opts(), readDeps(route as typeof fetch, NOW, { pageSize: 3 }))) as RawBoard;
  const blog = b.cards.find((c) => c.title === 'Migrate the blog')!;
  assert.equal(blog.enteredAt, Date.parse('2026-11-20T08:30:00Z'), 'the oldest action read: a floor');
});
