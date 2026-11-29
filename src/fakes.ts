/**
 * For the tests: a fake `fetch` that answers from a routing function and
 * records every request (method, URL, headers, body), and the read deps
 * around it. No network, no real credentials.
 */
import { createHttp } from '@kiosko/sdk';
import type { ReadDeps } from './providers/provider.ts';

export interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: any;
}

export type Route = (req: Seen) => Response | { status?: number; body?: unknown; headers?: Record<string, string> };

export function fakeFetch(route: Route): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const req: Seen = { method: init.method ?? 'GET', url: String(input), headers, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined };
    seen.push(req);
    const r = route(req);
    if (r instanceof Response) return r;
    const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {});
    return new Response(r.status === 304 ? null : body, { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...(r.headers ?? {}) } });
  }) as typeof fetch;
  return { fetch: f, seen };
}

export function readDeps(f: typeof fetch, now: number, o: Partial<ReadDeps> = {}): ReadDeps {
  return { http: createHttp({ fetch: f, now: () => now }), fetch: f, exec: async () => '', now, memo: new Map(), ...o };
}

/** GitLab's options as they are with none set (the other providers' tests). */
export const NO_GITLAB = { gitlabGroup: '', gitlabKind: 'auto' as const, gitlabBoard: '', gitlabToken: '', gitlabHost: '', glabBin: 'glab', gitlabClosedDays: 14, gitlabTimeInColumn: 'events' as const };
