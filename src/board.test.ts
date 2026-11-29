import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeBoard, DAY, isBlocked, isMine, isStale, userLimit, wipLevel, type BoardOptions } from './board.ts';
import type { RawBoard } from './types.ts';

const NOW = Date.parse('2026-11-26T10:00:00Z');
const O: BoardOptions = { people: [], wipLimits: {}, wipAlertExtra: 2, doneColumns: ['done'], staleDays: 5, blockedLabels: ['blocked'], alertWip: false };

function raw(counts: Record<string, number>, o: Partial<RawBoard> = {}): RawBoard {
  const columns = Object.keys(counts).map((name) => ({ id: name.toLowerCase().replace(/\s+/g, '-'), name }));
  const cards = columns.flatMap((c) => Array.from({ length: counts[c.name]! }, (_, i) => ({ id: `${c.id}-${i}`, title: `${c.name} ${i}`, columnId: c.id, assignees: [], labels: [], enteredAt: NOW - DAY, updatedAt: NOW })));
  return { title: 'B', me: ['you'], columns, cards, ...o };
}

test('WIP: under, at, over (amber) and far over (red) the limit; 0 extra means amber only', () => {
  assert.equal(wipLevel(2, 3, 2), 'none');
  assert.equal(wipLevel(3, 3, 2), 'at');
  assert.equal(wipLevel(4, 3, 2), 'warn');
  assert.equal(wipLevel(5, 3, 2), 'alert');
  assert.equal(wipLevel(9, 3, 0), 'warn');
  assert.equal(wipLevel(9, null, 2), 'none');
});

test('WIP limits by column name (case aside) or id; 0 or empty removes the provider\'s own', () => {
  assert.equal(userLimit({ id: 'x1', name: 'In Progress' }, { 'in progress': '3' }), 3);
  assert.equal(userLimit({ id: 'x1', name: 'In Progress' }, { x1: ' 4 ' }), 4);
  assert.equal(userLimit({ id: 'x1', name: 'In Progress' }, { 'In Progress': '0' }), null);
  assert.equal(userLimit({ id: 'x1', name: 'In Progress' }, { 'In Progress': 'lots' }), null);
  assert.equal(userLimit({ id: 'x1', name: 'In Progress' }, { Review: '2' }), undefined);

  const r = raw({ Todo: 4, Doing: 3, Review: 5, Done: 9 });
  r.columns[1]!.limit = 2; // Trello's softLimit
  r.columns[2]!.limit = 1;
  const { data } = computeBoard(r, { ...O, wipLimits: { review: '0', done: '3', todo: '4' } }, NOW, { provider: 'trello', key: 'k' });
  assert.deepEqual(data.columns.map((c) => [c.name, c.count, c.limit, c.level]), [
    ['Todo', 4, 4, 'at'],
    ['Doing', 3, 2, 'warn'],
    ['Review', 5, null, 'none'],
    ['Done', 9, null, 'none'],
  ]);
  assert.ok(data.columns[3]!.done, 'a done column has no limit, whatever the map says');
});

test('over the limit: since when, kept from one read to the next while it lasts, new once it comes back', () => {
  const o = { ...O, wipLimits: { Doing: '2' } };
  const a = computeBoard(raw({ Doing: 3 }), o, NOW, { provider: 'github', key: 'k' });
  assert.equal(a.data.columns[0]!.overSince, NOW);
  const b = computeBoard(raw({ Doing: 4 }), o, NOW + 180_000, { provider: 'github', key: 'k', prevOver: a.overSince });
  assert.equal(b.data.columns[0]!.overSince, NOW);
  const c = computeBoard(raw({ Doing: 2 }), o, NOW + 360_000, { provider: 'github', key: 'k', prevOver: b.overSince });
  assert.equal(c.data.columns[0]!.overSince, undefined);
  const d = computeBoard(raw({ Doing: 3 }), o, NOW + 540_000, { provider: 'github', key: 'k', prevOver: c.overSince });
  assert.equal(d.data.columns[0]!.overSince, NOW + 540_000);
});

test('stale: with a fake clock, from exactly staleDays in the column; 0 is off; unknown entry never', () => {
  const entered = Date.parse('2026-11-20T09:00:00Z');
  assert.equal(isStale(entered, entered + 5 * DAY - 1, 5), false);
  assert.equal(isStale(entered, entered + 5 * DAY, 5), true);
  assert.equal(isStale(entered, entered + 50 * DAY, 0), false);
  assert.equal(isStale(null, entered + 50 * DAY, 5), false);

  const r = raw({ Doing: 2, Done: 1 });
  r.cards[0]!.enteredAt = entered;
  r.cards[2]!.enteredAt = entered - 30 * DAY; // done: never stale
  const at = (now: number) => computeBoard(r, O, now, { provider: 'github', key: 'k' }).data;
  assert.deepEqual(at(entered + 4 * DAY).stuck, []);
  const s = at(entered + 6 * DAY + 3_600_000).stuck;
  assert.deepEqual(s.map((c) => [c.title, c.days, c.stale, c.blocked]), [['Doing 0', 6, true, false]]);
});

test('blocked: by a label or a column named like one, case aside; no labels set means none', () => {
  assert.equal(isBlocked({ labels: ['Blocked'] }, 'Doing', ['blocked']), true);
  assert.equal(isBlocked({ labels: ['waiting-on-legal'] }, 'Doing', ['blocked', 'waiting*']), true);
  assert.equal(isBlocked({ labels: [] }, 'Blocked', ['blocked']), true);
  assert.equal(isBlocked({ labels: ['Blocked'] }, 'Doing', []), false);
  const r = raw({ Doing: 2 });
  r.cards[1]!.labels = ['BLOCKED'];
  const { data } = computeBoard(r, O, NOW, { provider: 'github', key: 'k' });
  assert.deepEqual(data.stuck.map((c) => c.title), ['Doing 1']);
});

test('mine: the people patterns when set, else the account itself', () => {
  assert.equal(isMine(['octocat'], [], ['octocat']), true);
  assert.equal(isMine(['OctoCat'], [], ['octocat']), true);
  assert.equal(isMine(['hubot'], [], ['octocat']), false);
  assert.equal(isMine(['hubot'], ['hubot', 'octocat'], ['octocat']), true);
  assert.equal(isMine(['octocat'], ['!octocat'], ['octocat']), false);
  assert.equal(isMine([], [], ['octocat']), false);
});

test('cycle: counted on the board when the provider lists its cards, done columns as done', () => {
  const r = raw({ Doing: 2, Done: 2 }, { cycle: { name: 'Iteration 7', startsAt: NOW - DAY, endsAt: NOW + DAY, cardIds: ['doing-0', 'done-0', 'done-1', 'gone'] } });
  const { data } = computeBoard(r, O, NOW, { provider: 'github', key: 'k' });
  assert.deepEqual(data.cycle && [data.cycle.done, data.cycle.total, data.cycle.progress], [2, 3, 2 / 3]);
});

test('cards with no column (GitHub\'s No Status) make a column of their own, first', () => {
  const r = raw({ Todo: 1 });
  r.cards.push({ id: 'draft', title: 'Draft', columnId: '', assignees: [], labels: [], enteredAt: NOW, updatedAt: NOW });
  const { data } = computeBoard(r, O, NOW, { provider: 'github', key: 'k' });
  assert.deepEqual(data.columns.map((c) => [c.name, c.count]), [['', 1], ['Todo', 1]]);
});
