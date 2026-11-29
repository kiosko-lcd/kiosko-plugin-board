/**
 * The board as every provider hands it over (`RawBoard`), and as the source
 * gives it to the widgets (`BoardData`), worked out with the user's options:
 * WIP limits, who "me" is, what is stale or blocked. Plain data only: it
 * crosses to the screens' threads by copy.
 */

export type ProviderId = 'github' | 'gitlab' | 'trello' | 'linear';

/** One column (a Status option, a Trello list, a Linear workflow state), in board order. */
export interface RawColumn {
  id: string;
  name: string;
  /** A WIP limit the provider itself keeps (Trello's list `softLimit`), if any. */
  limit?: number | null;
  /** The provider says it is a "done" column (Linear's completed and canceled states, GitLab's Closed). */
  done?: boolean;
  /** One of the provider's own lists with a name in every language (GitLab's Open and Closed). */
  builtin?: 'open' | 'closed';
  /** Cards counted here that the provider doesn't hand over one by one (GitLab's recently closed issues). */
  count?: number;
}

export interface RawCard {
  id: string;
  title: string;
  /** A short reference: `#412`, `web#412`, `ENG-42`. */
  ref?: string;
  url?: string;
  /** The column it is in; '' for none (GitHub's "No Status"). With several, the one furthest along. */
  columnId: string;
  /** Other columns it shows in too (a GitLab issue with two list labels is in both lists): counted there. */
  alsoIn?: string[];
  /** Who it is assigned to: logins, usernames or names, as the provider has them. */
  assignees: string[];
  labels: string[];
  /** When it entered its column, epoch ms; null when the provider doesn't say. */
  enteredAt: number | null;
  /** `enteredAt` is a stand-in (the card's last update), not when it entered its column. */
  approx?: boolean;
  updatedAt: number | null;
}

/** The current sprint, iteration or cycle. */
export interface RawCycle {
  name: string;
  startsAt: number;
  endsAt: number;
  /** Cards in it, when the provider lists them (GitHub's iteration field): done/total are counted from the board. */
  cardIds?: string[];
  /** Counted by the provider (Linear). */
  done?: number;
  total?: number;
  /** 0..1, the provider's own (Linear weighs it by estimate). */
  progress?: number | null;
}

export interface RawBoard {
  title: string;
  url?: string;
  /** Who the credentials belong to (login, username, name): "mine" when no people are set. */
  me: string[];
  columns: RawColumn[];
  cards: RawCard[];
  cycle?: RawCycle | null;
  /** More cards than the plugin reads (it stops after a few pages): counts are a floor. */
  truncated?: boolean;
  /** Board members, for the "people" choices. */
  people?: string[];
  /** How the time in column was found (see `BoardData`). */
  timeInColumn?: 'exact' | 'approx' | 'mixed';
}

export type WipLevel = 'none' | 'at' | 'warn' | 'alert';

export interface Column {
  id: string;
  name: string;
  count: number;
  /** The WIP limit in use: the user's, else the provider's; null for none. */
  limit: number | null;
  level: WipLevel;
  done: boolean;
  builtin?: 'open' | 'closed';
  /** Since when it has been over its limit (epoch ms), while it is. */
  overSince?: number;
}

/** A card as the lists show it. */
export interface Card {
  id: string;
  title: string;
  ref?: string;
  column: string;
  /** Its column is one of the provider's own (GitLab's Open). */
  columnBuiltin?: 'open' | 'closed';
  assignees: string[];
  /** Days in its column (whole days), when known. */
  days: number | null;
  enteredAt: number | null;
  /** The days are counted from its last update: "~8 d". */
  approx?: boolean;
  blocked: boolean;
  /** In a column for at least `staleDays`. */
  stale: boolean;
}

export interface Cycle {
  name: string;
  startsAt: number;
  endsAt: number;
  done: number;
  total: number;
  /** 0..1: done/total, or the provider's own. */
  progress: number | null;
}

export interface BoardData {
  state: 'ok' | 'unconfigured';
  provider: ProviderId;
  title: string;
  url?: string;
  /** The board's identity, for alert ids (`github:acme/3`). */
  key: string;
  columns: Column[];
  /** Cards assigned to the people (or to the account), not in done columns. */
  mine: Card[];
  /** Blocked or stale cards, not in done columns; blocked first, then the oldest. */
  stuck: Card[];
  /** How many in each list before capping. */
  mineTotal: number;
  stuckTotal: number;
  cards: number;
  cycle: Cycle | null;
  truncated: boolean;
  /** How the time in column was found, when the provider says (GitLab: label events, or the last update). */
  timeInColumn?: 'exact' | 'approx' | 'mixed';
  /** Who "me" is for the Mine list, as matched. */
  people: string[];
  /** Everyone seen, labels seen: for the choices. */
  knownPeople: string[];
  knownLabels: string[];
  staleDays: number;
  fetchedAt: number;
  /** While the provider rate-limits us: when we ask again. The rest is the last good data. */
  rateLimitedUntil?: number;
}
