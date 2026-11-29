/**
 * Your kanban board at a glance: cards per column against their WIP
 * limits, what is assigned to you, and what is blocked or stuck in a
 * column, with the sprint's progress. From a GitHub project (v2), a GitLab
 * issue board (a group's or a project's), a Trello board or a Linear team; the providers are modules under `providers/`, and
 * the source has profiles, so several boards can be on the panel at once.
 */
import { definePlugin } from '@kiosko/sdk';
import { L, LANGUAGES } from './i18n.ts';
import { PROVIDER_IDS, PROVIDERS } from './providers/index.ts';
import { boardSource, VERSION } from './source.ts';
import { board } from './widget-board.ts';
import { mine, stale } from './widget-lists.ts';

export { PROVIDERS } from './providers/index.ts';
export { boardSource } from './source.ts';
export { board } from './widget-board.ts';
export { mine, stale } from './widget-lists.ts';

export default definePlugin({
  id: 'board',
  name: L('Kanban board', 'Tablero kanban', 'Kanban-Board', '看板', '看板'),
  version: VERSION,
  description: L(
    'Your kanban board at a glance: cards per column with work-in-progress limits (amber over, red far over), what is assigned to you, and what is blocked or stuck in a column, with the sprint’s progress. GitHub Projects, GitLab issue boards (a group’s or a project’s, gitlab.com or self-managed), Trello or Linear; one profile per board.',
    'Tu tablero kanban de un vistazo: tarjetas por columna con límites de trabajo en curso (ámbar por encima, rojo muy por encima), lo que tienes asignado y lo bloqueado o estancado en una columna, con el avance del sprint. GitHub Projects, tableros de incidencias de GitLab (de un grupo o un proyecto, gitlab.com o propio), Trello o Linear; un perfil por tablero.',
    'Dein Kanban-Board auf einen Blick: Karten je Spalte mit WIP-Limits (gelb darüber, rot weit darüber), was dir zugewiesen ist und was blockiert ist oder in einer Spalte liegen bleibt, mit dem Fortschritt des Sprints. GitHub Projects, GitLab-Issue-Boards (einer Gruppe oder eines Projekts, gitlab.com oder selbst verwaltet), Trello oder Linear; ein Profil je Board.',
    '一眼看清你的看板：每列卡片数及在制品（WIP）上限（超出为琥珀色，远超为红色）、分配给你的卡片、受阻或在某列停滞的卡片，以及冲刺进度。支持 GitHub Projects、GitLab 议题看板（群组或项目，gitlab.com 或自管实例）、Trello 和 Linear；每个看板一个配置文件。',
    '一眼看清你的看板：每欄卡片數及在製品（WIP）上限（超出為琥珀色，遠超為紅色）、指派給你的卡片、受阻或在某欄停滯的卡片，以及衝刺進度。支援 GitHub Projects、GitLab 議題看板（群組或專案，gitlab.com 或自管執行個體）、Trello 和 Linear；每個看板一個設定檔。',
  ),
  author: 'Loksly',
  license: 'MIT',
  homepage: 'https://github.com/kiosko-lcd/kiosko-plugin-board#readme',
  repository: 'https://github.com/kiosko-lcd/kiosko-plugin-board',
  icon: 'square-kanban',
  sdk: '^0.2.0',
  platforms: ['linux', 'darwin', 'win32'],
  languages: LANGUAGES,
  // `user`: a GitHub Enterprise Server or self-managed GitLab host, if the user sets one.
  permissions: { network: [...new Set(PROVIDER_IDS.flatMap((id) => PROVIDERS[id].hosts)), 'user'], exec: ['gh', 'glab'] },
  resources: { memoryMb: 20, cpu: 'low' },
  widgets: [board, mine, stale],
  sources: [boardSource],
});
