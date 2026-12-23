/**
 * "Mine" and "Stale": two lists of cards with the shared list options.
 * Mine: your cards and the column each is in, furthest along first. Stale:
 * the blocked ones (red) and the ones in a column for `staleDays` or more
 * (amber), with how long; it passes its turn while there are none.
 */
import { defineWidget, listLayout, listOptions, t, type Graphics } from '@kiosko/sdk';
import { clamp, clipped, columnName, dataOf, dot, drawEmptyList, drawMoreRows, drawState, MIN_PX, SOURCE, type Ctx } from './common.ts';
import { demoData } from './demo.ts';
import { L } from './i18n.ts';
import { BLOCKED, DAYS, DAYS_IN, fill, NOTHING_MINE, NOTHING_STUCK } from './labels.ts';
import type { Card } from './types.ts';

const SIZES = { 'one-line': { min: 22, max: 40 }, detailed: { min: 40, max: 64 } };

interface RowSpec {
  /** The dot's colour, or none. */
  dot?: (c: Card) => string | null;
  /** The bit on the right of the first line. */
  right: (c: Card) => { text: string; color: string; optional?: boolean };
  /** The second line of a detailed row. */
  detail: (c: Card) => string;
}

/** How many side-by-side columns of rows a box takes: a wide strip lays the list out in up to four. */
export const listColumns = (box: { w: number; h: number }): number => (box.w >= 600 && box.w >= box.h * 3 ? Math.min(4, Math.floor(box.w / 320)) : 1);

/** In side-by-side columns there are few rows to each: they may be twice as tall. */
const STRIP_SIZES = { 'one-line': SIZES['one-line'], detailed: { min: 40, max: 128 } };

function drawCards(g: Graphics, ctx: Ctx, cards: Card[], total: number, spec: RowSpec): void {
  const most = listColumns(ctx.box);
  const opts = ctx.options as { rows?: number; layout?: string };
  if (most <= 1 || cards.length <= 1) return drawColumn(g, ctx, ctx.box, opts, cards, total, spec);
  // A strip: the cards in two to four columns, no more than rows of 64 px need, rows the same height in all;
  // the last one says how many are left.
  const gap = Math.max(16, Math.round(ctx.box.w * 0.025));
  const wOf = (k: number) => (ctx.box.w - gap * (k - 1)) / k;
  const rowsFit = Math.max(1, listLayout({ ...ctx.box, w: wOf(most) }, 1000, { rows: 0 }, { sizes: SIZES, auto: autoLayout }).shown);
  const per = opts.rows && opts.rows > 0 ? opts.rows : Math.min(rowsFit, Math.max(Math.ceil(cards.length / most), Math.min(Math.ceil(cards.length / 2), Math.floor(ctx.box.h / 64))));
  const k = Math.min(most, Math.ceil(cards.length / per));
  const w = wOf(k);
  for (let j = 0, at = 0; j < k && at < cards.length; j++) {
    const box = { x: ctx.box.x + j * (w + gap), y: ctx.box.y, w, h: ctx.box.h };
    const last = j === k - 1;
    const slice = last ? cards.slice(at) : cards.slice(at, at + per);
    drawColumn(g, ctx, box, { ...opts, rows: per }, slice, last ? total - at : slice.length, spec, STRIP_SIZES);
    at += slice.length;
  }
}

const autoLayout = (b: { w: number; h: number }, n: number): 'one-line' | 'detailed' => (b.h / Math.max(n, 1) >= 48 && b.w >= 200 ? 'detailed' : 'one-line');

function drawColumn(g: Graphics, ctx0: Ctx, box: Ctx['box'], opts: { rows?: number; layout?: string }, cards: Card[], total: number, spec: RowSpec, sizes = SIZES): void {
  const ctx = { ...ctx0, box };
  const { kit, theme } = ctx;
  const c = theme.colors;
  const plan = listLayout(box, cards.length, opts, {
    sizes,
    auto: autoLayout,
    minRows: 3,
  });
  // Text also kept in proportion to the width: a narrow tile gets more of each title.
  const ts = clamp(Math.min(plan.textSize, box.w / 11), MIN_PX, Math.max(22, box.w / 22));
  const ds = clamp(Math.min(plan.detailSize, box.w / 14), MIN_PX, Math.max(16, ts * 0.7));
  const narrow = box.w < 240;
  const indent = spec.dot ? Math.round(ts * 0.9) : 0;
  plan.rows.forEach((row, i) => {
    const card = cards[i]!;
    const detailed = plan.layout === 'detailed';
    const block = detailed ? ts + ds * 1.3 : ts;
    const top = row.y + (row.h - block) / 2;
    const base = top + ts * 0.85;
    const col = spec.dot?.(card);
    if (col) dot(g, row.x + indent * 0.35, base - ts * 0.32, Math.max(2.5, ts * 0.22), col);
    const r = spec.right(card);
    const fR = { size: detailed ? ds : clamp(Math.round(ts * 0.85), MIN_PX, Math.max(18, Math.round(ts * 0.8))), family: theme.fonts.sans, color: r.color, align: 'right' as const };
    const room = row.w * (narrow ? 0.34 : 0.45);
    // In a narrow row a word that doesn't fit gives way when the dot already says it ("blocked" in red).
    const right = r.optional && kit.measureTracked(g, r.text, fR) > room ? '' : kit.truncate(g, r.text, room, fR);
    const rw = right ? kit.measureTracked(g, right, fR) : 0;
    if (right) kit.drawTracked(g, right, row.x + row.w, base, fR);
    const fT = { size: ts, family: theme.fonts.sans, color: c.ink };
    kit.drawTracked(g, kit.truncate(g, card.title, Math.max(0, row.w - indent - rw - (rw ? ts * 0.6 : 0)), fT), row.x + indent, base, fT);
    if (detailed) {
      const fD = { size: ds, family: theme.fonts.sans, color: c.inkDim };
      kit.drawTracked(g, kit.truncate(g, spec.detail(card), Math.max(0, row.w - indent), fD), row.x + indent, base + ds * 1.3, fD);
    }
  });
  drawMoreRows(g, ctx, plan, total - cards.length, indent);
}

const join = (parts: (string | undefined | null | false)[]) => parts.filter(Boolean).join(' · ');
/** "8 d", or "~8 d" when counted from its last update rather than from when it entered the column. */
const daysText = (ctx: Ctx, c: Card) => (c.days === null ? '' : `${c.approx ? '~' : ''}${fill(ctx.t(DAYS), { n: c.days })}`);

export const mine = defineWidget({
  id: 'mine',
  name: L('Mine', 'Lo mío', 'Meins', '我的卡片', '我的卡片'),
  description: L(
    'The cards assigned to you (or to the people set in the source) and the column each is in, furthest along first. Done columns are left out.',
    'Las tarjetas asignadas a ti (o a las personas de la fuente) y la columna en la que está cada una, las más avanzadas primero. Sin las columnas de terminado.',
    'Die dir (oder den in der Datenquelle eingetragenen Personen) zugewiesenen Karten und ihre Spalte, die am weitesten fortgeschrittenen zuerst. Ohne Erledigt-Spalten.',
    '分配给你（或数据源中设置的成员）的卡片及其所在列，进度最靠前的排在最前。不含完成列。',
    '指派給你（或資料來源中設定的成員）的卡片及其所在欄，進度最前面的排在最前。不含完成欄。',
  ),
  icon: 'user-check',
  category: 'productivity',
  tags: ['kanban', 'board', 'tasks', 'github', 'trello', 'linear'],
  size: { min: { w: 160, h: 44 }, preferred: { w: 320, h: 200 } },
  sources: [SOURCE],
  options: t.object({ ...listOptions({ layouts: ['one-line', 'detailed'] }) }),
  empty: ({ sources }) => {
    const d = dataOf(sources);
    return !!d && (d.state === 'unconfigured' || d.mine.length === 0);
  },
  render(g, ctx) {
    clipped(g, ctx, () => {
      const d = dataOf(ctx.sources);
      if (drawState(g, ctx, d)) return;
      if (!d.mine.length) return drawEmptyList(g, ctx, ctx.t(NOTHING_MINE));
      const c = ctx.theme.colors;
      drawCards(g, ctx, d.mine, d.mineTotal, {
        right: (card) => ({ text: columnName(ctx, card.column, card.columnBuiltin), color: card.blocked ? c.alert : c.inkDim }),
        detail: (card) => join([card.ref, card.blocked ? ctx.t(BLOCKED) : '', daysText(ctx, card), card.assignees.length > 1 ? card.assignees.join(', ') : '']),
      });
    });
  },
  demo: ({ now }) => ({ sources: { [SOURCE]: demoData(now) } }),
});

export const stale = defineWidget({
  id: 'stale',
  name: L('Blocked and stale', 'Bloqueadas y estancadas', 'Blockiert und liegen geblieben', '受阻与停滞', '受阻與停滯'),
  description: L(
    'Cards labelled blocked (red) and cards in one column for too many days (amber), the blocked first, then the longest waiting. Passes its turn while there are none.',
    'Tarjetas con la etiqueta de bloqueo (en rojo) y tarjetas demasiados días en una columna (en ámbar), primero las bloqueadas y luego las que más llevan esperando. Cede su turno mientras no haya ninguna.',
    'Als blockiert markierte Karten (rot) und Karten, die zu viele Tage in einer Spalte liegen (gelb), zuerst die blockierten, dann die am längsten wartenden. Gibt ihren Platz ab, solange es keine gibt.',
    '带受阻标签的卡片（红色）和在同一列停留过久的卡片（琥珀色），先列受阻的，再按等待时长排列。没有时让出位置。',
    '帶受阻標籤的卡片（紅色）和在同一欄停留過久的卡片（琥珀色），先列受阻的，再依等待時長排列。沒有時讓出位置。',
  ),
  icon: 'hourglass',
  category: 'productivity',
  tags: ['kanban', 'board', 'blocked', 'stale', 'github', 'trello', 'linear'],
  size: { min: { w: 160, h: 44 }, preferred: { w: 320, h: 200 } },
  sources: [SOURCE],
  options: t.object({ ...listOptions({ layouts: ['one-line', 'detailed'] }) }),
  empty: ({ sources }) => {
    const d = dataOf(sources);
    return !!d && (d.state === 'unconfigured' || d.stuck.length === 0);
  },
  render(g, ctx) {
    clipped(g, ctx, () => {
      const d = dataOf(ctx.sources);
      if (drawState(g, ctx, d)) return;
      if (!d.stuck.length) return drawEmptyList(g, ctx, ctx.t(NOTHING_STUCK));
      const c = ctx.theme.colors;
      drawCards(g, ctx, d.stuck, d.stuckTotal, {
        dot: (card) => (card.blocked ? c.alert : c.warn),
        right: (card) => (card.blocked ? { text: ctx.t(BLOCKED), color: c.alert, optional: true } : { text: daysText(ctx, card), color: c.warn }),
        detail: (card) => join([card.days !== null ? fill(ctx.t(DAYS_IN), { n: `${card.approx ? '~' : ''}${card.days}`, col: columnName(ctx, card.column, card.columnBuiltin) }) : columnName(ctx, card.column, card.columnBuiltin), card.ref, card.assignees.join(', ')]),
      });
    });
  },
  demo: ({ now }) => ({ sources: { [SOURCE]: demoData(now) } }),
});
