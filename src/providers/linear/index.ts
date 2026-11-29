/**
 * Linear: GraphQL at api.linear.app/graphql with a personal API key, sent
 * as it is in the Authorization header (no "Bearer"). Two queries a read,
 * the team and then its open issues 50 at a time (up to 20 pages), well
 * under Linear's 10 000-point query complexity and its hourly limits; a 429
 * (or a `RATELIMITED` error) rests the source until `Retry-After`.
 */
import { PluginError } from '@kiosko/sdk';
import { L } from '../../i18n.ts';
import type { RawBoard } from '../../types.ts';
import { graphql, unauthorized, type BoardProvider, type ReadDeps } from '../provider.ts';
import { ISSUES_QUERY, parseTeam, TEAM_QUERY, type IssuesResponse, type TeamResponse } from './parse.ts';

export const API = 'https://api.linear.app/graphql';
export const PAGE = 50;
export const MAX_PAGES = 20;

const FIX = L(
  'Check the API key in this source (Linear → Settings → Security & access).',
  'Revisa la clave de API de esta fuente (Linear → Settings → Security & access).',
  'Prüfe den API-Schlüssel dieser Datenquelle (Linear → Settings → Security & access).',
  '请检查此数据源的 API 密钥（Linear → Settings → Security & access）。',
  '請檢查此資料來源的 API 金鑰（Linear → Settings → Security & access）。',
);

export const linear: BoardProvider = {
  id: 'linear',
  name: L('Linear', 'Linear', 'Linear', 'Linear', 'Linear'),
  hosts: ['api.linear.app'],
  key: (o) => (o.linearTeam.trim() ? `linear:${o.linearTeam.trim().toUpperCase()}` : ''),
  async read(o, d: ReadDeps): Promise<RawBoard | 'unconfigured'> {
    const team = o.linearTeam.trim();
    const key = o.linearKey.trim();
    if (!team || !key) return 'unconfigured';
    const auth = { Authorization: key };
    const opts = { who: 'Linear', onUnauthorized: () => unauthorized('Linear', FIX) };
    const t = await graphql<TeamResponse>(d, API, auth, TEAM_QUERY, { key: team }, opts);
    const found = t.data.teams.nodes[0];
    if (!found) {
      throw new PluginError(
        L(`Linear: no team with the key ${team}`, `Linear: no hay equipo con la clave ${team}`, `Linear: kein Team mit dem Schlüssel ${team}`, `Linear：没有键为 ${team} 的团队`, `Linear：沒有鍵為 ${team} 的團隊`),
      );
    }
    const pages: IssuesResponse[] = [];
    let after: string | null = null;
    let truncated = false;
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) {
        truncated = true;
        break;
      }
      const r: { data: IssuesResponse } = await graphql<IssuesResponse>(d, API, auth, ISSUES_QUERY, { team: found.id, first: d.pageSize ?? PAGE, after }, opts);
      pages.push(r.data);
      const info = r.data.issues.pageInfo;
      if (!info.hasNextPage || !info.endCursor) break;
      after = info.endCursor;
    }
    return parseTeam(t.data, pages, truncated) ?? 'unconfigured';
  },
};
