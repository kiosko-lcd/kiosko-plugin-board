/**
 * GitHub Projects (v2): GraphQL at api.github.com/graphql (or
 * `https://<host>/api/graphql` on Enterprise Server), with a token that can
 * read projects (classic: `read:project`; fine-grained: Projects read on the
 * organisation, and Issues/Pull requests read on the repositories) or, with
 * none, the gh CLI's login (`gh auth token`; it needs
 * `gh auth refresh -s read:project`). GraphQL answers carry no ETag: the
 * source's interval and backoff are what keeps it polite.
 */
import { PluginError } from '@kiosko/sdk';
import { L } from '../../i18n.ts';
import type { RawBoard } from '../../types.ts';
import { graphql, unauthorized, type BoardProvider, type ProviderOptions, type ReadDeps } from '../provider.ts';
import { parseProject, parseProjectRef, projectOf, QUERY, type GhResponse } from './parse.ts';

/** Items per page (GitHub's most) and pages read at most: 1 000 cards. */
export const PAGE = 100;
export const MAX_PAGES = 10;

export function hostName(host: string): string {
  const h = host.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
  return !h || h === 'api.github.com' ? 'github.com' : h;
}

export function graphqlUrl(host: string): string {
  const h = hostName(host);
  if (h === 'github.com') return 'https://api.github.com/graphql';
  return `${/^http:\/\//.test(host.trim()) ? 'http' : 'https'}://${h}/api/graphql`;
}

/** The token option, else gh's login for that host; '' with neither. */
export async function githubToken(o: ProviderOptions, d: ReadDeps): Promise<string> {
  if (o.githubToken.trim()) return o.githubToken.trim();
  try {
    return (await d.exec(o.ghBin.trim() || 'gh', ['auth', 'token', '--hostname', hostName(o.githubHost)], d.signal)).trim();
  } catch {
    return '';
  }
}

const FIX = L(
  'Check the token in this source, or run gh auth login.',
  'Revisa el token de esta fuente o ejecuta gh auth login.',
  'Prüfe das Token dieser Datenquelle oder führe gh auth login aus.',
  '请检查此数据源的令牌，或运行 gh auth login。',
  '請檢查此資料來源的權杖，或執行 gh auth login。',
);

const SCOPES = new PluginError(
  L(
    'GitHub: the token cannot read projects. Give it read:project (classic) or Projects: read (fine-grained), or run gh auth refresh -s read:project.',
    'GitHub: el token no puede leer proyectos. Dale read:project (clásico) o Projects: read (fine-grained), o ejecuta gh auth refresh -s read:project.',
    'GitHub: Das Token kann keine Projekte lesen. Gib ihm read:project (klassisch) oder Projects: read (fine-grained), oder führe gh auth refresh -s read:project aus.',
    'GitHub：令牌无法读取项目。请授予 read:project（经典令牌）或 Projects: read（细粒度令牌），或运行 gh auth refresh -s read:project。',
    'GitHub：權杖無法讀取專案。請授予 read:project（傳統權杖）或 Projects: read（細粒度權杖），或執行 gh auth refresh -s read:project。',
  ),
);

export const github: BoardProvider = {
  id: 'github',
  name: L('GitHub Projects', 'GitHub Projects', 'GitHub Projects', 'GitHub Projects', 'GitHub Projects'),
  hosts: ['api.github.com'],
  key(o) {
    const r = parseProjectRef(o.githubProject);
    return r ? `github:${hostName(o.githubHost)}/${r.login}/${r.number}` : '';
  },
  async read(o, d): Promise<RawBoard | 'unconfigured'> {
    const ref = parseProjectRef(o.githubProject);
    if (!ref) return 'unconfigured';
    const token = await githubToken(o, d);
    if (!token) return 'unconfigured';
    const url = graphqlUrl(o.githubHost);
    const pages: GhResponse[] = [];
    let after: string | null = null;
    let truncated = false;
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) {
        truncated = true;
        break;
      }
      const vars = { login: ref.login, number: ref.number, org: ref.org, user: ref.user, field: o.githubField.trim() || 'Status', iteration: o.githubIterationField.trim() || 'Iteration', first: d.pageSize ?? PAGE, after };
      let r;
      try {
        // With an owner that may be either, the one it isn't answers NOT_FOUND: fine while the other has the project.
        r = await graphql<GhResponse>(d, url, { Authorization: `Bearer ${token}` }, QUERY, vars, { who: 'GitHub', onUnauthorized: () => unauthorized('GitHub', FIX), tolerate: ['NOT_FOUND'] });
      } catch (e) {
        // A classic token without read:project, or a fine-grained one without Projects: read ("Resource not accessible by personal access token").
        if (['INSUFFICIENT_SCOPES', 'FORBIDDEN'].includes((e as { code?: string }).code ?? '')) throw SCOPES;
        throw e;
      }
      const project = projectOf(r.data);
      if (!project) {
        throw new PluginError(
          L(
            `GitHub: no project ${ref.login}/${ref.number}, or the token can't see it`,
            `GitHub: no hay proyecto ${ref.login}/${ref.number}, o el token no lo ve`,
            `GitHub: kein Projekt ${ref.login}/${ref.number}, oder das Token sieht es nicht`,
            `GitHub：找不到项目 ${ref.login}/${ref.number}，或令牌无权查看`,
            `GitHub：找不到專案 ${ref.login}/${ref.number}，或權杖無權查看`,
          ),
        );
      }
      pages.push(r.data);
      if (!project.items.pageInfo.hasNextPage || !project.items.pageInfo.endCursor) break;
      after = project.items.pageInfo.endCursor;
    }
    const board = parseProject(pages, d.now, truncated);
    if (!board) return 'unconfigured';
    if (!board.columns.length) {
      throw new PluginError(
        L(
          `GitHub: the project has no single-select field "${o.githubField || 'Status'}"`,
          `GitHub: el proyecto no tiene un campo de selección única «${o.githubField || 'Status'}»`,
          `GitHub: Das Projekt hat kein Einfachauswahl-Feld „${o.githubField || 'Status'}“`,
          `GitHub：项目中没有名为“${o.githubField || 'Status'}”的单选字段`,
          `GitHub：專案中沒有名為「${o.githubField || 'Status'}」的單選欄位`,
        ),
      );
    }
    return board;
  },
};
