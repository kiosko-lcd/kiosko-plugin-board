/**
 * From what a provider read (`RawBoard`) to what the widgets show
 * (`BoardData`), with the user's options: WIP limits and levels, which
 * columns are "done", whose cards are "mine", what is blocked or stale, the
 * cycle's progress. Pure: the clock comes in as `now`.
 */
import { matchFilter } from '@kiosko/sdk';
import type { BoardData, Card, Column, Cycle, ProviderId, RawBoard, RawCard, RawColumn, WipLevel } from './types.ts';

export const DAY = 86_400_000;
/** The lists the source hands over are capped: a panel shows a dozen at most. */
export const MAX_LISTED = 50;

export interface BoardOptions {
  /** Whose cards are "mine": logins, usernames or names, as patterns. Empty: the account's own. */
  people: string[];
  /** Column name (or id) → WIP limit, as text ("3"); "0" or empty: no limit. */
  wipLimits: Record<string, string>;
  /** Red from this many cards over the limit; amber below. 0: always amber. */
  wipAlertExtra: number;
  /** Done columns (patterns): no WIP, never stale, not in Mine. */
  doneColumns: string[];
  /** A card this many days in one column is stale. 0: off. */
  staleDays: number;
  /** Labels (or columns) that mean blocked (patterns). */
  blockedLabels: string[];
  alertWip: boolean;
}

export const DEFAULT_DONE = ['done', 'closed', 'complete*', 'shipped', 'released', 'archived'];

const norm = (s: string) => s.trim().toLowerCase();
const some = (f: string[]) => f.some((p) => p.trim() !== '');

/** The WIP limit the user set for a column (by name or id, case aside); undefined: none set; null: set to "no limit". */
export function userLimit(col: Pick<RawColumn, 'id' | 'name'>, limits: Record<string, string>): number | null | undefined {
  for (const [k, v] of Object.entries(limits ?? {})) {
    if (norm(k) !== norm(col.name) && k.trim() !== col.id) continue;
    const n = Number.parseInt(String(v).trim(), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return undefined;
}

/** Where a count stands against its limit: at it, over it (amber), or `extra` or more over it (red). */
export function wipLevel(count: number, limit: number | null, extra: number): WipLevel {
  if (limit === null || limit <= 0) return 'none';
  if (count < limit) return 'none';
  if (count === limit) return 'at';
  return extra > 0 && count >= limit + extra ? 'alert' : 'warn';
}

export function isDone(col: RawColumn | undefined, doneColumns: string[]): boolean {
  if (!col) return false;
  return !!col.done || (some(doneColumns) && matchFilter(col.name, doneColumns));
}

export function isBlocked(card: Pick<RawCard, 'labels'>, columnName: string, blockedLabels: string[]): boolean {
  if (!some(blockedLabels)) return false;
  return card.labels.some((l) => matchFilter(l, blockedLabels)) || (columnName !== '' && matchFilter(columnName, blockedLabels));
}

/** Whether a card is assigned to one of `people` (patterns), or with none set, to one of `me` (exact, case aside). */
export function isMine(assignees: string[], people: string[], me: string[]): boolean {
  if (some(people)) return assignees.some((a) => matchFilter(a, people));
  const mine = new Set(me.filter(Boolean).map(norm));
  return assignees.some((a) => mine.has(norm(a)));
}

/** Whole days since `t`, null when unknown. */
export const daysSince = (t: number | null, now: number): number | null => (t === null || !Number.isFinite(t) ? null : Math.max(0, Math.floor((now - t) / DAY)));

export const isStale = (enteredAt: number | null, now: number, staleDays: number): boolean => staleDays > 0 && enteredAt !== null && now - enteredAt >= staleDays * DAY;

const NO_STATUS = '';

export interface Computed {
  data: BoardData;
  /** Column id → since when it is over its limit: kept by the source for the next read. */
  overSince: Map<string, number>;
}

/**
 * Works out the board. `prevOver` is what the previous read said about
 * columns over their limit (so an alert keeps its id while it lasts).
 */
export function computeBoard(
  raw: RawBoard,
  o: BoardOptions,
  now: number,
  meta: { provider: ProviderId; key: string; prevOver?: Map<string, number> },
): Computed {
  const byId = new Map(raw.columns.map((c) => [c.id, c]));
  const counts = new Map<string, number>();
  for (const card of raw.cards) for (const id of new Set([card.columnId, ...(card.alsoIn ?? [])])) counts.set(id, (counts.get(id) ?? 0) + 1);

  const raws: RawColumn[] = [...raw.columns];
  // Cards in no column (GitHub's "No Status"), first, as GitHub shows them, when there are any.
  if ((counts.get(NO_STATUS) ?? 0) > 0 && !byId.has(NO_STATUS)) {
    const none = { id: NO_STATUS, name: '' };
    raws.unshift(none);
    byId.set(NO_STATUS, none);
  }
  const overSince = new Map<string, number>();
  const columns: Column[] = raws.map((c) => {
    const done = isDone(c, o.doneColumns);
    const own = userLimit(c, o.wipLimits);
    const limit = done ? null : own === undefined ? (c.limit && c.limit > 0 ? c.limit : null) : own;
    const count = (counts.get(c.id) ?? 0) + (c.count ?? 0);
    const level = wipLevel(count, limit, o.wipAlertExtra);
    const col: Column = { id: c.id, name: c.name, count, limit, level, done, ...(c.builtin ? { builtin: c.builtin } : {}) };
    if (level === 'warn' || level === 'alert') {
      const since = meta.prevOver?.get(c.id) ?? now;
      overSince.set(c.id, since);
      col.overSince = since;
    }
    return col;
  });

  const mine: Card[] = [];
  const stuck: Card[] = [];
  const order = new Map(raws.map((c, i) => [c.id, i]));
  for (const rc of raw.cards) {
    const col = byId.get(rc.columnId);
    if (isDone(col, o.doneColumns)) continue;
    const columnName = col?.name ?? '';
    const names = [columnName, ...(rc.alsoIn ?? []).map((id) => byId.get(id)?.name ?? '')];
    const blocked = isBlocked(rc, '', o.blockedLabels) || names.some((n) => isBlocked({ labels: [] }, n, o.blockedLabels));
    const stale = isStale(rc.enteredAt, now, o.staleDays);
    const card: Card = {
      id: rc.id,
      title: rc.title,
      ...(rc.ref ? { ref: rc.ref } : {}),
      column: columnName,
      ...(col?.builtin ? { columnBuiltin: col.builtin } : {}),
      assignees: rc.assignees,
      days: daysSince(rc.enteredAt, now),
      enteredAt: rc.enteredAt,
      ...(rc.approx ? { approx: true } : {}),
      blocked,
      stale,
    };
    if (isMine(rc.assignees, o.people, raw.me)) mine.push(card);
    if (blocked || stale) stuck.push(card);
  }
  // Mine: furthest along the board first (closest to done), then the most recently moved.
  const colOf = new Map(raw.cards.map((r) => [r.id, r.columnId]));
  const pos = (c: Card) => order.get(colOf.get(c.id) ?? '') ?? 0;
  mine.sort((a, b) => pos(b) - pos(a) || (b.enteredAt ?? 0) - (a.enteredAt ?? 0));
  // Stuck: blocked first, then the longest in its column.
  stuck.sort((a, b) => Number(b.blocked) - Number(a.blocked) || (a.enteredAt ?? Infinity) - (b.enteredAt ?? Infinity));

  const people = some(o.people) ? o.people.filter((p) => p.trim()) : raw.me.filter(Boolean).slice(0, 1);
  const knownPeople = [...new Set([...(raw.people ?? []), ...raw.cards.flatMap((c) => c.assignees)])].sort((a, b) => a.localeCompare(b));
  const knownLabels = [...new Set(raw.cards.flatMap((c) => c.labels))].sort((a, b) => a.localeCompare(b));

  return {
    overSince,
    data: {
      state: 'ok',
      provider: meta.provider,
      title: raw.title,
      ...(raw.url ? { url: raw.url } : {}),
      key: meta.key,
      columns,
      mine: mine.slice(0, MAX_LISTED),
      stuck: stuck.slice(0, MAX_LISTED),
      mineTotal: mine.length,
      stuckTotal: stuck.length,
      cards: raw.cards.length,
      cycle: cycleOf(raw, o),
      truncated: !!raw.truncated,
      people,
      knownPeople,
      knownLabels,
      staleDays: o.staleDays,
      ...(raw.timeInColumn ? { timeInColumn: raw.timeInColumn } : {}),
      fetchedAt: now,
    },
  };
}

/** The cycle's done and total: the provider's own counts, or the cards in it counted on the board. */
export function cycleOf(raw: RawBoard, o: Pick<BoardOptions, 'doneColumns'>): Cycle | null {
  const c = raw.cycle;
  if (!c) return null;
  let done = c.done ?? 0;
  let total = c.total ?? 0;
  if (c.cardIds) {
    const ids = new Set(c.cardIds);
    const byId = new Map(raw.columns.map((x) => [x.id, x]));
    const inIt = raw.cards.filter((x) => ids.has(x.id));
    total = inIt.length;
    done = inIt.filter((x) => isDone(byId.get(x.columnId), o.doneColumns)).length;
  }
  const progress = c.progress ?? (total > 0 ? done / total : null);
  return { name: c.name, startsAt: c.startsAt, endsAt: c.endsAt, done, total, progress: progress === null ? null : Math.max(0, Math.min(1, progress)) };
}
