/**
 * "Board": cards per column, as bars against the WIP limits (a row per
 * column in a tall tile, a cell per column in a wide one) or as a line of
 * counts in a small one. Over its limit a column turns amber, and red far
 * over it; the limit is the tick on its bar and the number after the slash.
 * The sprint's progress, when the board has one, closes it.
 */
import { defineWidget, matchFilter, t, type Graphics } from '@kiosko/sdk';
import { clamp, clipped, columnName, dataOf, drawMessage, drawState, MIN_PX, rect, SOURCE, wipColor, type Ctx } from './common.ts';
import { demoData } from './demo.ts';
import { L } from './i18n.ts';
import { DONE_OF, ENDS_TODAY, fill, LEFT, NO_COLUMNS } from './labels.ts';
import type { BoardData, Column, Cycle } from './types.ts';

const DAY = 86_400_000;

export const boardOptions = t.object({
  style: t.enum(['auto', 'bars', 'counts'] as const, {
    default: 'auto',
    label: L('Style', 'Estilo', 'Stil', '样式', '樣式'),
    help: L(
      'Automatic: bars where they fit, a line of counts in a small tile.',
      'Automático: barras donde caben, una línea de cifras en una tesela pequeña.',
      'Automatisch: Balken, wo sie passen, eine Zeile mit Zahlen in einer kleinen Kachel.',
      '自动：空间足够时显示条形，小格子里显示一行数字。',
      '自動：空間足夠時顯示長條，小方格裡顯示一列數字。',
    ),
    labels: {
      auto: L('Automatic', 'Automático', 'Automatisch', '自动', '自動'),
      bars: L('Bars', 'Barras', 'Balken', '条形', '長條'),
      counts: L('Counts', 'Cifras', 'Zahlen', '数字', '數字'),
    },
  }),
  hideColumns: t.filter({
    choices: { source: SOURCE, list: 'columns' },
    label: L('Columns to leave out', 'Columnas que no se muestran', 'Ausgeblendete Spalten', '不显示的列', '不顯示的欄'),
  }),
  showCycle: t.boolean({
    default: true,
    label: L('Show the sprint’s progress', 'Mostrar el avance del sprint', 'Fortschritt des Sprints zeigen', '显示冲刺进度', '顯示衝刺進度'),
    help: L('GitHub’s and GitLab’s current iteration (else GitLab’s milestone under way), Linear’s active cycle.', 'La iteración actual de GitHub y de GitLab (si no, el hito en curso de GitLab), el ciclo activo de Linear.', 'Die aktuelle Iteration bei GitHub und GitLab (sonst der laufende Meilenstein bei GitLab), der aktive Zyklus bei Linear.', 'GitHub 和 GitLab 的当前迭代（否则为 GitLab 进行中的里程碑）、Linear 的活动周期。', 'GitHub 和 GitLab 的目前迭代（否則為 GitLab 進行中的里程碑）、Linear 的進行中週期。'),
  }),
});

type Opts = { style: 'auto' | 'bars' | 'counts'; hideColumns: string[]; showCycle: boolean };

export const shownColumns = (d: BoardData, o: Pick<Opts, 'hideColumns'>): Column[] =>
  d.columns.filter((c) => !(o.hideColumns.some((p) => p.trim()) && matchFilter(c.name, o.hideColumns)));

export type Style = 'rows' | 'cells' | 'counts';

/** In cells, the sprint gets one of its own when every cell stays at least 72 px wide. */
const cycleCell = (w: number, n: number): boolean => w / (n + 1) >= 72;

/** Which drawing fits: rows of ≥ 22 px in a tall-ish tile, cells of ≥ 64 px in a wide one, else counts. */
export function pickStyle(box: { w: number; h: number }, n: number, cycle: boolean, want: Opts['style'] = 'auto'): Style {
  const rows = n + (cycle ? 1 : 0);
  const cells = n + (cycle && cycleCell(box.w, n) ? 1 : 0);
  const rowsFit = box.h / rows >= 22;
  const cellsFit = box.w / cells >= 64 && box.h >= 40;
  if (want === 'counts') return 'counts';
  if (want === 'bars') return rowsFit && (box.h >= box.w * 0.5 || !cellsFit) ? 'rows' : cellsFit ? 'cells' : box.h >= box.w * 0.6 ? 'rows' : 'cells';
  if (rowsFit && (box.h >= box.w * 0.5 || !cellsFit)) return 'rows';
  if (cellsFit) return 'cells';
  return 'counts';
}

const countText = (c: Column) => ({ count: String(c.count), limit: c.limit !== null ? `/${c.limit}` : '' });

function cycleWords(ctx: Ctx, cy: Cycle): { pct: string; done: string; left: string } {
  const days = Math.ceil((cy.endsAt - ctx.now) / DAY);
  const pct = cy.progress === null ? '–' : `${Math.round(cy.progress * 100)}%`;
  return {
    pct,
    done: cy.total > 0 ? fill(ctx.t(DONE_OF), { done: cy.done, total: cy.total }) : '',
    left: days > 0 ? fill(ctx.t(LEFT), { n: days }) : ctx.t(ENDS_TODAY),
  };
}

/** A bar of `value` out of `scale`, its track, and a tick at `limit`. */
function drawBar(g: Graphics, ctx: Ctx, x: number, y: number, w: number, h: number, value: number, scale: number, color: string, limit: number | null): void {
  const c = ctx.theme.colors;
  g.save();
  g.globalAlpha = 0.35;
  rect(g, x, y, w, h, c.inkFaint);
  g.restore();
  rect(g, x, y, (w * Math.min(value, scale)) / scale, h, color);
  if (limit !== null && limit > 0) {
    const tx = x + Math.min(w - 2, (w * limit) / scale);
    rect(g, tx, y - 2, 2, h + 4, c.ink);
  }
}

function drawRows(g: Graphics, ctx: Ctx, cols: Column[], cycle: Cycle | null, scale: number): void {
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  const n = cols.length + (cycle ? 1 : 0);
  // Rows, text and bars grow with the tile, in proportion to its width: in a tall one the bars take the room.
  const rowH = clamp(box.h / n, 20, Math.max(46, box.w * 0.35));
  const size = clamp(Math.round(rowH * 0.42), MIN_PX, Math.max(18, Math.round(box.w * 0.055)));
  const barH = rowH >= 28 ? clamp(Math.round(rowH * 0.14), 3, Math.max(6, box.w * 0.05)) : 0;
  // Text and bar as one block, centred in the row.
  const block = size + (barH ? size * 0.35 + barH : 0);
  cols.forEach((col, i) => {
    const y0 = box.y + i * rowH + (rowH - block) / 2;
    const base = y0 + size * 0.85;
    const { count, limit } = countText(col);
    const fCount = { size, family: theme.fonts.sansBold, color: col.done ? c.inkDim : wipColor(ctx, col.level, c.ink), align: 'right' as const };
    const fLimit = { size, family: theme.fonts.sans, color: c.inkDim, align: 'right' as const };
    const right = box.x + box.w;
    const lw = limit ? kit.measureTracked(g, limit, fLimit) : 0;
    if (limit) kit.drawTracked(g, limit, right, base, fLimit);
    kit.drawTracked(g, count, right - lw, base, fCount);
    const cw = kit.measureTracked(g, count, fCount) + lw;
    const fName = { size, family: theme.fonts.sans, color: col.done ? c.inkDim : c.ink };
    kit.drawTracked(g, kit.truncate(g, columnName(ctx, col.name, col.builtin), Math.max(0, box.w - cw - size * 0.6), fName), box.x, base, fName);
    if (barH) drawBar(g, ctx, box.x, y0 + size * 1.35, box.w, barH, col.count, scale, col.done ? c.inkFaint : wipColor(ctx, col.level, c.inkDim), col.limit);
  });
  if (cycle) {
    const w = cycleWords(ctx, cycle);
    const y0 = box.y + cols.length * rowH + (rowH - block) / 2;
    const base = y0 + size * 0.85;
    const fPct = { size, family: theme.fonts.sansBold, color: c.ink, align: 'right' as const };
    kit.drawTracked(g, w.pct, box.x + box.w, base, fPct);
    const pw = kit.measureTracked(g, w.pct, fPct);
    const fName = { size, family: theme.fonts.sans, color: c.inkDim };
    const text = [cycle.name, box.w >= 240 ? w.left : ''].filter(Boolean).join(' · ');
    kit.drawTracked(g, kit.truncate(g, text, Math.max(0, box.w - pw - size * 0.6), fName), box.x, base, fName);
    if (barH) drawBar(g, ctx, box.x, y0 + size * 1.35, box.w, barH, cycle.progress ?? 0, 1, c.accent, null);
  }
}

function drawCells(g: Graphics, ctx: Ctx, cols: Column[], cycle: Cycle | null, scale: number): void {
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  const withCycle = !!cycle && cycleCell(box.w, cols.length);
  const k = cols.length + (withCycle ? 1 : 0);
  const gap = clamp(Math.round(box.w * 0.025), 4, 40);
  const cw = (box.w - gap * (k - 1)) / k;
  const H = box.h;
  const nameSize = clamp(Math.round(Math.min(H * 0.17, cw / 7)), MIN_PX, Math.max(20, Math.round(H * 0.11)));
  const barH = H >= 60 ? clamp(Math.round(H * 0.06), 3, Math.max(8, H * 0.05)) : 0;
  const room = H - nameSize * 1.35 - (barH ? barH + 8 : 2);
  const big = clamp(Math.round(room * 0.82), MIN_PX, Math.max(72, Math.round(H * 0.5)));
  const afterSize = Math.max(MIN_PX, Math.round(big * 0.38));
  const fAfter = { size: afterSize, family: theme.fonts.sans, color: c.inkDim };
  const sizeOf = (value: string, after: string) => kit.fitSize(g, value, Math.max(1, cw * 0.94 - (after ? kit.measureTracked(g, after, fAfter) + 2 : 0)), { size: big, family: theme.fonts.sansBold }, MIN_PX);
  // The counts all at one size: a "4/3" smaller than the "7" next to it would read as less.
  const counts = Math.min(...cols.map((col) => sizeOf(String(col.count), countText(col).limit)));
  const cell = (i: number, name: string, nameColor: string, value: string, valueColor: string, after: string, bar: () => void, optional = false) => {
    const x = box.x + i * (cw + gap);
    const fName = { size: nameSize, family: theme.fonts.sans, color: nameColor };
    kit.drawTracked(g, kit.truncate(g, name, cw, fName), x, box.y + nameSize * 0.95, fName);
    let size = Math.min(counts, sizeOf(value, after));
    // What follows a number only if the number keeps most of its size: "8 d left" gives way, a limit stays.
    if (optional && after && size < counts * 0.8) {
      after = '';
      size = Math.min(counts, sizeOf(value, after));
    }
    const aw = after ? kit.measureTracked(g, after, fAfter) : 0;
    const base = box.y + nameSize * 1.35 + (room + counts * 0.72) / 2;
    const vw = kit.drawTracked(g, value, x, base, { size, family: theme.fonts.sansBold, color: valueColor });
    if (after && vw + 2 + aw <= cw) kit.drawTracked(g, after, x + vw + 2, base, fAfter);
    if (barH) bar();
    return x;
  };
  cols.forEach((col, i) => {
    const { count, limit } = countText(col);
    const x = box.x + i * (cw + gap);
    cell(i, columnName(ctx, col.name, col.builtin), col.done ? c.inkDim : c.inkDim, count, col.done ? c.inkDim : wipColor(ctx, col.level, c.ink), limit, () =>
      drawBar(g, ctx, x, box.y + H - barH - 2, cw, barH, col.count, scale, col.done ? c.inkFaint : wipColor(ctx, col.level, c.inkDim), col.limit),
    );
  });
  if (withCycle && cycle) {
    const w = cycleWords(ctx, cycle);
    const i = cols.length;
    const x = box.x + i * (cw + gap);
    cell(i, cycle.name, c.inkDim, w.pct, c.ink, ` ${w.left}`, () => drawBar(g, ctx, x, box.y + H - barH - 2, cw, barH, cycle.progress ?? 0, 1, c.accent, null), true);
  }
}

interface Chip {
  name: string;
  value: string;
  after: string;
  color: string;
}

function drawCounts(g: Graphics, ctx: Ctx, cols: Column[], cycle: Cycle | null): void {
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  const chipOf = (col: Column): Chip => {
    const { count, limit } = countText(col);
    return { name: columnName(ctx, col.name, col.builtin), value: count, after: limit, color: col.done ? c.inkDim : wipColor(ctx, col.level, c.ink) };
  };
  const all = cols.map(chipOf);
  const cycleChip: Chip[] = cycle ? [{ name: cycle.name, value: cycleWords(ctx, cycle).pct, after: '', color: c.ink }] : [];
  // What to keep when it doesn't all fit: everything, then without the sprint, then without the done columns.
  const sets = [[...all, ...cycleChip], all, cols.filter((x) => !x.done).map(chipOf)].filter((x, i, a) => x.length && (i === 0 || x.length < a[i - 1]!.length));
  const widths = (chips: Chip[], size: number) =>
    chips.map((ch) => {
      const fN = { size, family: theme.fonts.sans };
      return kit.measureTracked(g, ch.name, fN) + size * 0.35 + kit.measureTracked(g, ch.value, { size, family: theme.fonts.sansBold }) + (ch.after ? kit.measureTracked(g, ch.after, fN) : 0);
    });
  /** Lays chips in lines; null if they need more than `maxLines`. */
  const flow = (ws: number[], gap: number, maxLines: number): number[][] | null => {
    const lines: number[][] = [[]];
    let x = 0;
    ws.forEach((w, i) => {
      const line = lines[lines.length - 1]!;
      if (line.length && x + gap + w > box.w) {
        lines.push([i]);
        x = w;
      } else {
        line.push(i);
        x += (line.length > 1 ? gap : 0) + w;
      }
    });
    return lines.length <= maxLines && ws.every((w) => w <= box.w) ? lines : null;
  };
  const top = clamp(Math.round(Math.min(box.h * 0.3, 24)), MIN_PX, 24);
  let chips: Chip[] = sets[sets.length - 1] ?? [];
  let size = MIN_PX;
  let lines: number[][] | null = null;
  let nameMax = Infinity;
  for (const set of sets) {
    for (let s = top; s >= MIN_PX && !lines; s--) {
      lines = flow(widths(set, s), s * 0.9, Math.max(1, Math.floor(box.h / (s * 1.35))));
      if (lines) {
        size = s;
        chips = set;
      }
    }
    if (lines) break;
  }
  if (!lines) {
    // Even at the smallest size the fewest don't fit: the same width for every chip, names cut short.
    const maxLines = Math.max(1, Math.floor(box.h / (size * 1.35)));
    const perLine = Math.ceil(chips.length / maxLines);
    const slot = box.w / perLine;
    nameMax = Math.max(0, slot - size * 0.9 - Math.max(...chips.map((ch) => kit.measureTracked(g, ch.value + ch.after, { size, family: theme.fonts.sansBold }))) - size * 0.35);
    if (nameMax < size * 2) {
      // Not even two letters of each name: the numbers alone, in the board's order, as big as they fit.
      nameMax = 0;
      for (let s = clamp(Math.round(box.h * 0.6), MIN_PX, 40); s > size; s--) {
        if (chips.reduce((sum, ch) => sum + kit.measureTracked(g, ch.value, { size: s, family: theme.fonts.sansBold }) + (ch.after ? kit.measureTracked(g, ch.after, { size: s, family: theme.fonts.sans }) : 0) + s * 0.9, -s * 0.9) > box.w) continue;
        size = s;
        break;
      }
    }
    lines = nameMax === 0 ? [chips.map((_, i) => i)] : Array.from({ length: maxLines }, (_, l) => chips.map((_, i) => i).slice(l * perLine, (l + 1) * perLine)).filter((x) => x.length);
  }
  const lineH = size * 1.35;
  const y0 = box.y + (box.h - lines.length * lineH) / 2;
  const gap = size * 0.9;
  lines.forEach((line, li) => {
    let x = box.x;
    const base = y0 + li * lineH + size * 1.0;
    for (const i of line) {
      const ch = chips[i]!;
      const fN = { size, family: theme.fonts.sans, color: c.inkDim };
      const name = nameMax === Infinity ? ch.name : nameMax === 0 ? '' : kit.truncate(g, ch.name, nameMax, fN);
      x += name ? kit.drawTracked(g, name, x, base, fN) + size * 0.35 : 0;
      x += kit.drawTracked(g, ch.value, x, base, { size, family: theme.fonts.sansBold, color: ch.color });
      if (ch.after) x += kit.drawTracked(g, ch.after, x, base, fN);
      x += gap;
    }
  });
}

export function paintBoard(g: Graphics, ctx: Ctx): void {
  const d = dataOf(ctx.sources);
  if (drawState(g, ctx, d)) return;
  const o = ctx.options as Opts;
  const cols = shownColumns(d, o);
  if (!cols.length) return drawMessage(g, ctx, ctx.t(NO_COLUMNS));
  const cycle = o.showCycle ? d.cycle : null;
  const scale = Math.max(1, ...cols.map((c) => Math.max(c.count, c.limit ?? 0)));
  const style = pickStyle(ctx.box, cols.length, !!cycle, o.style);
  if (style === 'rows') drawRows(g, ctx, cols, cycle, scale);
  else if (style === 'cells') drawCells(g, ctx, cols, cycle, scale);
  else drawCounts(g, ctx, cols, cycle);
}

export const board = defineWidget({
  id: 'board',
  name: L('Board', 'Tablero', 'Board', '看板', '看板'),
  description: L(
    'Cards per column of your kanban board (GitHub, GitLab, Trello, Linear), as bars or counts, against each column’s WIP limit: amber over it, red far over it. The sprint’s progress at the end, where the board has one.',
    'Las tarjetas por columna de tu tablero kanban (GitHub, GitLab, Trello, Linear), en barras o cifras, frente al límite WIP de cada columna: ámbar por encima, rojo muy por encima. Al final, el avance del sprint, si el tablero lo tiene.',
    'Karten je Spalte deines Kanban-Boards (GitHub, GitLab, Trello, Linear), als Balken oder Zahlen, gegen das WIP-Limit jeder Spalte: gelb darüber, rot weit darüber. Am Ende der Fortschritt des Sprints, wenn das Board einen hat.',
    '看板（GitHub、GitLab、Trello、Linear）中每列的卡片数，以条形或数字显示，并与各列的 WIP 上限对比：超出为琥珀色，远超为红色。看板有冲刺时，末尾显示其进度。',
    '看板（GitHub、GitLab、Trello、Linear）中每欄的卡片數，以長條或數字顯示，並與各欄的 WIP 上限對比：超出為琥珀色，遠超為紅色。看板有衝刺時，末尾顯示其進度。',
  ),
  icon: 'square-kanban',
  category: 'productivity',
  tags: ['kanban', 'board', 'wip', 'github', 'trello', 'linear'],
  size: { min: { w: 120, h: 40 }, preferred: { w: 480, h: 200 } },
  sources: [SOURCE],
  options: boardOptions,
  // A board not set up, or with every column left out, has nothing to show: it passes its turn.
  empty: ({ sources, options }) => {
    const d = dataOf(sources);
    return !!d && (d.state === 'unconfigured' || shownColumns(d, options as Opts).length === 0);
  },
  render(g, ctx) {
    clipped(g, ctx, () => paintBoard(g, ctx));
  },
  demo: ({ now }) => ({ sources: { [SOURCE]: demoData(now) } }),
});
