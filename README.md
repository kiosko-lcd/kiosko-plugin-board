# kiosko-plugin-board

Your kanban board at a glance on the panel: cards per column with work-in-progress limits (amber over, red far over), what is assigned to you, and what is blocked or stuck in a column, with the sprint's progress. From a **GitHub project** (Projects v2), a **GitLab issue board** (a group's, subgroups included, or a project's; gitlab.com or self-managed), a **Trello** board or a **Linear** team; one source profile per board, so several boards can share the panel.

A plugin for [Kiosko](https://github.com/kiosko-lcd/kiosko), the widget mosaic for small USB LCD panels.

![Board](docs/board.png)

## Install

In Kiosko, **Plugins → Install from npm** → `kiosko-plugin-board`. Or from a terminal:

```sh
npm install --prefix ~/.config/kiosko/plugins kiosko-plugin-board
```

(macOS: `~/Library/Application Support/Kiosko/plugins`, Windows: `%APPDATA%\Kiosko\plugins`.)

Then **Settings → Data sources → Kanban board**: pick the provider and fill in its fields. Each board you want on the panel is a **profile** of that source (**+ Profile**), and each widget picks one in its inspector.

## Getting a token, with the least it needs

Only read access is ever used; nothing is written to your boards. Tokens are `secret` options: masked in the editor and never logged.

### GitHub Projects

The project's address goes in **GitHub project**: `https://github.com/orgs/ACME/projects/3`, `https://github.com/users/YOU/projects/1`, or `ACME/3`.

Any of these:

- **The gh CLI** (leave the token empty): the plugin runs `gh auth token`. gh doesn't ask for the projects scope by default, so once:
  ```sh
  gh auth refresh -s read:project
  ```
- **A classic token** ([create one](https://github.com/settings/tokens/new?scopes=read:project&description=Kiosko%20board)): `read:project`. If the project shows issues or pull requests of **private** repositories, also `repo` (GitHub has no read-only scope for private repositories in classic tokens).
- **A fine-grained token** ([create one](https://github.com/settings/personal-access-tokens/new)), for an **organisation's** project: resource owner the organisation, *Organization permissions → Projects: Read-only*, and, for the repositories whose issues are on the board, *Repository permissions → Issues: Read-only* and *Pull requests: Read-only* (Metadata comes with them). For a project of your own account, use a classic token or gh.

GitHub Enterprise Server: its host in **GitHub host** (advanced). Columns come from the project's single-select field **Status** unless you name another (**Columns from the field**), and the sprint from the iteration field **Iteration**.

### GitLab issue boards

**GitLab group or project**: the path (`acme`, `acme/platform`, `acme/platform/web`) or a board's address (`https://gitlab.com/groups/acme/-/boards/301`). A group's board shows the issues of every project in the group and its subgroups, as GitLab shows it. **GitLab board**: its name or id; empty, the first.

The token, any of these, with the **`read_api`** scope only (read access to the API; nothing is written), from an account or token that can see the board's issues:

- **A personal access token**: *User settings → Access tokens → Add new token*, scope `read_api`, an expiry date of your choice ([gitlab.com/-/user_settings/personal_access_tokens](https://gitlab.com/-/user_settings/personal_access_tokens?name=Kiosko+board&scopes=read_api)).
- **A group access token** (Premium on gitlab.com; any tier self-managed), for a team panel that shouldn't depend on one person: *Group → Settings → Access tokens*, role Reporter, scope `read_api`. Or a project access token for a project board.
- **glab** (leave the token empty): the plugin runs `glab config get token --host <host>` (then `glab auth token --hostname <host>`), and sends what it gets as a Bearer token. Log in once with `glab auth login --hostname <host>`.

**Self-managed GitLab**: its host in **GitLab host** (`gitlab.example.com`; `https://` is assumed, write `http://…` only for a plain-HTTP one). With profiles, gitlab.com and your company's GitLab can sit side by side, each with its own token.

How the board is read, as GitLab shows it ([issue boards](https://docs.gitlab.com/user/project/issue_board/)):

- **Columns**: GitLab's **Open** list first (open issues in none of the other lists), then the board's lists in order: label lists, and on Premium milestone, assignee and iteration lists; then **Closed**, counted only, for the issues closed in the last 14 days (*Closed list* option; 0 leaves it out). A list the board hides stays hidden. Status lists (GitLab 19.6) are left out: the REST API doesn't say an issue's status. Open and Closed are painted in the panel's language.
- **An issue with two list labels** is in both lists, as on GitLab ("an issue can exist in multiple lists if it has more than one label"): it counts in both, and is listed once, under the list furthest along.
- **WIP limits**: a list's own *maximum issues* (`max_issue_count`, Premium) is its limit unless you set one here. Limits by weight are not used.
- **Time in a list**: when the list's label was last added, from the issue's label events (`resource_label_events`). Only for issues in label lists that are checked (stale days on, or a limit), at most 25 issues a read (the rest on the next reads), and kept for each issue until it changes. Issues in Open, milestone, assignee or iteration lists, and all of them with *time in a list from: last update*, count from their last update instead: a floor, shown with `~` ("~8 d").
- **Mine**: the issues assigned to `people`, or to the token's user (`/user`).
- **Sprint**: the current iteration (Premium), else the milestone under way (started, not past its due date; the board's own milestone first), with its closed issues counted.
- **Board scope** (Premium: milestone, labels, assignee) is applied to the issues read.

### Trello

Two values, both from [trello.com/apps/admin](https://trello.com/apps/admin):

1. **API key**: create a Power-Up (app) of your own there (any name, any workspace; no connector URL needed), open it, tab **Trello Auth**, **Generate a new API Key**.
2. **Token**, read-only: open this address with your key in it, and **Allow**:
   ```
   https://trello.com/1/authorize?expiration=never&scope=read&response_type=token&name=Kiosko&key=YOUR_API_KEY
   ```
   `scope=read` is the least Trello offers; `expiration=never` keeps the panel working (use `30days` if you prefer to renew it). Revoke it any time from your Trello account's **Settings → Applications**.

The board goes in **Trello board**: its address (`https://trello.com/b/nC8QJJoZ/sprint`) or id. A list's own WIP limit (Trello's *list limit*, the `softLimit` of the API) is used when you don't set one here.

### Linear

**Linear → Settings → Account → Security & access → Personal API keys → New key**. Give it **Read** only and, if offered, only the team you want on the panel. The team goes in **Linear team key**: the letters in front of its issues (`ENG` for `ENG-42`).

## What it does on your machine

- **Internet**: `api.github.com` (or your GitHub Enterprise host), `gitlab.com` (or your GitLab host), `api.trello.com`, `api.linear.app`: only the provider you choose.
- **Runs** `gh auth token` when GitHub is chosen without a token, and `glab config get token` (or `glab auth token`) when GitLab is (the `gh command` and `glab command` options, advanced).
- Nothing on disk: the boards are kept in memory.

## Polite polling

- One read every **3 minutes** by default; you can't set it under 2 (Settings → Data sources).
- **ETags**: Trello's and GitLab's REST calls send back `If-None-Match` when the server gave an ETag and reuse the body on a 304. GitHub's and Linear's GraphQL APIs have no ETags. A read is one query for GitHub (one per 100 cards), two for Linear (one per 50 issues), five GETs for Trello, and for GitLab about six GETs (the board, its lists, the open issues by 100, the closed count, the iteration or milestone and its count) plus label events for the issues that changed, at most 25.
- **Rate limits**: a 429, a 403 with a reset, GitHub's `RATE_LIMITED` or Linear's `RATELIMITED` stops the reads until the later of what the provider says (`Retry-After`, `X-RateLimit-Reset`, GitLab's `RateLimit-Reset` / `RateLimit-ResetTime`, Linear's reset) and the plugin's own wait, which doubles each time in a row (2, 4, 8… minutes, at most an hour) and starts over after a good read. Meanwhile the widgets keep the last board.
- Large boards are read up to 1 000 cards on GitHub, GitLab and Linear and 5 000 on Trello. GitLab pages a project's issues by keyset (GitLab 18.3 on) and a group's by offset, following `Link: rel="next"` or `X-Next-Page`.

## Source: Kanban board — `board/board`

| Option | | |
|---|---|---|
| `provider` | `github` \| `gitlab` \| `trello` \| `linear` | Where the board lives. |
| `githubProject`, `githubToken`, `githubField`, `githubIterationField`, `githubHost`, `ghBin` | GitHub | See above. |
| `gitlabGroup`, `gitlabToken`, `gitlabBoard`, `gitlabHost`, `gitlabKind`, `gitlabClosedDays`, `gitlabTimeInColumn`, `glabBin` | GitLab | See above. |
| `trelloBoard`, `trelloKey`, `trelloToken` | Trello | See above. |
| `linearTeam`, `linearKey` | Linear | See above. |
| `people` | filter | Whose cards are **Mine**: logins or usernames (`octocat, hubot`). Empty: the account of the credentials (GitHub's and Linear's viewer, GitLab's token user, Trello's token owner). Offers the board's people. |
| `wipLimits` | column → limit | WIP limit of each column, offering the board's real column names. Over it: amber. A GitLab list's *maximum issues* or a Trello list's own limit counts when its column isn't here; `0` removes it. |
| `wipAlertExtra` | integer, `2` | Red from this many cards over the limit; `0`: always amber. |
| `alertWip` | boolean, `false` | A full-screen alert (warn) when a column goes over its limit, once each time it does. |
| `doneColumns` | filter, `done, closed, complete*, shipped, released, archived` | Done columns: no limit, never stale, not in Mine; they count for the sprint's progress. Linear's completed and canceled states are always done (and not read). |
| `staleDays` | integer, `5` | A card this many days in one column is stale; `0`: off. Time in column: GitHub, when its Status was last set; GitLab, when the list's label was added (or its last update, `~`); Trello, the last move into its list (from the board's actions); Linear, its current state's span (`stateHistory`). |
| `blockedLabels` | filter, `blocked` | Labels (or a column named so) that mean blocked. Offers the board's labels. |

## Widgets

### Board — `board/board`

Cards per column of your board, as bars or counts, against each column's WIP limit: the limit is the tick on the bar and the number after the slash; amber over it, red far over it. The sprint's progress at the end (GitHub's and GitLab's current iteration, else GitLab's milestone under way, Linear's active cycle). A row per column in a tall tile, a cell per column in a wide strip, a line of counts in a small one.

![Board](docs/board.png)

| Option | Type | Default | |
|---|---|---|---|
| `style` | `auto` \| `bars` \| `counts` | `"auto"` | Bars where they fit, counts in a small tile. |
| `hideColumns` | filter | `[]` | Columns to leave out (offers the board's columns). |
| `showCycle` | boolean | `true` | Show the sprint's progress. |

### Mine — `board/mine`

The cards assigned to you (or to `people`), and the column each is in, furthest along first. Passes its turn when there are none.

![Mine](docs/mine.png)

A GitLab group board in a real (sandboxed) Kiosko, with Open, label lists over their *maximum issues*, Closed and the iteration:

![A GitLab group board](docs/gitlab.jpg)

| Option | Type | Default | |
|---|---|---|---|
| `rows` | integer 0–30 | `0` | How many; 0: as many as fit. |
| `layout` | `auto` \| `one-line` \| `detailed` | `"auto"` | Detailed adds the reference, days in the column and who else. |

### Blocked and stale — `board/stale`

Cards labelled blocked (red) and cards in one column for `staleDays` or more (amber), the blocked first, then the longest waiting. Declares itself empty when there are none, so in a tile with other widgets it passes its turn.

![Blocked and stale](docs/stale.png)

Same options as Mine.

All texts come in English, Spanish, German, and Simplified and Traditional Chinese.

## Providers

Each provider (`github`, `gitlab`, `trello`, `linear`) is a module under `src/providers/<id>/`: `parse.ts` (its queries and the parsing of its answers, tested against the fixtures in `src/fixtures/`) and `index.ts` (credentials, paging, errors). They all hand over the same `RawBoard` (columns, cards with assignees, labels and time in column, the current cycle); WIP, Mine, stale and blocked are worked out once, in `src/board.ts`. Another provider (Jira, Azure Boards) is a new module listed in `src/providers/index.ts`, with its options in `src/source.ts`.

## Development

```sh
npm install
npm run check   # types
npm test        # parsing from fixtures, WIP, stale (fake clock), backoff, choices, profiles, every widget at 8 sizes × 3 languages
npm run build   # dist/index.js
```

The tests use fake APIs only: no network, no real tokens.

## Licence

MIT. See [LICENSE](LICENSE).
