/**
 * Linear's GraphQL API (api.linear.app/graphql), as its public schema
 * (github.com/linear/linear, packages/sdk/src/schema.graphql) describes it:
 * a team found by its key, its workflow states (the columns), its active
 * cycle, and its open issues with assignee, labels and the span of their
 * current state (`stateHistory(last: 1)`), the time in their column.
 * Completed, canceled and duplicate issues aren't read: the cycle's own
 * counts say how much is done.
 */
import type { RawBoard, RawCard, RawColumn, RawCycle } from '../../types.ts';

export const TEAM_QUERY = `query Team($key: String!) {
  viewer { id name displayName email }
  teams(first: 1, filter: { key: { eqIgnoreCase: $key } }) {
    nodes {
      id
      key
      name
      organization { urlKey }
      states(first: 100) { nodes { id name type position } }
      activeCycle { id number name startsAt endsAt progress issueCountHistory completedIssueCountHistory }
      members(first: 100) { nodes { name displayName } }
    }
  }
}`;

export const ISSUES_QUERY = `query Issues($team: ID!, $first: Int!, $after: String) {
  issues(first: $first, after: $after, filter: { team: { id: { eq: $team } }, state: { type: { nin: ["completed", "canceled", "duplicate"] } } }) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      identifier
      title
      url
      createdAt
      updatedAt
      state { id }
      assignee { name displayName }
      labels(first: 20) { nodes { name } }
      stateHistory(last: 1) { nodes { startedAt stateId } }
    }
  }
}`;

export interface LinState {
  id: string;
  name: string;
  type: string;
  position: number;
}

export interface LinCycle {
  id: string;
  number: number;
  name?: string | null;
  startsAt: string;
  endsAt: string;
  progress?: number | null;
  issueCountHistory?: number[];
  completedIssueCountHistory?: number[];
}

export interface LinTeam {
  id: string;
  key: string;
  name: string;
  organization?: { urlKey?: string } | null;
  states?: { nodes: LinState[] };
  activeCycle?: LinCycle | null;
  members?: { nodes: { name: string; displayName: string }[] };
}

export interface TeamResponse {
  viewer?: { id: string; name: string; displayName: string; email?: string } | null;
  teams: { nodes: LinTeam[] };
}

export interface LinIssue {
  id: string;
  identifier: string;
  title: string;
  url?: string;
  createdAt?: string;
  updatedAt?: string;
  state?: { id: string } | null;
  assignee?: { name: string; displayName: string } | null;
  labels?: { nodes: { name: string }[] };
  stateHistory?: { nodes: { startedAt: string; stateId: string }[] };
}

export interface IssuesResponse {
  issues: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: LinIssue[] };
}

/** Linear's categories, in board order; the first three are where work stands, the rest is over. */
export const TYPE_ORDER = ['triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled', 'duplicate'];
const TERMINAL = new Set(['completed', 'canceled', 'duplicate']);

/** The open workflow states, in Linear's order (by category, then position). */
export function parseStates(states: LinState[]): RawColumn[] {
  const rank = (t: string) => (TYPE_ORDER.indexOf(t) + 1 || TYPE_ORDER.length + 1);
  return [...states]
    .filter((s) => !TERMINAL.has(s.type))
    .sort((a, b) => rank(a.type) - rank(b.type) || a.position - b.position)
    .map((s) => ({ id: s.id, name: s.name }));
}

const ms = (s: string | null | undefined): number | null => {
  const t = s ? Date.parse(s) : NaN;
  return Number.isFinite(t) ? t : null;
};
const last = (a: number[] | undefined): number | undefined => (a && a.length ? a[a.length - 1] : undefined);

export function parseCycle(c: LinCycle | null | undefined): RawCycle | null {
  if (!c) return null;
  const startsAt = ms(c.startsAt);
  const endsAt = ms(c.endsAt);
  if (startsAt === null || endsAt === null) return null;
  // The histories hold one value a day; their last one is now.
  const total = last(c.issueCountHistory);
  const done = last(c.completedIssueCountHistory);
  return {
    name: c.name?.trim() || `Cycle ${c.number}`,
    startsAt,
    endsAt,
    ...(total !== undefined ? { total } : {}),
    ...(done !== undefined ? { done } : {}),
    progress: typeof c.progress === 'number' ? c.progress : null,
  };
}

export function parseIssue(i: LinIssue): RawCard {
  const span = i.stateHistory?.nodes?.[0];
  const updatedAt = ms(i.updatedAt);
  return {
    id: i.id,
    title: i.title.trim() || '—',
    ref: i.identifier,
    ...(i.url ? { url: i.url } : {}),
    columnId: i.state?.id ?? '',
    assignees: i.assignee ? [i.assignee.displayName || i.assignee.name] : [],
    labels: (i.labels?.nodes ?? []).map((l) => l.name),
    // The open span of its state, when it is the state it is in; else its last update (a floor).
    enteredAt: (span && span.stateId === i.state?.id ? ms(span.startedAt) : null) ?? updatedAt ?? ms(i.createdAt),
    updatedAt,
  };
}

export function parseTeam(team: TeamResponse, pages: IssuesResponse[], truncated: boolean): RawBoard | null {
  const t = team.teams.nodes[0];
  if (!t) return null;
  const v = team.viewer;
  return {
    title: t.name,
    ...(t.organization?.urlKey ? { url: `https://linear.app/${t.organization.urlKey}/team/${t.key}/active` } : {}),
    me: v ? [v.displayName, v.name, v.email ?? ''].filter(Boolean) : [],
    columns: parseStates(t.states?.nodes ?? []),
    cards: pages.flatMap((p) => p.issues.nodes).map(parseIssue),
    cycle: parseCycle(t.activeCycle),
    truncated,
    people: (t.members?.nodes ?? []).map((m) => m.displayName || m.name),
  };
}
