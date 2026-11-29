/**
 * A sample board for the gallery, the editor and the tests: a team's sprint
 * on a GitHub project, with one column over its WIP limit, another far over
 * it, cards of yours, two blocked and a few stuck, and the sprint half done.
 */
import { computeBoard, DAY, DEFAULT_DONE, type BoardOptions } from './board.ts';
import type { BoardData, RawBoard, RawCard } from './types.ts';

export const DEMO_OPTIONS: BoardOptions = {
  people: [],
  wipLimits: { 'In progress': '3', Review: '2' },
  wipAlertExtra: 2,
  doneColumns: DEFAULT_DONE,
  staleDays: 5,
  blockedLabels: ['blocked'],
  alertWip: false,
};

const COLUMNS = [
  { id: 'backlog', name: 'Backlog' },
  { id: 'ready', name: 'Ready' },
  { id: 'doing', name: 'In progress' },
  { id: 'review', name: 'Review' },
  { id: 'done', name: 'Done' },
];

/** [column, title, ref, assignees, labels, days in the column] */
const CARDS: [string, string, string, string[], string[], number][] = [
  ['backlog', 'Search invoices by customer email', 'web#512', [], ['feature'], 12],
  ['backlog', 'Cache avatars on the CDN', 'web#498', [], [], 20],
  ['backlog', 'Audit log for admin actions', 'api#233', [], ['security'], 9],
  ['backlog', 'Onboarding email copy', 'web#515', ['ana'], [], 3],
  ['backlog', 'Drop the old v1 endpoints', 'api#219', [], ['tech-debt'], 31],
  ['backlog', 'Keyboard shortcuts in the editor', 'web#520', [], ['feature'], 2],
  ['backlog', 'Monthly usage report', 'api#240', [], [], 6],
  ['ready', 'CSV export of invoices', 'web#501', ['you'], ['feature'], 2],
  ['ready', 'Fix time zones in weekly reports', 'api#228', ['luis'], ['bug'], 4],
  ['ready', 'Rate-limit the public API', 'api#231', [], [], 1],
  ['doing', 'Retry failed webhooks with backoff', 'api#225', ['you'], [], 3],
  ['doing', 'Dark mode for the settings page', 'web#489', ['ana'], ['feature'], 6],
  ['doing', 'Upgrade to Node 24', 'infra#77', ['luis'], ['blocked'], 8],
  ['doing', 'Sign in with passkeys', 'web#476', ['you', 'mei'], [], 1],
  ['review', 'Flaky login end-to-end test', 'web#507', ['mei'], ['bug'], 7],
  ['review', 'Invoice PDF layout', 'web#495', ['you'], [], 2],
  ['review', 'Postgres 17 migration plan', 'infra#71', ['luis'], ['blocked'], 11],
  ['review', 'Webhook signature docs', 'api#226', ['ana'], ['docs'], 1],
  ...Array.from({ length: 12 }, (_, i): [string, string, string, string[], string[], number] => ['done', `Done task ${i + 1}`, `web#${430 + i}`, [i % 3 === 0 ? 'you' : 'ana'], [], 1 + i]),
];

export function demoRaw(now: number): RawBoard {
  const cards: RawCard[] = CARDS.map(([col, title, ref, assignees, labels, days], i) => ({
    id: `item-${i}`,
    title,
    ref,
    columnId: col,
    assignees,
    labels,
    // Half a day more than the whole days, so "5 d" is 5 d all day.
    enteredAt: now - days * DAY - DAY / 2,
    updatedAt: now - Math.min(days, 2) * DAY,
  }));
  const start = now - 6 * DAY;
  return {
    title: 'Acme sprint board',
    url: 'https://github.com/orgs/acme/projects/3',
    me: ['you'],
    columns: COLUMNS,
    cards,
    // The sprint: everything but the backlog.
    cycle: { name: 'Sprint 14', startsAt: start, endsAt: start + 14 * DAY, cardIds: cards.filter((c) => c.columnId !== 'backlog').map((c) => c.id) },
    people: ['ana', 'luis', 'mei', 'you'],
  };
}

export function demoData(now: number): BoardData {
  return computeBoard(demoRaw(now), DEMO_OPTIONS, now, { provider: 'github', key: 'github:github.com/acme/3' }).data;
}
