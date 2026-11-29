/**
 * A board provider: where one kind of board comes from. The source, its
 * backoff and profiles, and every widget work with any of them; a new one
 * (Jira, Azure Boards…) is a module here, listed in
 * `providers/index.ts`, with its options added to the source.
 */
import { HttpError, PluginError, retryAtOf, type HttpClient, type Localized } from '@kiosko/sdk';
import type { RawBoard } from '../types.ts';

/** The source's options, as every provider sees them (each reads its own). */
export interface ProviderOptions {
  provider: string;
  /** GitHub: the project's URL (`https://github.com/orgs/acme/projects/3`) or `owner/3`. */
  githubProject: string;
  /** GitHub: the single-select field the columns come from. */
  githubField: string;
  /** GitHub: the iteration field, for the sprint. */
  githubIterationField: string;
  githubToken: string;
  /** GitHub Enterprise Server host; empty: github.com. */
  githubHost: string;
  /** The gh command, for its login when there is no token. */
  ghBin: string;
  /** Trello: the board's URL or id. */
  trelloBoard: string;
  trelloKey: string;
  trelloToken: string;
  /** Linear: the team's key (`ENG`). */
  linearTeam: string;
  linearKey: string;
  /** GitLab: the group (`acme`, `acme/platform`) or project (`acme/platform/web`), or a board’s address. */
  gitlabGroup: string;
  /** GitLab: `auto` (a project if there is one by that path, else a group), `group` or `project`. */
  gitlabKind: 'auto' | 'group' | 'project';
  /** GitLab: the board's id or name; empty: the first. */
  gitlabBoard: string;
  gitlabToken: string;
  /** GitLab: a self-managed host; empty: gitlab.com. */
  gitlabHost: string;
  /** The glab command, for its token when there is none. */
  glabBin: string;
  /** GitLab: the Closed list counts the issues closed in these many days; 0 leaves it out. */
  gitlabClosedDays: number;
  /** GitLab: time in a list from the label events (`events`) or the last update (`updated`). */
  gitlabTimeInColumn: 'events' | 'updated';
  /** The board options a provider may use to read less (GitLab fetches label events only where they count). */
  staleDays?: number;
  wipLimits?: Record<string, string>;
}

export interface ReadDeps {
  /** The polite client (ETags, Retry-After), one per source profile. */
  http: HttpClient;
  /** For GraphQL POSTs, which carry no ETags. */
  fetch: typeof fetch;
  /** Runs a command, resolves with its stdout (gh auth token). */
  exec: (bin: string, args: string[], signal?: AbortSignal) => Promise<string>;
  now: number;
  signal?: AbortSignal;
  log?: (m: string) => void;
  /** Things worth keeping between reads of one profile (Trello's "me"). */
  memo: Map<string, unknown>;
  /** Items per page (tests make it small to page). */
  pageSize?: number;
}

export interface BoardProvider {
  id: 'github' | 'gitlab' | 'trello' | 'linear';
  /** For the editor: "GitHub Projects". */
  name: Localized;
  /** Hosts it contacts (the plugin's `permissions.network`). */
  hosts: string[];
  /** The board these options point at, for alert ids (`github:acme/3`); '' when they point at none. */
  key(o: ProviderOptions): string;
  /** The board, or 'unconfigured' when the options (or credentials) are missing. */
  read(o: ProviderOptions, d: ReadDeps): Promise<RawBoard | 'unconfigured'>;
}

export const AGENT_NAME = 'kiosko-plugin-board';

/** Credentials refused: the message says where to fix them. */
export type Texts = Record<'en' | 'es' | 'de' | 'zh-Hans' | 'zh-Hant', string>;

export function unauthorized(who: string, fix: Texts): PluginError {
  return new PluginError({
    en: `${who}: credentials refused (401). ${fix.en}`,
    es: `${who}: credenciales rechazadas (401). ${fix.es}`,
    de: `${who}: Anmeldedaten abgelehnt (401). ${fix.de}`,
    'zh-Hans': `${who}：凭据被拒绝（401）。${fix['zh-Hans']}`,
    'zh-Hant': `${who}：憑證遭拒（401）。${fix['zh-Hant']}`,
  });
}

interface GqlError {
  message?: string;
  type?: string;
  extensions?: { code?: string; type?: string };
}

export interface GqlResult<T> {
  data: T;
  errors: GqlError[];
  headers: Headers;
}

/**
 * One GraphQL POST. A rate limit, however the API says it (429, 403 with a
 * reset, an error of type `RATE_LIMITED` / code `RATELIMITED`), becomes an
 * `HttpError` with `retryAt`, as the SDK's client throws for REST. Errors
 * listed in `tolerate` (by type or code) are handed back with the data.
 */
export async function graphql<T>(
  d: ReadDeps,
  url: string,
  headers: Record<string, string>,
  query: string,
  variables: Record<string, unknown>,
  o: { who: string; onUnauthorized: () => Error; tolerate?: string[] },
): Promise<GqlResult<T>> {
  const res = await d.fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': `${AGENT_NAME} Kiosko (+https://kioskolcd.dev)`, ...headers },
    body: JSON.stringify({ query, variables }),
    ...(d.signal ? { signal: d.signal } : {}),
  });
  const retryAt = retryAtOf(res.headers, d.now) ?? linearReset(res.headers);
  if (res.status === 429 || res.status === 503 || (res.status === 403 && retryAt !== undefined)) {
    throw new HttpError(`${o.who}: rate-limited (HTTP ${res.status})`, { status: res.status, url, retryAt: retryAt ?? d.now + 60_000 });
  }
  if (res.status === 401) throw o.onUnauthorized();
  const text = await res.text();
  let body: { data?: T | null; errors?: GqlError[] };
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(`${o.who}: HTTP ${res.status}, not JSON`, { status: res.status, url });
  }
  const errors = body.errors ?? [];
  const code = (e: GqlError) => e.type ?? e.extensions?.code ?? e.extensions?.type ?? '';
  if (errors.some((e) => /^RATE_?LIMITED$/.test(code(e)))) {
    throw new HttpError(`${o.who}: rate-limited`, { status: 429, url, retryAt: retryAt ?? d.now + 60_000 });
  }
  if (errors.some((e) => code(e) === 'AUTHENTICATION_ERROR')) throw o.onUnauthorized();
  const fatal = errors.filter((e) => !(o.tolerate ?? []).includes(code(e)));
  if (!res.ok || fatal.length || !body.data) {
    const first = fatal[0] ?? errors[0];
    const e = new Error(`${o.who}: ${first?.message ?? `HTTP ${res.status}`}`) as Error & { code?: string };
    if (first) e.code = code(first);
    throw e;
  }
  return { data: body.data, errors, headers: res.headers };
}

/** Linear's reset, epoch ms, once no requests are left in the window. */
function linearReset(h: Headers): number | undefined {
  if (h.get('x-ratelimit-requests-remaining') !== '0') return undefined;
  const at = Number(h.get('x-ratelimit-requests-reset'));
  return Number.isFinite(at) && at > 0 ? at : undefined;
}

/** `2026-11-23` (a calendar date) → that day's midnight UTC. */
export const dateMs = (s: string | null | undefined): number | null => {
  if (!s) return null;
  const t = Date.parse(/T/.test(s) ? s : `${s}T00:00:00Z`);
  return Number.isFinite(t) ? t : null;
};
