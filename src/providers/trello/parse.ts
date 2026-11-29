/**
 * Trello's REST API (api.trello.com/1), as documented at
 * developer.atlassian.com/cloud/trello/rest: a board's open lists (with the
 * list's own WIP `softLimit`), its open cards (members, labels), its
 * members, and the actions that put a card in a list, for the time it has
 * been there. Ids are Mongo-style: their first 8 hex digits are the
 * creation time in seconds, which is also how `before` pages.
 */
import type { RawBoard, RawCard, RawColumn } from '../../types.ts';

export interface TrelloList {
  id: string;
  name: string;
  closed?: boolean;
  pos?: number;
  softLimit?: string | number | null;
}

export interface TrelloLabel {
  id: string;
  name: string;
  color: string | null;
}

export interface TrelloCard {
  id: string;
  name: string;
  idList: string;
  idMembers?: string[];
  labels?: TrelloLabel[];
  dateLastActivity?: string;
  shortUrl?: string;
  idShort?: number;
  closed?: boolean;
}

export interface TrelloMember {
  id: string;
  username: string;
  fullName?: string;
}

export interface TrelloAction {
  id: string;
  type: string;
  date: string;
  data?: {
    card?: { id: string; idList?: string };
    list?: { id: string };
    listAfter?: { id: string };
    listBefore?: { id: string };
  };
}

/** The action types that put a card in a list, for `filter=`. */
export const LIST_ACTIONS = ['createCard', 'updateCard:idList', 'moveCardToBoard', 'copyCard', 'convertToCardFromCheckItem'];

/** `https://trello.com/b/nC8QJJoZ/my-board` → `nC8QJJoZ`; an id or short link as it is. */
export function parseBoardRef(s: string): string | null {
  const v = s.trim();
  const url = /trello\.com\/b\/([A-Za-z0-9]+)/.exec(v);
  if (url) return url[1]!;
  return /^[A-Za-z0-9]{8,24}$/.test(v) ? v : null;
}

/** A Trello id's creation time (its first 8 hex digits are seconds). */
export const idTime = (id: string): number | null => {
  const s = Number.parseInt(id.slice(0, 8), 16);
  return /^[0-9a-f]{24}$/i.test(id) && Number.isFinite(s) ? s * 1000 : null;
};

export function parseLists(lists: TrelloList[]): RawColumn[] {
  return [...lists]
    .filter((l) => !l.closed)
    .sort((a, b) => (a.pos ?? 0) - (b.pos ?? 0))
    .map((l) => {
      const n = Number(l.softLimit);
      return { id: l.id, name: l.name, limit: Number.isFinite(n) && n > 0 ? n : null };
    });
}

/**
 * When each card entered its current list: the newest action that put it
 * there. Actions come newest first; `full` says the page was full, so a card
 * with none in it moved there before the oldest one read (a floor: that date).
 */
export function entryTimes(cards: TrelloCard[], actions: TrelloAction[], full: boolean): Map<string, number | null> {
  const into = new Map<string, number>();
  for (const a of actions) {
    const card = a.data?.card?.id;
    if (!card) continue;
    const list = a.type === 'updateCard' ? a.data?.listAfter?.id : (a.data?.list?.id ?? a.data?.card?.idList);
    const at = Date.parse(a.date);
    if (!list || !Number.isFinite(at)) continue;
    // Keep the newest action per card and list; it counts only if that list is where the card is now.
    if (!into.has(`${card} ${list}`)) into.set(`${card} ${list}`, at);
  }
  const oldest = actions.length ? Math.min(...actions.map((a) => Date.parse(a.date)).filter(Number.isFinite)) : null;
  const out = new Map<string, number | null>();
  for (const c of cards) {
    const seen = into.get(`${c.id} ${c.idList}`);
    if (seen !== undefined) out.set(c.id, seen);
    else if (full && oldest !== null) out.set(c.id, Math.max(oldest, idTime(c.id) ?? oldest));
    else out.set(c.id, idTime(c.id));
  }
  return out;
}

export function parseCard(c: TrelloCard, members: Map<string, TrelloMember>, enteredAt: number | null): RawCard {
  const updatedAt = c.dateLastActivity ? Date.parse(c.dateLastActivity) : NaN;
  return {
    id: c.id,
    title: c.name.trim() || '—',
    ...(c.idShort !== undefined ? { ref: `#${c.idShort}` } : {}),
    ...(c.shortUrl ? { url: c.shortUrl } : {}),
    columnId: c.idList,
    assignees: (c.idMembers ?? []).map((id) => members.get(id)?.username ?? id),
    // Unnamed labels go by their colour, as Trello shows them.
    labels: (c.labels ?? []).map((l) => l.name || l.color || '').filter(Boolean),
    enteredAt,
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : null,
  };
}

export function parseBoard(
  board: { name: string; url?: string },
  lists: TrelloList[],
  cards: TrelloCard[],
  members: TrelloMember[],
  actions: TrelloAction[],
  o: { me: TrelloMember | null; actionsFull: boolean; truncated: boolean },
): RawBoard {
  const byId = new Map(members.map((m) => [m.id, m]));
  const columns = parseLists(lists);
  const open = new Set(columns.map((c) => c.id));
  const live = cards.filter((c) => !c.closed && open.has(c.idList));
  const entered = entryTimes(live, actions, o.actionsFull);
  return {
    title: board.name,
    ...(board.url ? { url: board.url } : {}),
    me: o.me ? [o.me.username] : [],
    columns,
    cards: live.map((c) => parseCard(c, byId, entered.get(c.id) ?? null)),
    cycle: null,
    truncated: o.truncated,
    people: members.map((m) => m.username),
  };
}
