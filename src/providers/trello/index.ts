/**
 * Trello: REST at api.trello.com/1 with an API key and a token (read
 * scope), sent in the Authorization header (`OAuth oauth_consumer_key=…,
 * oauth_token=…`) so they never sit in a URL. Five GETs a read: the board,
 * its lists, its open cards (paged with `before`, 1 000 at a time), its
 * members and the latest 1 000 actions that put a card in a list; plus who
 * the token is, once. They go through the SDK's client: ETags when Trello
 * sends them, and a 429 rests the host until it may be asked again.
 */
import { L } from '../../i18n.ts';
import type { RawBoard } from '../../types.ts';
import { unauthorized, type BoardProvider, type ReadDeps } from '../provider.ts';
import { idTime, LIST_ACTIONS, parseBoard, parseBoardRef, type TrelloAction, type TrelloCard, type TrelloList, type TrelloMember } from './parse.ts';

export const API = 'https://api.trello.com/1';
/** Trello's most per request, and the pages of cards read at most. */
export const PAGE = 1000;
export const MAX_PAGES = 5;

const FIX = L(
  'Check the API key and token in this source.',
  'Revisa la clave de API y el token de esta fuente.',
  'Prüfe API-Schlüssel und Token dieser Datenquelle.',
  '请检查此数据源的 API 密钥和令牌。',
  '請檢查此資料來源的 API 金鑰和權杖。',
);

export const trello: BoardProvider = {
  id: 'trello',
  name: L('Trello', 'Trello', 'Trello', 'Trello', 'Trello'),
  hosts: ['api.trello.com'],
  key(o) {
    const b = parseBoardRef(o.trelloBoard);
    return b ? `trello:${b}` : '';
  },
  async read(o, d: ReadDeps): Promise<RawBoard | 'unconfigured'> {
    const board = parseBoardRef(o.trelloBoard);
    const key = o.trelloKey.trim();
    const token = o.trelloToken.trim();
    if (!board || !key || !token) return 'unconfigured';
    const req = { headers: { Authorization: `OAuth oauth_consumer_key="${key}", oauth_token="${token}"` }, ...(d.signal ? { signal: d.signal } : {}) };
    const get = async <T>(path: string): Promise<T> => {
      try {
        return (await d.http.json<T>(`${API}${path}`, req)).data;
      } catch (e) {
        if ((e as { status?: number }).status === 401) throw unauthorized('Trello', FIX);
        throw e;
      }
    };
    const b = encodeURIComponent(board);
    const info = await get<{ name: string; url?: string }>(`/boards/${b}?fields=name,url`);
    const lists = await get<TrelloList[]>(`/boards/${b}/lists?filter=open&fields=name,closed,pos,softLimit`);

    const size = d.pageSize ?? PAGE;
    const cards = new Map<string, TrelloCard>();
    let before: string | null = null;
    let truncated = false;
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) {
        truncated = true;
        break;
      }
      const got: TrelloCard[] = await get<TrelloCard[]>(`/boards/${b}/cards/open?fields=name,idList,idMembers,labels,dateLastActivity,shortUrl,idShort,closed&limit=${size}${before ? `&before=${before}` : ''}`);
      for (const c of got) cards.set(c.id, c);
      if (got.length < size) break;
      // The next page: cards created before the oldest of this one.
      const oldest = got.reduce((a, c) => ((idTime(c.id) ?? Infinity) < (idTime(a.id) ?? Infinity) ? c : a));
      if (oldest.id === before) break;
      before = oldest.id;
    }
    const members = await get<TrelloMember[]>(`/boards/${b}/members?fields=username,fullName`);
    const actions = await get<TrelloAction[]>(`/boards/${b}/actions?filter=${LIST_ACTIONS.join(',')}&fields=type,date,data&limit=${size}`);
    // Who the token is: once per profile and token (the /members route has a tighter limit).
    const memoKey = `trello-me ${token.slice(-6)}`;
    let me = d.memo.get(memoKey) as TrelloMember | undefined;
    if (!me) {
      me = await get<TrelloMember>('/members/me?fields=username,fullName');
      d.memo.set(memoKey, me);
    }
    return parseBoard(info, lists, [...cards.values()], members, actions, { me, actionsFull: actions.length >= size, truncated });
  },
};
