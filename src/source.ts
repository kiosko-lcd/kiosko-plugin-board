/**
 * The `board/board` source: one kanban board (a GitHub project, a Trello
 * board or a Linear team), read every 3 minutes, worked out with the WIP
 * limits, the people whose cards are "mine" and what counts as stale or
 * blocked. Profiles: one per board, each with its own credentials, state and
 * backoff. Choices: the board's columns, labels and people, for the forms.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { defineSource, t, type Choice } from '@kiosko/sdk';
import { wipAlerts } from './alerts.ts';
import { DEFAULT_DONE } from './board.ts';
import { demoData } from './demo.ts';
import { L } from './i18n.ts';
import { PROVIDER_IDS, PROVIDERS } from './providers/index.ts';
import { readBoard, type Deps, type Options } from './read.ts';
import type { BoardData } from './types.ts';

export { VERSION } from './read.ts';

export const SOURCE_ID = 'board/board';
const run = promisify(execFile);
const COLUMNS = { source: SOURCE_ID, list: 'columns' };
const LABELS = { source: SOURCE_ID, list: 'labels' };
const PEOPLE = { source: SOURCE_ID, list: 'people' };

export const sourceOptions = t.object({
  provider: t.enum(PROVIDER_IDS, {
    default: 'github',
    label: L('Board', 'Tablero', 'Board', '看板', '看板'),
    help: L(
      'Where the board lives. Fill in only that provider’s fields below.',
      'Dónde está el tablero. Rellena solo los campos de ese proveedor, abajo.',
      'Wo das Board liegt. Fülle unten nur die Felder dieses Anbieters aus.',
      '看板所在的服务。只需填写下方该服务的字段。',
      '看板所在的服務。只需填寫下方該服務的欄位。',
    ),
    labels: Object.fromEntries(PROVIDER_IDS.map((id) => [id, PROVIDERS[id].name])),
  }),
  githubProject: t.string({
    placeholder: 'https://github.com/orgs/acme/projects/3',
    label: L('GitHub project', 'Proyecto de GitHub', 'GitHub-Projekt', 'GitHub 项目', 'GitHub 專案'),
    help: L(
      'Its address (an organisation’s or a user’s project), or owner/number.',
      'Su dirección (de un proyecto de organización o de usuario), o propietario/número.',
      'Seine Adresse (Projekt einer Organisation oder eines Benutzers) oder Besitzer/Nummer.',
      '项目地址（组织或用户的项目），或 所有者/编号。',
      '專案位址（組織或使用者的專案），或 擁有者/編號。',
    ),
  }),
  githubToken: t.string({
    secret: true,
    label: L('GitHub token', 'Token de GitHub', 'GitHub-Token', 'GitHub 令牌', 'GitHub 權杖'),
    help: L(
      'Classic with read:project (and repo for private repositories), or fine-grained with Projects: read. Empty: the gh CLI’s login (gh auth refresh -s read:project).',
      'Clásico con read:project (y repo para repositorios privados), o fine-grained con Projects: read. Vacío: la sesión del CLI gh (gh auth refresh -s read:project).',
      'Klassisch mit read:project (und repo für private Repositorys) oder fine-grained mit Projects: read. Leer: die Anmeldung der gh-CLI (gh auth refresh -s read:project).',
      '经典令牌需 read:project（私有仓库另需 repo），或细粒度令牌需 Projects: read。留空：使用 gh CLI 的登录（gh auth refresh -s read:project）。',
      '傳統權杖需 read:project（私有儲存庫另需 repo），或細粒度權杖需 Projects: read。留空：使用 gh CLI 的登入（gh auth refresh -s read:project）。',
    ),
  }),
  githubField: t.string({
    default: 'Status',
    advanced: true,
    label: L('Columns from the field', 'Columnas del campo', 'Spalten aus dem Feld', '列来自字段', '欄來自欄位'),
    help: L('A single-select field of the project. Default: Status.', 'Un campo de selección única del proyecto. Por defecto: Status.', 'Ein Einfachauswahl-Feld des Projekts. Standard: Status.', '项目中的单选字段。默认：Status。', '專案中的單選欄位。預設：Status。'),
  }),
  githubIterationField: t.string({
    default: 'Iteration',
    advanced: true,
    label: L('Iteration field', 'Campo de iteración', 'Iterationsfeld', '迭代字段', '迭代欄位'),
    help: L('For the sprint’s progress. Default: Iteration.', 'Para el avance del sprint. Por defecto: Iteration.', 'Für den Fortschritt des Sprints. Standard: Iteration.', '用于冲刺进度。默认：Iteration。', '用於衝刺進度。預設：Iteration。'),
  }),
  githubHost: t.string({
    advanced: true,
    risk: 'network',
    placeholder: 'github.com',
    label: L('GitHub host', 'Host de GitHub', 'GitHub-Host', 'GitHub 主机', 'GitHub 主機'),
    help: L('Empty: github.com. A GitHub Enterprise Server’s host otherwise.', 'Vacío: github.com. Si no, el host de un GitHub Enterprise Server.', 'Leer: github.com. Sonst der Host eines GitHub Enterprise Server.', '留空：github.com。否则填写 GitHub Enterprise Server 的主机。', '留空：github.com。否則填寫 GitHub Enterprise Server 的主機。'),
  }),
  ghBin: t.string({ default: 'gh', format: 'path', risk: 'exec', advanced: true, label: L('gh command', 'Comando gh', 'gh-Befehl', 'gh 命令', 'gh 指令') }),
  gitlabGroup: t.string({
    placeholder: 'acme/platform',
    label: L('GitLab group or project', 'Grupo o proyecto de GitLab', 'GitLab-Gruppe oder -Projekt', 'GitLab 群组或项目', 'GitLab 群組或專案'),
    help: L(
      'Its path (acme, acme/platform, acme/platform/web) or a board’s address. A group’s board shows the issues of its subgroups too.',
      'Su ruta (acme, acme/plataforma, acme/plataforma/web) o la dirección de un tablero. El tablero de un grupo muestra también las incidencias de sus subgrupos.',
      'Sein Pfad (acme, acme/plattform, acme/plattform/web) oder die Adresse eines Boards. Das Board einer Gruppe zeigt auch die Issues ihrer Untergruppen.',
      '路径（acme、acme/platform、acme/platform/web）或看板地址。群组看板也会显示其子群组的议题。',
      '路徑（acme、acme/platform、acme/platform/web）或看板位址。群組看板也會顯示其子群組的議題。',
    ),
  }),
  gitlabToken: t.string({
    secret: true,
    label: L('GitLab token', 'Token de GitLab', 'GitLab-Token', 'GitLab 令牌', 'GitLab 權杖'),
    help: L(
      'A personal, group or project access token with read_api. Empty: glab’s login for the host.',
      'Un token de acceso personal, de grupo o de proyecto con read_api. Vacío: la sesión de glab para ese host.',
      'Ein persönliches, Gruppen- oder Projekt-Zugriffstoken mit read_api. Leer: die Anmeldung von glab für den Host.',
      '具有 read_api 权限的个人、群组或项目访问令牌。留空：使用 glab 在该主机上的登录。',
      '具有 read_api 權限的個人、群組或專案存取權杖。留空：使用 glab 在該主機上的登入。',
    ),
  }),
  gitlabBoard: t.string({
    label: L('GitLab board', 'Tablero de GitLab', 'GitLab-Board', 'GitLab 看板', 'GitLab 看板'),
    help: L('Its name or id. Empty: the first.', 'Su nombre o id. Vacío: el primero.', 'Sein Name oder seine ID. Leer: das erste.', '名称或 ID。留空：第一个。', '名稱或 ID。留空：第一個。'),
  }),
  gitlabHost: t.string({
    risk: 'network',
    placeholder: 'gitlab.com',
    label: L('GitLab host', 'Host de GitLab', 'GitLab-Host', 'GitLab 主机', 'GitLab 主機'),
    help: L('Empty: gitlab.com. A self-managed GitLab’s host otherwise (gitlab.example.com).', 'Vacío: gitlab.com. Si no, el host de tu GitLab propio (gitlab.example.com).', 'Leer: gitlab.com. Sonst der Host einer selbst verwalteten GitLab-Instanz (gitlab.example.com).', '留空：gitlab.com。否则填写自管 GitLab 的主机（gitlab.example.com）。', '留空：gitlab.com。否則填寫自管 GitLab 的主機（gitlab.example.com）。'),
  }),
  gitlabKind: t.enum(['auto', 'group', 'project'] as const, {
    default: 'auto',
    advanced: true,
    label: L('The path is a', 'La ruta es un', 'Der Pfad ist', '路径是', '路徑是'),
    labels: {
      auto: L('Find out', 'Averiguarlo', 'Selbst ermitteln', '自动判断', '自動判斷'),
      group: L('Group', 'Grupo', 'Gruppe', '群组', '群組'),
      project: L('Project', 'Proyecto', 'Projekt', '项目', '專案'),
    },
  }),
  gitlabClosedDays: t.integer({
    default: 14,
    min: 0,
    max: 365,
    unit: 'd',
    advanced: true,
    label: L('Closed list: issues closed in the last', 'Lista Closed: incidencias cerradas en los últimos', 'Liste Closed: Issues, geschlossen in den letzten', 'Closed 列表：最近关闭的议题（天）', 'Closed 清單：最近關閉的議題（天）'),
    help: L('Counted only. 0: no Closed column.', 'Solo se cuentan. 0: sin columna Closed.', 'Nur gezählt. 0: keine Spalte Closed.', '仅计数。0：不显示 Closed 列。', '僅計數。0：不顯示 Closed 欄。'),
  }),
  gitlabTimeInColumn: t.enum(['events', 'updated'] as const, {
    default: 'events',
    advanced: true,
    label: L('GitLab: time in a list from', 'GitLab: tiempo en una lista según', 'GitLab: Zeit in einer Liste aus', 'GitLab：列表停留时间依据', 'GitLab：清單停留時間依據'),
    help: L(
      'Label events: when the list’s label was added (a few requests a read, kept until the issue changes). Last update: no extra requests, shown with ~.',
      'Eventos de etiqueta: cuándo se puso la etiqueta de la lista (unas pocas peticiones por lectura, guardadas hasta que cambie la incidencia). Última actualización: sin peticiones de más, se muestra con ~.',
      'Label-Ereignisse: wann das Label der Liste gesetzt wurde (wenige Anfragen pro Lesen, gemerkt, bis sich das Issue ändert). Letzte Änderung: keine zusätzlichen Anfragen, mit ~ gezeigt.',
      '标签事件：列表标签被添加的时间（每次读取少量请求，议题变更前一直缓存）。最后更新：不增加请求，以 ~ 标示。',
      '標籤事件：清單標籤被加上的時間（每次讀取少量請求，議題變更前一直快取）。最後更新：不增加請求，以 ~ 標示。',
    ),
    labels: {
      events: L('Label events', 'Eventos de etiqueta', 'Label-Ereignisse', '标签事件', '標籤事件'),
      updated: L('Last update', 'Última actualización', 'Letzte Änderung', '最后更新', '最後更新'),
    },
  }),
  glabBin: t.string({ default: 'glab', format: 'path', risk: 'exec', advanced: true, label: L('glab command', 'Comando glab', 'glab-Befehl', 'glab 命令', 'glab 指令') }),
  trelloBoard: t.string({
    placeholder: 'https://trello.com/b/nC8QJJoZ/sprint',
    label: L('Trello board', 'Tablero de Trello', 'Trello-Board', 'Trello 看板', 'Trello 看板'),
    help: L('Its address, or its id.', 'Su dirección, o su id.', 'Seine Adresse oder seine ID.', '看板地址或其 ID。', '看板位址或其 ID。'),
  }),
  trelloKey: t.string({
    secret: true,
    label: L('Trello API key', 'Clave de API de Trello', 'Trello-API-Schlüssel', 'Trello API 密钥', 'Trello API 金鑰'),
    help: L('From a Power-Up of yours at trello.com/apps/admin (Trello Auth tab).', 'De un Power-Up tuyo en trello.com/apps/admin (pestaña Trello Auth).', 'Von einem eigenen Power-Up unter trello.com/apps/admin (Reiter Trello Auth).', '来自你在 trello.com/apps/admin 的 Power-Up（Trello Auth 标签页）。', '來自你在 trello.com/apps/admin 的 Power-Up（Trello Auth 分頁）。'),
  }),
  trelloToken: t.string({
    secret: true,
    label: L('Trello token', 'Token de Trello', 'Trello-Token', 'Trello 令牌', 'Trello 權杖'),
    help: L('Read only: see the README for the authorize address.', 'Solo lectura: la dirección para autorizarlo está en el README.', 'Nur lesen: die Adresse zum Autorisieren steht im README.', '只读：授权地址见 README。', '唯讀：授權位址見 README。'),
  }),
  linearTeam: t.string({
    placeholder: 'ENG',
    label: L('Linear team key', 'Clave del equipo de Linear', 'Linear-Teamschlüssel', 'Linear 团队键', 'Linear 團隊鍵'),
    help: L('The letters in front of its issues (ENG-42 → ENG).', 'Las letras delante de sus incidencias (ENG-42 → ENG).', 'Die Buchstaben vor seinen Issues (ENG-42 → ENG).', '其议题编号前的字母（ENG-42 → ENG）。', '其議題編號前的字母（ENG-42 → ENG）。'),
  }),
  linearKey: t.string({
    secret: true,
    label: L('Linear API key', 'Clave de API de Linear', 'Linear-API-Schlüssel', 'Linear API 密钥', 'Linear API 金鑰'),
    help: L('Personal, from Linear → Settings → Security & access; Read is enough.', 'Personal, de Linear → Settings → Security & access; basta con Read.', 'Persönlich, aus Linear → Settings → Security & access; Read genügt.', '个人密钥，在 Linear → Settings → Security & access 创建；Read 权限即可。', '個人金鑰，在 Linear → Settings → Security & access 建立；Read 權限即可。'),
  }),
  people: t.filter({
    choices: PEOPLE,
    label: L('People (Mine)', 'Personas (Lo mío)', 'Personen (Meins)', '成员（我的）', '成員（我的）'),
    help: L(
      'Whose cards the Mine list shows: logins or usernames, comma-separated. Empty: the account of the credentials.',
      'De quién son las tarjetas de «Lo mío»: logins o nombres de usuario, separados por comas. Vacío: la cuenta de las credenciales.',
      'Wessen Karten die Liste „Meins“ zeigt: Logins oder Benutzernamen, durch Kommas getrennt. Leer: das Konto der Anmeldedaten.',
      '“我的”列表显示谁的卡片：登录名或用户名，用逗号分隔。留空：凭据所属的账号。',
      '「我的」清單顯示誰的卡片：登入名稱或使用者名稱，以逗號分隔。留空：憑證所屬的帳號。',
    ),
  }),
  wipLimits: t.map({
    keyChoices: COLUMNS,
    keyLabel: L('Column', 'Columna', 'Spalte', '列', '欄'),
    valueLabel: L('WIP limit', 'Límite WIP', 'WIP-Limit', 'WIP 上限', 'WIP 上限'),
    label: L('Work-in-progress limits', 'Límites de trabajo en curso', 'Limits für laufende Arbeit', '在制品（WIP）上限', '在製品（WIP）上限'),
    help: L(
      'Most cards each column should hold. Over it: amber. A GitLab list’s own limit (max issues) or a Trello list’s counts when a column isn’t here; 0 removes one.',
      'Cuántas tarjetas debería tener como mucho cada columna. Por encima: ámbar. Si una columna no está aquí cuenta el límite de la propia lista de GitLab (máximo de incidencias) o de Trello; 0 lo quita.',
      'Höchstzahl an Karten je Spalte. Darüber: gelb. Fehlt eine Spalte hier, gilt das Limit der GitLab-Liste (maximale Issues) oder der Trello-Liste selbst; 0 entfernt es.',
      '每列最多应有的卡片数。超过：琥珀色。未在此设置的列使用 GitLab 列表（最大议题数）或 Trello 列表自身的上限；0 表示取消。',
      '每欄最多應有的卡片數。超過：琥珀色。未在此設定的欄使用 GitLab 清單（最大議題數）或 Trello 清單本身的上限；0 表示取消。',
    ),
  }),
  wipAlertExtra: t.integer({
    default: 2,
    min: 0,
    max: 50,
    label: L('Red at this many over the limit', 'Rojo con tantas por encima del límite', 'Rot ab so vielen über dem Limit', '超出上限这么多张时显示红色', '超出上限這麼多張時顯示紅色'),
    help: L('0: over the limit is always amber.', '0: por encima del límite siempre es ámbar.', '0: über dem Limit ist immer gelb.', '0：超出上限时始终为琥珀色。', '0：超出上限時一律為琥珀色。'),
  }),
  alertWip: t.boolean({
    default: false,
    label: L('Alert when a column goes over its limit', 'Avisar cuando una columna pase de su límite', 'Warnen, wenn eine Spalte ihr Limit überschreitet', '某列超出上限时提醒', '某欄超出上限時提醒'),
    help: L('A full-screen notice, once each time.', 'Un aviso a pantalla completa, una vez cada vez.', 'Ein Vollbild-Hinweis, einmal pro Mal.', '全屏提醒，每次一次。', '全螢幕提醒，每次一次。'),
  }),
  doneColumns: t.filter({
    default: DEFAULT_DONE,
    choices: COLUMNS,
    label: L('Done columns', 'Columnas de terminado', 'Erledigt-Spalten', '完成列', '完成欄'),
    help: L(
      'No WIP limit, never stale, not in Mine; they count for the sprint’s progress. Linear’s completed states are always done.',
      'Sin límite WIP, nunca estancadas, fuera de «Lo mío»; cuentan para el avance del sprint. Los estados completados de Linear siempre lo son.',
      'Kein WIP-Limit, nie liegen geblieben, nicht in „Meins“; sie zählen für den Fortschritt des Sprints. Linears abgeschlossene Status sind es immer.',
      '无 WIP 上限、不算停滞、不进入“我的”；计入冲刺进度。Linear 的已完成状态始终算作完成。',
      '無 WIP 上限、不算停滯、不列入「我的」；計入衝刺進度。Linear 的已完成狀態一律算作完成。',
    ),
  }),
  staleDays: t.integer({
    default: 5,
    min: 0,
    max: 365,
    unit: 'd',
    label: L('Stale after (days in a column)', 'Estancada tras (días en una columna)', 'Liegt nach (Tage in einer Spalte)', '停滞天数（在同一列中）', '停滯天數（在同一欄中）'),
    help: L('0: off; only blocked cards are listed.', '0: desactivado; solo se listan las bloqueadas.', '0: aus; nur blockierte Karten werden gezeigt.', '0：关闭；只列出受阻的卡片。', '0：關閉；只列出受阻的卡片。'),
  }),
  blockedLabels: t.filter({
    default: ['blocked'],
    choices: LABELS,
    label: L('Blocked labels', 'Etiquetas de bloqueo', 'Blockiert-Labels', '受阻标签', '受阻標籤'),
    help: L(
      'A card with one of these labels, or in a column of that name, is blocked. Case doesn’t matter.',
      'Una tarjeta con una de estas etiquetas, o en una columna con ese nombre, está bloqueada. Da igual mayúsculas o minúsculas.',
      'Eine Karte mit einem dieser Labels oder in einer Spalte dieses Namens ist blockiert. Groß- und Kleinschreibung egal.',
      '带有这些标签之一，或位于同名列中的卡片视为受阻。不区分大小写。',
      '帶有這些標籤之一，或位於同名欄中的卡片視為受阻。不區分大小寫。',
    ),
  }),
});

export const liveDeps: Deps = {
  fetch: (...a) => fetch(...a),
  exec: async (bin, args, signal) => (await run(bin, args, { ...(signal ? { signal } : {}), timeout: 10_000 })).stdout,
  now: () => Date.now(),
};

const byName = (data: BoardData | undefined): Choice[] =>
  (data?.columns ?? []).filter((c) => c.name).map((c) => ({ value: c.name, label: `${c.name} (${c.count})` }));

export const boardSource = defineSource({
  id: 'board',
  name: L('Kanban board', 'Tablero kanban', 'Kanban-Board', '看板', '看板'),
  description: L(
    'One kanban board: a GitHub project, a GitLab issue board (of a group or a project), a Trello board or a Linear team. Cards per column against their WIP limits, the ones assigned to you and the ones blocked or stuck in a column, and the sprint’s progress. Read every 3 minutes, backing off when the provider asks. Profiles: one per board.',
    'Un tablero kanban: un proyecto de GitHub, un tablero de incidencias de GitLab (de un grupo o un proyecto), un tablero de Trello o un equipo de Linear. Tarjetas por columna frente a sus límites WIP, las asignadas a ti y las bloqueadas o estancadas en una columna, y el avance del sprint. Se lee cada 3 minutos, y espera más si el proveedor lo pide. Perfiles: uno por tablero.',
    'Ein Kanban-Board: ein GitHub-Projekt, ein GitLab-Issue-Board (einer Gruppe oder eines Projekts), ein Trello-Board oder ein Linear-Team. Karten je Spalte gegen ihre WIP-Limits, die dir zugewiesenen und die blockierten oder in einer Spalte liegen gebliebenen, und der Fortschritt des Sprints. Alle 3 Minuten gelesen, mit längeren Pausen, wenn der Anbieter darum bittet. Profile: eines je Board.',
    '一个看板：GitHub 项目、GitLab 议题看板（群组或项目）、Trello 看板或 Linear 团队。每列卡片数与其 WIP 上限对比、分配给你的卡片、受阻或在某列停滞的卡片，以及冲刺进度。每 3 分钟读取一次，服务方要求时会延后。配置文件：每个看板一个。',
    '一個看板：GitHub 專案、GitLab 議題看板（群組或專案）、Trello 看板或 Linear 團隊。每欄卡片數與其 WIP 上限對比、指派給你的卡片、受阻或在某欄停滯的卡片，以及衝刺進度。每 3 分鐘讀取一次，服務方要求時會延後。設定檔：每個看板一個。',
  ),
  options: sourceOptions,
  // Polite: GraphQL has no ETags, and a board doesn't change by the minute.
  intervalMs: 3 * 60_000,
  minIntervalMs: 2 * 60_000,
  timeoutMs: 60_000,
  background: true,
  profiles: true,
  // Each profile its own client, backoff and last data: `ctx.profile`.
  read: (ctx) => readBoard(ctx.options as Options, { ...liveDeps, log: (m) => ctx.log(m) }, ctx.profile, ctx.signal),
  demo: ({ now }) => demoData(now),
  alerts: ({ data, options }) => wipAlerts(data, options as Options),
  choices: {
    columns: (data) => byName(data),
    labels: (data) => (data?.knownLabels ?? []).map((l) => ({ value: l })),
    people: (data) => (data?.knownPeople ?? []).map((p) => ({ value: p })),
  },
});
