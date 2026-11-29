/**
 * One read of a board, with what it remembers between reads kept apart for
 * each source profile: its HTTP client (ETags and rested hosts), the last
 * good board, its rate-limit backoff and since when each column has been
 * over its limit. Two profiles on the same account share nothing.
 *
 * Backoff: when the provider rate-limits us, nothing is asked until the
 * later of what it said (`Retry-After`, a reset header) and our own wait,
 * which doubles with each limit in a row (2 min, 4, 8… up to an hour) and
 * starts over after a good read. Meanwhile the last good board is served,
 * flagged with `rateLimitedUntil`.
 */
import { createHttp, HttpError, PluginError, type HttpClient } from '@kiosko/sdk';
import { computeBoard, type BoardOptions } from './board.ts';
import { L } from './i18n.ts';
import { providerOf } from './providers/index.ts';
import type { ProviderOptions } from './providers/provider.ts';
import type { BoardData, ProviderId } from './types.ts';

export const VERSION = '0.1.0';
export const AGENT = `kiosko-plugin-board/${VERSION}`;

export type Options = ProviderOptions & BoardOptions;

export const BACKOFF_BASE_MS = 2 * 60_000;
export const BACKOFF_MAX_MS = 60 * 60_000;

export interface Backoff {
  until: number;
  strikes: number;
}

/** The wait after one more rate limit: doubling from `BACKOFF_BASE_MS`, at most `BACKOFF_MAX_MS`, never before the server's `retryAt`. */
export function nextBackoff(b: Backoff, now: number, retryAt?: number): Backoff {
  const strikes = b.strikes + 1;
  const wait = Math.min(BACKOFF_BASE_MS * 2 ** (strikes - 1), BACKOFF_MAX_MS);
  return { strikes, until: Math.max(retryAt ?? 0, now + wait) };
}

export interface Deps {
  fetch: typeof fetch;
  exec: (bin: string, args: string[], signal?: AbortSignal) => Promise<string>;
  now: () => number;
  log?: (m: string) => void;
  pageSize?: number;
}

interface State {
  http: HttpClient;
  memo: Map<string, unknown>;
  last?: BoardData;
  backoff: Backoff;
  overSince: Map<string, number>;
}

const states = new Map<string, State>();

function stateOf(profile: string | undefined, deps: Deps): State {
  const id = profile ?? '';
  let st = states.get(id);
  if (!st) {
    st = { http: createHttp({ agent: AGENT, fetch: deps.fetch, now: deps.now }), memo: new Map(), backoff: { until: 0, strikes: 0 }, overSince: new Map() };
    states.set(id, st);
  }
  return st;
}

/** Forgets every profile's state (tests). */
export function resetState(): void {
  states.clear();
}

export function unconfigured(provider: ProviderId, now: number): BoardData {
  return { state: 'unconfigured', provider, title: '', key: '', columns: [], mine: [], stuck: [], mineTotal: 0, stuckTotal: 0, cards: 0, cycle: null, truncated: false, people: [], knownPeople: [], knownLabels: [], staleDays: 0, fetchedAt: now };
}

const isRateLimit = (e: unknown): e is HttpError => e instanceof HttpError && (e.retryAt !== undefined || e.status === 429);

function waiting(until: number): PluginError {
  const at = new Date(until).toISOString().slice(11, 16);
  return new PluginError(
    L(`Rate-limited: asking again at ${at} UTC`, `Límite de peticiones: se vuelve a preguntar a las ${at} UTC`, `Ratenlimit: erneute Anfrage um ${at} UTC`, `已达请求上限：将于 UTC ${at} 再次请求`, `已達請求上限：將於 UTC ${at} 再次請求`),
  );
}

export async function readBoard(o: Options, deps: Deps, profile?: string, signal?: AbortSignal): Promise<BoardData> {
  const st = stateOf(profile, deps);
  const p = providerOf(o.provider);
  const key = p.key(o);
  const now = deps.now();
  const last = st.last?.key === key ? st.last : undefined;
  if (now < st.backoff.until) {
    if (last) return { ...last, rateLimitedUntil: st.backoff.until };
    throw waiting(st.backoff.until);
  }
  try {
    const raw = await p.read(o, { http: st.http, fetch: deps.fetch, exec: deps.exec, now, memo: st.memo, ...(signal ? { signal } : {}), ...(deps.log ? { log: deps.log } : {}), ...(deps.pageSize ? { pageSize: deps.pageSize } : {}) });
    if (raw === 'unconfigured') return unconfigured(p.id, now);
    const { data, overSince } = computeBoard(raw, o, now, { provider: p.id, key, prevOver: last ? st.overSince : undefined });
    st.overSince = overSince;
    st.last = data;
    st.backoff = { until: 0, strikes: 0 };
    return data;
  } catch (e) {
    if (!isRateLimit(e)) throw e;
    st.backoff = nextBackoff(st.backoff, now, e.retryAt);
    deps.log?.(`board: ${p.id} rate-limited, next read after ${new Date(st.backoff.until).toISOString()}`);
    if (last) return { ...last, rateLimitedUntil: st.backoff.until };
    throw waiting(st.backoff.until);
  }
}
