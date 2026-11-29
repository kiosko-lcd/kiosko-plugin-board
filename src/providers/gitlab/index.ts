/**
 * GitLab issue boards of a group (its subgroups' projects included, as the
 * group board shows them) or of a project, on gitlab.com or a self-managed
 * host: REST v4 with a `read_api` token (`PRIVATE-TOKEN`) or, with none,
 * glab's (`glab config get token --host <host>`, sent as a Bearer token).
 *
 * A read: the board and its lists, the open issues (100 a page; keyset
 * pagination on a project's, offset on a group's, following `Link:
 * rel="next"` or `X-Next-Page`; up to 10 pages), the count of the recently
 * closed ones (`X-Total` of a one-item page), the current iteration or
 * milestone and its closed count, who the token is (once), and label events
 * for at most `EVENTS_PER_READ` cards a read, kept per issue until it
 * changes (`updated_at`). GETs carry `If-None-Match` when GitLab gave an
 * ETag. A 429 throws with `retryAt` from `Retry-After`, `RateLimit-Reset`
 * or `RateLimit-ResetTime`, for the source's backoff.
 */
import { HttpError, PluginError } from '@kiosko/sdk';
import { L } from '../../i18n.ts';
import type { RawBoard, RawCycle } from '../../types.ts';
import { unauthorized, type BoardProvider, type ProviderOptions, type ReadDeps } from '../provider.ts';
import {
  currentMilestone,
  iterationCycle,
  labelAddedAt,
  listId,
  milestoneCycle,
  parseBoard,
  parseTarget,
  pickBoard,
  place,
  type GlBoard,
  type GlIssue,
  type GlIteration,
  type GlLabelEvent,
  type GlList,
  type GlMilestone,
  type Kind,
  type Placed,
} from './parse.ts';

export const PAGE = 100;
export const MAX_PAGES = 10;
/** Label events fetched in one read at most; the rest wait for the next reads (and show their last update meanwhile). */
export const EVENTS_PER_READ = 25;

export function hostName(host: string): string {
  const h = host.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
  return h || 'gitlab.com';
}

export function apiBase(host: string): string {
  const h = hostName(host);
  return `${/^http:\/\//.test(host.trim()) ? 'http' : 'https'}://${h}/api/v4`;
}

/** The token option (`PRIVATE-TOKEN`), else glab's for the host (`Authorization: Bearer`, it may be an OAuth token); null with neither. */
export async function gitlabAuth(o: ProviderOptions, d: ReadDeps): Promise<Record<string, string> | null> {
  if (o.gitlabToken.trim()) return { 'PRIVATE-TOKEN': o.gitlabToken.trim() };
  const bin = o.glabBin.trim() || 'glab';
  const host = hostName(o.gitlabHost);
  for (const args of [['config', 'get', 'token', '--host', host], ['auth', 'token', '--hostname', host]]) {
    try {
      const t = (await d.exec(bin, args, d.signal)).trim();
      if (t && !/\s/.test(t)) return { Authorization: `Bearer ${t}` };
    } catch {
      /* next way, or none */
    }
  }
  return null;
}

const FIX = L(
  'Check the token in this source (read_api), or run glab auth login.',
  'Revisa el token de esta fuente (read_api) o ejecuta glab auth login.',
  'Prüfe das Token dieser Datenquelle (read_api) oder führe glab auth login aus.',
  '请检查此数据源的令牌（read_api），或运行 glab auth login。',
  '請檢查此資料來源的權杖（read_api），或執行 glab auth login。',
);

/** When a 429 says to come back: `Retry-After` (s), `RateLimit-Reset` (epoch s), `RateLimit-ResetTime` (a date), else a minute. */
export function gitlabRetryAt(h: Headers, now: number): number {
  const ra = Number(h.get('retry-after'));
  if (Number.isFinite(ra) && ra > 0) return now + ra * 1000;
  const reset = Number(h.get('ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) return reset * 1000;
  const at = Date.parse(h.get('ratelimit-resettime') ?? '');
  if (Number.isFinite(at)) return at;
  return now + 60_000;
}

interface Got<T> {
  data: T;
  next: string | null;
  total: number | null;
}

interface Cached {
  etag: string;
  body: string;
  next: string | null;
  total: number | null;
}

/** The next page: `Link: <…>; rel="next"` (offset and keyset), else `X-Next-Page` on the same URL. */
export function nextPage(url: string, link: string | null, xNext: string | null): string | null {
  for (const part of (link ?? '').split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part);
    if (m) return m[1]!;
  }
  if (xNext && /^\d+$/.test(xNext.trim())) {
    const u = new URL(url);
    u.searchParams.set('page', xNext.trim());
    return u.toString();
  }
  return null;
}

function client(d: ReadDeps, auth: Record<string, string>) {
  return async function get<T>(url: string): Promise<Got<T>> {
    const key = `gl-etag ${Object.values(auth)[0]!.slice(-6)} ${url}`;
    const hit = d.memo.get(key) as Cached | undefined;
    const res = await d.fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'kiosko-plugin-board Kiosko (+https://kioskolcd.dev)', ...auth, ...(hit ? { 'If-None-Match': hit.etag } : {}) },
      ...(d.signal ? { signal: d.signal } : {}),
    });
    if (res.status === 304 && hit) return { data: JSON.parse(hit.body) as T, next: hit.next, total: hit.total };
    if (res.status === 429) throw new HttpError(`GitLab: rate-limited (HTTP 429)`, { status: 429, url, retryAt: gitlabRetryAt(res.headers, d.now) });
    if (res.status === 401) throw unauthorized('GitLab', FIX);
    if (!res.ok) throw new HttpError(`GitLab: HTTP ${res.status} for ${new URL(url).pathname}`, { status: res.status, url });
    const body = await res.text();
    const next = nextPage(url, res.headers.get('link'), res.headers.get('x-next-page'));
    const t = Number(res.headers.get('x-total'));
    const total = res.headers.has('x-total') && Number.isFinite(t) ? t : null;
    const etag = res.headers.get('etag');
    if (etag) d.memo.set(key, { etag, body, next, total });
    return { data: JSON.parse(body) as T, next, total };
  };
}

const enc = encodeURIComponent;

/** Whether a path is a group's or a project's: what the options say, else asked (a project first), once. */
async function resolveKind(get: ReturnType<typeof client>, api: string, path: string, want: string, memo: Map<string, unknown>): Promise<{ kind: Kind; id: number; name: string; url?: string }> {
  const key = `gl-kind ${api} ${path} ${want}`;
  const known = memo.get(key) as { kind: Kind; id: number; name: string; url?: string } | undefined;
  if (known) return known;
  const tryOne = async (kind: Kind) => {
    try {
      const r = await get<{ id: number; name: string; name_with_namespace?: string; full_name?: string; web_url?: string }>(`${api}/${kind === 'group' ? 'groups' : 'projects'}/${enc(path)}${kind === 'group' ? '?with_projects=false' : ''}`);
      return { kind, id: r.data.id, name: r.data.full_name ?? r.data.name_with_namespace ?? r.data.name, ...(r.data.web_url ? { url: r.data.web_url } : {}) };
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }
  };
  const found = want === 'group' ? await tryOne('group') : want === 'project' ? await tryOne('project') : ((await tryOne('project')) ?? (await tryOne('group')));
  if (!found) {
    throw new PluginError(
      L(
        `GitLab: no group or project ${path}, or the token can't see it`,
        `GitLab: no hay grupo ni proyecto ${path}, o el token no lo ve`,
        `GitLab: keine Gruppe und kein Projekt ${path}, oder das Token sieht es nicht`,
        `GitLab：找不到群组或项目 ${path}，或令牌无权查看`,
        `GitLab：找不到群組或專案 ${path}，或權杖無權查看`,
      ),
    );
  }
  memo.set(key, found);
  return found;
}

/** Board scope (Premium): the issues the board itself is limited to. */
function scopeParams(b: GlBoard): string {
  const p: string[] = [];
  if (b.milestone?.title) p.push(`milestone=${enc(b.milestone.title)}`);
  if (b.labels?.length) p.push(`labels=${enc(b.labels.map((l) => l.name).join(','))}`);
  if (b.assignee?.username) p.push(`assignee_username=${enc(b.assignee.username)}`);
  return p.length ? `&${p.join('&')}` : '';
}

export const gitlab: BoardProvider = {
  id: 'gitlab',
  name: L('GitLab issue boards', 'Tableros de incidencias de GitLab', 'GitLab-Issue-Boards', 'GitLab 议题看板', 'GitLab 議題看板'),
  hosts: ['gitlab.com'],
  key(o) {
    const t = parseTarget(o.gitlabGroup);
    return t ? `gitlab:${hostName(o.gitlabHost)}/${t.path}#${o.gitlabBoard.trim() || t.board || ''}` : '';
  },
  async read(o, d): Promise<RawBoard | 'unconfigured'> {
    const target = parseTarget(o.gitlabGroup);
    if (!target) return 'unconfigured';
    const auth = await gitlabAuth(o, d);
    if (!auth) return 'unconfigured';
    const api = apiBase(o.gitlabHost);
    const get = client(d, auth);
    const where = await resolveKind(get, api, target.path, o.gitlabKind === 'auto' ? target.kind : o.gitlabKind, d.memo);
    const base = `${api}/${where.kind === 'group' ? 'groups' : 'projects'}/${where.id}`;

    const boards = (await get<GlBoard[]>(`${base}/boards?per_page=100`)).data;
    const board = pickBoard(boards, o.gitlabBoard.trim() || target.board || '');
    if (!board) {
      throw new PluginError(
        boards.length
          ? L(`GitLab: no board "${o.gitlabBoard}" in ${target.path}`, `GitLab: no hay tablero «${o.gitlabBoard}» en ${target.path}`, `GitLab: kein Board „${o.gitlabBoard}“ in ${target.path}`, `GitLab：${target.path} 中没有看板“${o.gitlabBoard}”`, `GitLab：${target.path} 中沒有看板「${o.gitlabBoard}」`)
          : L(`GitLab: ${target.path} has no issue board`, `GitLab: ${target.path} no tiene tablero de incidencias`, `GitLab: ${target.path} hat kein Issue-Board`, `GitLab：${target.path} 没有议题看板`, `GitLab：${target.path} 沒有議題看板`),
      );
    }
    const lists = (await get<GlList[]>(`${base}/boards/${board.id}/lists?per_page=100`)).data;

    // The open issues, every page (keyset on a project, GitLab 18.3 on; older ones page by offset).
    const scope = scopeParams(board);
    const size = d.pageSize ?? PAGE;
    let url: string | null = `${base}/issues?state=opened&per_page=${size}${scope}${where.kind === 'project' ? '&pagination=keyset&order_by=updated_at&sort=desc' : '&order_by=updated_at&sort=desc'}`;
    const issues: GlIssue[] = [];
    let truncated = false;
    for (let page = 0; url; page++) {
      if (page >= MAX_PAGES) {
        truncated = true;
        break;
      }
      const r: Got<GlIssue[]> = await get<GlIssue[]>(url);
      issues.push(...r.data);
      url = r.next;
    }

    const closedDays = Math.max(0, Math.round(o.gitlabClosedDays ?? 14));
    const count = async (q: string): Promise<number> => (await get<unknown[]>(`${base}/issues?${q}&per_page=1${scope}`)).total ?? 0;
    const closedCount = !board.hide_closed_list && closedDays > 0 ? await count(`state=closed&updated_after=${enc(new Date(d.now - closedDays * 86_400_000).toISOString())}`) : 0;

    const meKey = `gl-me ${Object.values(auth)[0]!.slice(-6)} ${api}`;
    let me = d.memo.get(meKey) as string | undefined;
    if (me === undefined) {
      me = (await get<{ username: string }>(`${api}/user`)).data.username;
      d.memo.set(meKey, me);
    }

    const placed = place(issues, lists, board);
    const entered = await timeInColumn(o, d, get, api, placed, lists);
    const cycle = await cycleOf(get, base, where.kind, board, issues, d.now, count);
    return parseBoard(board, lists, placed, {
      kind: where.kind,
      title: `${where.name} · ${board.name}`,
      ...(where.url ? { url: `${where.url}/-/boards/${board.id}` } : {}),
      me,
      closedDays: board.hide_closed_list ? 0 : closedDays,
      closedCount,
      entered,
      cycle,
      truncated,
    });
  },
};

interface EventMemo {
  updatedAt: string;
  /** Label → when it was last added (epoch ms), from the issue's label events. */
  added: Record<string, number | null>;
}

/**
 * When each card entered its label list: the label's last `add` event.
 * Only for cards in a label list that is checked (a WIP limit, or stale
 * days on), at most `EVENTS_PER_READ` fetched a read (the longest unchanged
 * first), and kept per issue while its `updated_at` stays the same (a label
 * change updates it). The rest: none here, so their last update stands in.
 */
async function timeInColumn(o: ProviderOptions, d: ReadDeps, get: ReturnType<typeof client>, api: string, placed: Placed[], lists: GlList[]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  if (o.gitlabTimeInColumn === 'updated') return out;
  const limits = Object.entries(o.wipLimits ?? {}).filter(([, v]) => Number.parseInt(String(v), 10) > 0).map(([k]) => k.trim().toLowerCase());
  const checked = (l: GlList) => (o.staleDays ?? 0) > 0 || (l.max_issue_count ?? 0) > 0 || limits.includes(l.label!.name.toLowerCase()) || limits.includes(listId(l));
  const want = placed.filter((p) => p.primary?.label && checked(p.primary));
  const toFetch: Placed[] = [];
  for (const p of want) {
    const m = d.memo.get(`gl-ev ${p.issue.project_id}/${p.issue.iid}`) as EventMemo | undefined;
    if (m && m.updatedAt === p.issue.updated_at) out.set(String(p.issue.id), m.added[p.primary!.label!.name] ?? null);
    else toFetch.push(p);
  }
  toFetch.sort((a, b) => Date.parse(a.issue.updated_at) - Date.parse(b.issue.updated_at));
  for (const p of toFetch.slice(0, EVENTS_PER_READ)) {
    const events: GlLabelEvent[] = [];
    let url: string | null = `${api}/projects/${p.issue.project_id}/issues/${p.issue.iid}/resource_label_events?per_page=100`;
    for (let page = 0; url && page < 5; page++) {
      const r: Got<GlLabelEvent[]> = await get<GlLabelEvent[]>(url);
      events.push(...r.data);
      url = r.next;
    }
    const added: Record<string, number | null> = {};
    for (const n of new Set(events.flatMap((e) => (e.label ? [e.label.name] : [])))) added[n] = labelAddedAt(events, n);
    d.memo.set(`gl-ev ${p.issue.project_id}/${p.issue.iid}`, { updatedAt: p.issue.updated_at, added });
    out.set(String(p.issue.id), added[p.primary!.label!.name] ?? null);
  }
  return out;
}

/** The current iteration (Premium), else the milestone under way (the board's own scope first): its open issues on the board and its closed count. */
async function cycleOf(get: ReturnType<typeof client>, base: string, kind: Kind, board: GlBoard, issues: GlIssue[], now: number, count: (q: string) => Promise<number>): Promise<RawCycle | null> {
  try {
    const its = (await get<GlIteration[]>(`${base}/iterations?state=current&per_page=5`)).data;
    const it = its[0];
    if (it) {
      const c = iterationCycle(it, now, { open: issues.filter((i) => i.iteration?.id === it.id).length, closed: await count(`state=closed&iteration_id=${it.id}`) });
      if (c) return c;
    }
  } catch (e) {
    // Iterations are Premium: a Free group or project answers 403 or 404.
    if (!(e instanceof HttpError) || (e.status !== 403 && e.status !== 404)) throw e;
  }
  let m: GlMilestone | null = null;
  try {
    const active = (await get<GlMilestone[]>(`${base}/milestones?state=active&per_page=100${kind === 'project' ? '&include_ancestors=true' : ''}`)).data;
    // The board's own milestone (its scope) when it is under way, else the one under way that is due first.
    const scoped = board.milestone ? active.filter((x) => x.id === board.milestone!.id) : [];
    m = currentMilestone(scoped, now) ?? currentMilestone(active, now);
  } catch (e) {
    if (!(e instanceof HttpError) || (e.status !== 403 && e.status !== 404)) throw e;
  }
  if (!m) return null;
  const open = issues.filter((i) => i.milestone?.id === m!.id).length;
  return milestoneCycle(m, now, { open, closed: await count(`state=closed&milestone=${encodeURIComponent(m.title)}`) });
}
