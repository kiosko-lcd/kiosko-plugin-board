# Fixtures

Answers of the three APIs, written by hand from their documented shapes
(no real account was read): the field names, nesting, id formats and error
bodies are the APIs' own, the boards and people are made up. Dates are
around 26 November 2026, the tests' clock.

| File | Request | Shape from |
|---|---|---|
| `github-project-page1.json`, `-page2.json` | `POST https://api.github.com/graphql`, the `Board` query of `providers/github/parse.ts` for `orgs/octo-org/projects/3`, two pages of items (`after: "Mw"`) | docs.github.com/graphql/reference/projects (ProjectV2, ProjectV2Item, ProjectV2ItemFieldSingleSelectValue, ProjectV2IterationField…); the Status options' ids are GitHub's defaults |
| `github-user-project.json` | the same for `octocat/1` asked as organisation and user: the organisation half answers `NOT_FOUND` | GitHub's GraphQL error format (`type`, `path`, `locations`) |
| `github-insufficient-scopes.json` | a token without `read:project` | GitHub's `INSUFFICIENT_SCOPES` error |
| `github-rate-limited.json` | over the hourly points | GitHub's `RATE_LIMITED` error (with `x-ratelimit-remaining: 0` and `x-ratelimit-reset` headers in the tests) |
| `trello-board.json` | `GET /1/boards/{id}?fields=name,url` | developer.atlassian.com/cloud/trello/rest/api-group-boards |
| `trello-lists.json` | `GET /1/boards/{id}/lists?filter=open&fields=name,closed,pos,softLimit` (plus a closed one, to be left out) | TrelloList: `id name closed pos softLimit idBoard subscribed` |
| `trello-cards-page1.json`, `-page2.json` | `GET /1/boards/{id}/cards/open?fields=…&limit=3`, then `&before=<oldest id of page 1>` | Card fields; ids carry their creation time in the first 8 hex digits |
| `trello-members.json`, `trello-me.json` | `GET /1/boards/{id}/members?fields=username,fullName`, `GET /1/members/me?fields=username,fullName` | Member |
| `trello-actions.json` | `GET /1/boards/{id}/actions?filter=createCard,updateCard:idList,…&fields=type,date,data&limit=…` | Action `data` with `listBefore`/`listAfter` (`updateCard`) or `list` (`createCard`) |
| `trello-rate-limited.json` | a 429 | Trello's rate-limit guide (`API_TOKEN_LIMIT_EXCEEDED`) |
| `linear-team.json` | `POST https://api.linear.app/graphql`, the `Team` query of `providers/linear/parse.ts` for `ENG` | Linear's public schema (github.com/linear/linear, packages/sdk/src/schema.graphql): Team, WorkflowState, Cycle |
| `linear-issues-page1.json`, `-page2.json` | the `Issues` query, two pages | Issue, IssueStateSpan (`stateHistory`) |
| `linear-ratelimited.json`, `linear-auth-error.json` | a 429 and a bad key | Linear's error format (`extensions.code` `RATELIMITED`, `AUTHENTICATION_ERROR`) |
| `gitlab-group.json`, `gitlab-project.json` | `GET /api/v4/groups/acme`, `GET /api/v4/projects/acme%2Fplatform%2Fweb` | docs.gitlab.com/api/groups, /api/projects |
| `gitlab-group-boards.json` | `GET /groups/4711/boards` (a second board with Open and Closed hidden) | docs.gitlab.com/api/group_boards (`hide_backlog_list`, `hide_closed_list`, `group`, `lists`) |
| `gitlab-group-lists.json` | `GET /groups/4711/boards/301/lists`: three label lists (two with `max_issue_count`), a milestone list and a status list | docs.gitlab.com/api/boards, /api/group_boards (milestone and status list examples) |
| `gitlab-group-issues-page1.json`, `-page2.json` | `GET /groups/4711/issues?state=opened&per_page=3…`, two pages; an issue with two list labels, one with none, one in a milestone, issues of a subgroup's projects | docs.gitlab.com/api/issues (`labels`, `assignees`, `milestone`, `iteration`, `references`) |
| `gitlab-label-events-<iid>.json` | `GET /projects/:id/issues/:iid/resource_label_events` | docs.gitlab.com/api/resource_label_events (`label`, `action` add/remove, `created_at`) |
| `gitlab-iterations-current.json` | `GET /groups/4711/iterations?state=current` (`title` null: named by `sequence`) | docs.gitlab.com/api/group_iterations |
| `gitlab-milestones-active.json` | `GET /…/milestones?state=active` | docs.gitlab.com/api/milestones |
| `gitlab-user.json`, `gitlab-401.json`, `gitlab-404.json`, `gitlab-429.json` | `GET /user`, a bad token, an unknown path, a rate limit (with `RateLimit-*` / `Retry-After` headers in the tests) | docs.gitlab.com/api/users, /api/rest, /user/gitlab_com/rate_limits |
