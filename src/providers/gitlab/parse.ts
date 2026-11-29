/**
 * GitLab issue boards, from the REST API (v4), as documented at
 * docs.gitlab.com/api/boards, /api/group_boards, /api/issues,
 * /api/resource_label_events, /api/group_iterations and /api/milestones:
 *
 * - A board's lists: label lists, and on Premium milestone, assignee and
 *   iteration lists (status lists are left out: the REST issues carry no
 *   status). Plus GitLab's own two, which the lists endpoint leaves out:
 *   **Open**, "all open issues that do not belong to one of the other
 *   lists", first, and **Closed**, "all closed issues", last (here only the
 *   recently closed, counted), each unless the board hides it.
 * - Membership, as the board shows it: an issue is in every label list whose
 *   label it carries ("an issue can exist in multiple lists if it has more
 *   than one label"), every milestone, assignee and iteration list it
 *   matches, and in Open only when it is in none of them. The card goes to
 *   the furthest list along and is counted in the others too.
 * - A list's WIP limit: its `max_issue_count` (Premium; 0 is none).
 * - Time in a label list: when that label was last added, from the issue's
 *   label events; else its last update, marked approximate.
 */
import type { RawBoard, RawCard, RawColumn, RawCycle } from '../../types.ts';

export interface GlUser {
  id?: number;
  username: string;
  name?: string;
}

export interface GlList {
  id: number;
  label?: { id?: number; name: string; color?: string; description?: string | null } | null;
  position?: number;
  max_issue_count?: number;
  max_issue_weight?: number;
  limit_metric?: string | null;
  milestone?: { id: number; title: string } | null;
  assignee?: GlUser | null;
  iteration?: { id: number; title?: string; start_date?: string; due_date?: string } | null;
  status?: { id: number; name: string } | null;
}

export interface GlBoard {
  id: number;
  name: string;
  hide_backlog_list?: boolean;
  hide_closed_list?: boolean;
  project?: { id: number; path_with_namespace?: string; web_url?: string } | null;
  group?: { id: number; name?: string; web_url?: string } | null;
  milestone?: { id: number; title: string } | null;
  assignee?: GlUser | null;
  labels?: { name: string }[] | null;
  lists?: GlList[];
}

export interface GlIssue {
  id: number;
  iid: number;
  project_id: number;
  title: string;
  state: string;
  labels: string[];
  assignees?: GlUser[];
  milestone?: { id: number; title: string } | null;
  iteration?: { id: number; title?: string } | null;
  updated_at: string;
  web_url?: string;
  references?: { short?: string; relative?: string; full?: string };
}

export interface GlLabelEvent {
  id: number;
  created_at: string;
  resource_type?: string;
  resource_id?: number;
  label: { id?: number; name: string } | null;
  action: 'add' | 'remove';
}

export interface GlIteration {
  id: number;
  title?: string | null;
  sequence?: number;
  start_date: string;
  due_date: string;
  web_url?: string;
}

export interface GlMilestone {
  id: number;
  title: string;
  state?: string;
  start_date?: string | null;
  due_date?: string | null;
  expired?: boolean;
}

export type Kind = 'group' | 'project';

export interface Target {
  kind: Kind | 'auto';
  /** `acme`, `acme/platform`, `acme/platform/web`. */
  path: string;
  /** A board id from the URL, if it had one. */
  board?: string;
}

/**
 * `https://gitlab.com/groups/acme/-/boards/123`, `https://gitlab.com/acme/web/-/boards`,
 * `acme/platform` → the path, group or project when the URL says, and the board.
 */
export function parseTarget(s: string): Target | null {
  let v = s.trim().replace(/^https?:\/\/[^/]+\//, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (!v) return null;
  let kind: Target['kind'] = 'auto';
  if (v.startsWith('groups/')) {
    kind = 'group';
    v = v.slice('groups/'.length);
  }
  let board: string | undefined;
  const dash = v.indexOf('/-/');
  if (dash >= 0) {
    const rest = v.slice(dash + 3);
    v = v.slice(0, dash);
    const m = /^boards(?:\/(\d+))?/.exec(rest);
    if (m?.[1]) board = m[1];
  }
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(v)) return null;
  return { kind, path: v, ...(board ? { board } : {}) };
}

/** The board asked for: by id, else by name (case aside), else the first. */
export function pickBoard(boards: GlBoard[], want: string): GlBoard | null {
  const w = want.trim();
  if (!w) return boards[0] ?? null;
  return boards.find((b) => String(b.id) === w) ?? boards.find((b) => b.name.trim().toLowerCase() === w.toLowerCase()) ?? null;
}

export const OPEN_ID = 'open';
export const CLOSED_ID = 'closed';
export const listId = (l: GlList): string => `list-${l.id}`;

/** What a list holds, in words a person reads: the label, milestone, assignee or iteration. Null for a list this plugin can't fill (status lists). */
export function listName(l: GlList): string | null {
  if (l.label) return l.label.name;
  if (l.milestone) return l.milestone.title;
  if (l.assignee) return l.assignee.username;
  if (l.iteration) return l.iteration.title || `#${l.iteration.id}`;
  return null;
}

/** Whether an issue belongs in a list, as the board decides. */
export function inList(l: GlList, i: GlIssue): boolean {
  if (l.label) return i.labels.includes(l.label.name);
  if (l.milestone) return i.milestone?.id === l.milestone.id;
  if (l.assignee) return (i.assignees ?? []).some((a) => a.username === l.assignee!.username);
  if (l.iteration) return i.iteration?.id === l.iteration.id;
  return false;
}

/** The lists the plugin shows, in board order. */
export const usableLists = (lists: GlList[]): GlList[] => [...lists].filter((l) => listName(l) !== null).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

export function parseColumns(board: GlBoard, lists: GlList[], o: { closedDays: number; closedCount: number }): RawColumn[] {
  const cols: RawColumn[] = [];
  if (!board.hide_backlog_list) cols.push({ id: OPEN_ID, name: 'Open', builtin: 'open' });
  for (const l of usableLists(lists)) cols.push({ id: listId(l), name: listName(l)!, limit: l.max_issue_count && l.max_issue_count > 0 ? l.max_issue_count : null });
  if (!board.hide_closed_list && o.closedDays > 0) cols.push({ id: CLOSED_ID, name: 'Closed', builtin: 'closed', done: true, count: o.closedCount });
  return cols;
}

/** `acme/platform/web#12` → `web#12` on a group board; `#12` on a project's. */
export function issueRef(i: GlIssue, kind: Kind): string {
  if (kind === 'project') return i.references?.short ?? `#${i.iid}`;
  const full = i.references?.full ?? '';
  const m = /([^/]+)#(\d+)$/.exec(full);
  return m ? `${m[1]}#${m[2]}` : `#${i.iid}`;
}

/** When `label` was last added to the issue, from its label events (newest add wins); null if never. */
export function labelAddedAt(events: GlLabelEvent[], label: string): number | null {
  let best: number | null = null;
  for (const e of events) {
    if (e.action !== 'add' || e.label?.name !== label) continue;
    const t = Date.parse(e.created_at);
    if (Number.isFinite(t) && (best === null || t > best)) best = t;
  }
  return best;
}

export interface Placed {
  issue: GlIssue;
  /** The list the card goes to (furthest along), and the others it is in. */
  primary: GlList | null;
  others: GlList[];
}

/** Where each open issue sits on the board. Issues in no list and with Open hidden are left out, as the board leaves them. */
export function place(issues: GlIssue[], lists: GlList[], board: GlBoard): Placed[] {
  const ordered = usableLists(lists);
  const out: Placed[] = [];
  for (const issue of issues) {
    const hits = ordered.filter((l) => inList(l, issue));
    if (!hits.length && board.hide_backlog_list) continue;
    out.push({ issue, primary: hits[hits.length - 1] ?? null, others: hits.slice(0, -1) });
  }
  return out;
}

export function parseCard(p: Placed, kind: Kind, entered: number | null): RawCard {
  const i = p.issue;
  const updatedAt = Date.parse(i.updated_at);
  const upd = Number.isFinite(updatedAt) ? updatedAt : null;
  return {
    id: String(i.id),
    title: i.title.trim() || '—',
    ref: issueRef(i, kind),
    ...(i.web_url ? { url: i.web_url } : {}),
    columnId: p.primary ? listId(p.primary) : OPEN_ID,
    ...(p.others.length ? { alsoIn: p.others.map(listId) } : {}),
    assignees: (i.assignees ?? []).map((a) => a.username),
    labels: i.labels,
    // From the label events when known; else the last update, which is never before it entered (a floor of the time in it).
    enteredAt: entered ?? upd,
    ...(entered === null ? { approx: true } : {}),
    updatedAt: upd,
  };
}

/** Calendar date → its midnight UTC. */
const day = (s: string | null | undefined): number | null => {
  const t = s ? Date.parse(`${s.slice(0, 10)}T00:00:00Z`) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** The iteration running on `now`: from the start date to the end of the due date. */
export function iterationCycle(it: GlIteration | undefined, now: number, counts: { open: number; closed: number }): RawCycle | null {
  const start = day(it?.start_date);
  const due = day(it?.due_date);
  if (!it || start === null || due === null || now < start || now >= due + 86_400_000) return null;
  return { name: it.title?.trim() || `Iteration ${it.sequence ?? it.id}`, startsAt: start, endsAt: due + 86_400_000, done: counts.closed, total: counts.open + counts.closed };
}

/** The milestone under way on `now` (started and not past due), the soonest due first. */
export function currentMilestone(ms: GlMilestone[], now: number): GlMilestone | null {
  const live = ms.filter((m) => {
    const s = day(m.start_date);
    const d = day(m.due_date);
    return (m.state ?? 'active') === 'active' && d !== null && (s === null || s <= now) && now < d + 86_400_000;
  });
  live.sort((a, b) => day(a.due_date)! - day(b.due_date)!);
  return live[0] ?? null;
}

export function milestoneCycle(m: GlMilestone, now: number, counts: { open: number; closed: number }): RawCycle {
  const due = day(m.due_date);
  return { name: m.title, startsAt: day(m.start_date) ?? now, endsAt: due === null ? now : due + 86_400_000, done: counts.closed, total: counts.open + counts.closed };
}

export function parseBoard(
  board: GlBoard,
  lists: GlList[],
  placed: Placed[],
  o: { kind: Kind; title: string; url?: string; me: string | null; closedDays: number; closedCount: number; entered: Map<string, number | null>; cycle: RawCycle | null; truncated: boolean },
): RawBoard {
  const cards = placed.map((p) => parseCard(p, o.kind, o.entered.get(String(p.issue.id)) ?? null));
  const labelled = cards.filter((c) => c.columnId !== OPEN_ID);
  const exact = labelled.filter((c) => !c.approx).length;
  return {
    title: o.title,
    ...(o.url ? { url: o.url } : {}),
    me: o.me ? [o.me] : [],
    columns: parseColumns(board, lists, o),
    cards,
    cycle: o.cycle,
    truncated: o.truncated,
    people: [...new Set(placed.flatMap((p) => (p.issue.assignees ?? []).map((a) => a.username)).concat(lists.flatMap((l) => (l.assignee ? [l.assignee.username] : []))))],
    timeInColumn: exact === 0 ? 'approx' : exact === labelled.length && cards.length === labelled.length ? 'exact' : 'mixed',
  };
}
