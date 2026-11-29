/**
 * GitHub Projects (v2), from its GraphQL API: an organisation's or a user's
 * project, its columns from a single-select field (`Status` unless the user
 * names another), each item's value of it and when it was set (the item's
 * time in its column), assignees and labels of the issue or pull request
 * behind it (or of the draft), and the current iteration of an iteration
 * field. Shapes as documented at docs.github.com/graphql/reference/projects.
 */
import type { RawBoard, RawCard, RawColumn, RawCycle } from '../../types.ts';
import { dateMs } from '../provider.ts';

/** One query for a page of items, the project's fields and the viewer; organisation, user, or both when the URL doesn't say. */
export const QUERY = `query Board($login: String!, $number: Int!, $org: Boolean!, $user: Boolean!, $field: String!, $iteration: String!, $first: Int!, $after: String) {
  viewer { login }
  organization(login: $login) @include(if: $org) { projectV2(number: $number) { ...board } }
  user(login: $login) @include(if: $user) { projectV2(number: $number) { ...board } }
}
fragment board on ProjectV2 {
  title
  url
  columnField: field(name: $field) { __typename ... on ProjectV2SingleSelectField { id name options { id name } } }
  iterationField: field(name: $iteration) { __typename ... on ProjectV2IterationField { id name configuration { iterations { id title startDate duration } } } }
  items(first: $first, after: $after) {
    totalCount
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      isArchived
      updatedAt
      type
      status: fieldValueByName(name: $field) { __typename ... on ProjectV2ItemFieldSingleSelectValue { name optionId updatedAt } }
      sprint: fieldValueByName(name: $iteration) { __typename ... on ProjectV2ItemFieldIterationValue { iterationId title startDate duration } }
      content {
        __typename
        ... on Issue { title number url repository { name } assignees(first: 10) { nodes { login } } labels(first: 20) { nodes { name } } }
        ... on PullRequest { title number url repository { name } assignees(first: 10) { nodes { login } } labels(first: 20) { nodes { name } } }
        ... on DraftIssue { title assignees(first: 10) { nodes { login } } }
      }
    }
  }
}`;

interface Nodes<T> {
  nodes?: (T | null)[] | null;
}

export interface GhItem {
  id: string;
  isArchived?: boolean;
  updatedAt?: string;
  type?: string;
  status?: { __typename?: string; name?: string | null; optionId?: string | null; updatedAt?: string } | null;
  sprint?: { __typename?: string; iterationId?: string; title?: string; startDate?: string; duration?: number } | null;
  content?: {
    __typename?: string;
    title?: string;
    number?: number;
    url?: string;
    repository?: { name?: string };
    assignees?: Nodes<{ login: string }>;
    labels?: Nodes<{ name: string }>;
  } | null;
}

export interface GhProject {
  title: string;
  url?: string;
  columnField?: { __typename?: string; id?: string; name?: string; options?: { id: string; name: string }[] } | null;
  iterationField?: { __typename?: string; configuration?: { iterations?: { id: string; title: string; startDate: string; duration: number }[] } } | null;
  items: { totalCount?: number; pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes?: (GhItem | null)[] | null };
}

export interface GhResponse {
  viewer?: { login: string } | null;
  organization?: { projectV2?: GhProject | null } | null;
  user?: { projectV2?: GhProject | null } | null;
}

/** `https://github.com/orgs/acme/projects/3`, `users/you/3`, `acme/3` → owner, number and kind (both when unsaid). */
export function parseProjectRef(s: string): { login: string; number: number; org: boolean; user: boolean } | null {
  const v = s.trim().replace(/\/+$/, '');
  const url = /(?:^|\/)(orgs|users)\/([\w.-]+)\/projects\/(\d+)(?:\/|$|\?)/.exec(v);
  if (url) return { login: url[2]!, number: Number(url[3]), org: url[1] === 'orgs', user: url[1] === 'users' };
  const short = /^(?:(orgs|users)\/)?([\w.-]+)\/(\d+)$/.exec(v);
  if (short) return { login: short[2]!, number: Number(short[3]), org: short[1] !== 'users', user: short[1] !== 'orgs' };
  return null;
}

/** The project in a response: the organisation's, else the user's. */
export const projectOf = (r: GhResponse): GhProject | null => r.organization?.projectV2 ?? r.user?.projectV2 ?? null;

const list = <T>(n: Nodes<T> | undefined | null): T[] => (n?.nodes ?? []).filter((x): x is T => !!x);

/** The project's columns: the field's options, in their order. Null when the field isn't a single-select one. */
export function parseColumns(p: GhProject): RawColumn[] | null {
  const f = p.columnField;
  if (!f || f.__typename !== 'ProjectV2SingleSelectField' || !f.options) return null;
  return f.options.map((o) => ({ id: o.id, name: o.name }));
}

export function parseItem(it: GhItem): RawCard | null {
  if (!it || it.isArchived) return null;
  const c = it.content ?? {};
  const status = it.status?.__typename === 'ProjectV2ItemFieldSingleSelectValue' ? it.status : null;
  const updatedAt = dateMs(it.updatedAt);
  const ref = c.number !== undefined ? `${c.repository?.name ? `${c.repository.name}` : ''}#${c.number}` : undefined;
  return {
    id: it.id,
    title: (c.title ?? '').trim() || '—',
    ...(ref ? { ref } : {}),
    ...(c.url ? { url: c.url } : {}),
    columnId: status?.optionId ?? '',
    assignees: list(c.assignees).map((a) => a.login),
    labels: list(c.labels).map((l) => l.name),
    // When the field was last set is when the item entered its column; with no value, its last update (a floor).
    enteredAt: dateMs(status?.updatedAt) ?? updatedAt,
    updatedAt,
  };
}

/** The iteration running on `now` (start ≤ now < start + duration days), with the items in it. */
export function currentIteration(p: GhProject, items: GhItem[], now: number): RawCycle | null {
  const f = p.iterationField;
  if (!f || f.__typename !== 'ProjectV2IterationField') return null;
  for (const it of f.configuration?.iterations ?? []) {
    const start = dateMs(it.startDate);
    if (start === null) continue;
    const end = start + it.duration * 86_400_000;
    if (start <= now && now < end) {
      const cardIds = items.filter((x) => !x.isArchived && x.sprint?.iterationId === it.id).map((x) => x.id);
      return { name: it.title, startsAt: start, endsAt: end, cardIds };
    }
  }
  return null;
}

/** Pages put together into the board. */
export function parseProject(pages: GhResponse[], now: number, truncated: boolean): RawBoard | null {
  const first = pages[0] && projectOf(pages[0]);
  if (!first) return null;
  const items = pages.flatMap((r) => (projectOf(r)?.items.nodes ?? []).filter((x): x is GhItem => !!x));
  const columns = parseColumns(first) ?? [];
  const known = new Set(columns.map((c) => c.id));
  const cards = items.map(parseItem).filter((x): x is RawCard => !!x).map((c) => (known.has(c.columnId) ? c : { ...c, columnId: '' }));
  const me = pages[0]?.viewer?.login;
  return {
    title: first.title,
    ...(first.url ? { url: first.url } : {}),
    me: me ? [me] : [],
    columns,
    cards,
    cycle: currentIteration(first, items, now),
    truncated,
  };
}
