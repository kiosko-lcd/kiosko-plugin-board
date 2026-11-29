/** What the three widgets share: their source, colours, messages and a few drawing helpers. */
import { drawEmpty, drawMore, moreLabel, type Graphics, type ListPlan, type RenderContext } from '@kiosko/sdk';
import { CLOSED, NO_STATUS, NOT_SET_UP, OPEN, READING, SET_UP_HINT } from './labels.ts';
import { SOURCE_ID } from './source.ts';
import type { BoardData, WipLevel } from './types.ts';

export const SOURCE = SOURCE_ID;
/** The smallest text drawn, in px of the box: readable on a panel across the desk. */
export const MIN_PX = 11;

export type Ctx = RenderContext<any, any>;

export const dataOf = (sources: Record<string, unknown>): BoardData | undefined => sources[SOURCE] as BoardData | undefined;

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** A column's colour by its WIP level: amber over, red far over; at the limit and under, plain. */
export function wipColor(ctx: Pick<Ctx, 'theme'>, level: WipLevel, fallback: string): string {
  const c = ctx.theme.colors;
  return level === 'alert' ? c.alert : level === 'warn' ? c.warn : fallback;
}

/** A column's name as painted: GitLab's Open and Closed in the panel's language, GitHub's No Status too. */
export const columnName = (ctx: Pick<Ctx, 't'>, name: string, builtin?: 'open' | 'closed'): string =>
  builtin === 'open' ? ctx.t(OPEN) : builtin === 'closed' ? ctx.t(CLOSED) : name || ctx.t(NO_STATUS);

/** Paints inside the box only, whatever happens. */
export function clipped(g: Graphics, ctx: Ctx, paint: () => void): void {
  const { box } = ctx;
  g.save();
  g.beginPath();
  g.rect(box.x, box.y, box.w, box.h);
  g.clip();
  try {
    paint();
  } finally {
    g.restore();
  }
}

/** A message in the middle of the box, with an optional second line. */
export function drawMessage(g: Graphics, ctx: Ctx, text: string, sub?: string): void {
  const { box, kit, theme } = ctx;
  const c = theme.colors;
  const size = clamp(Math.round(Math.min(box.h * 0.28, box.w / 12)), MIN_PX, 26);
  const subSize = clamp(Math.round(size * 0.7), MIN_PX, 18);
  const font = { size, family: theme.fonts.sans, color: c.inkDim };
  const f2 = { size: subSize, family: theme.fonts.sans, color: c.inkFaint };
  const lines = kit.wrapLines(g, text, box.w, box.h >= size * 3.2 ? 2 : 1, font);
  const subLines = sub ? kit.wrapLines(g, sub, box.w, 2, f2) : [];
  let keep = subLines.length;
  const h = (n: number) => lines.length * size * 1.25 + (n ? subSize * 0.4 + n * subSize * 1.25 : 0);
  while (keep > 0 && h(keep) > box.h) keep--;
  let y = box.y + (box.h - h(keep)) / 2;
  for (const l of lines) {
    y += size * 1.25;
    kit.drawTracked(g, l, box.x, y - size * 0.3, font);
  }
  y += subSize * 0.4;
  for (const l of subLines.slice(0, keep)) {
    y += subSize * 1.25;
    kit.drawTracked(g, l, box.x, y - subSize * 0.3, f2);
  }
}

/** Before the first read, and while no board is set up: says so; returns true when it did. */
export function drawState(g: Graphics, ctx: Ctx, data: BoardData | undefined): data is undefined {
  if (!data) {
    drawMessage(g, ctx, ctx.t(READING));
    return true;
  }
  if (data.state === 'unconfigured') {
    drawMessage(g, ctx, ctx.t(NOT_SET_UP), ctx.t(SET_UP_HINT));
    return true;
  }
  return false;
}

export function rect(g: Graphics, x: number, y: number, w: number, h: number, color: string): void {
  if (w <= 0 || h <= 0) return;
  g.save();
  g.fillStyle = color;
  g.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  g.restore();
}

export function dot(g: Graphics, x: number, y: number, r: number, color: string): void {
  g.save();
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

/** "+N more" under a list, counting what the source left out too; never under 11 px. */
export function drawMoreRows(g: Graphics, ctx: Ctx, plan: ListPlan, extra: number, indent = 0): void {
  const hidden = plan.hidden + extra;
  if (hidden <= 0) return;
  const m = plan.more ?? (extra > 0 && plan.rows.length ? { x: ctx.box.x, y: plan.rows[plan.rows.length - 1]!.y + plan.rowH, w: ctx.box.w, h: ctx.box.y + ctx.box.h - (plan.rows[plan.rows.length - 1]!.y + plan.rowH) } : null);
  if (!m || m.h < MIN_PX + 2) return;
  if (m.h * 0.62 >= MIN_PX) return drawMore(g, ctx, { hidden, more: m }, { indent });
  const font = { size: MIN_PX, family: ctx.theme.fonts.sans, color: ctx.theme.colors.inkDim };
  ctx.kit.drawTracked(g, ctx.kit.truncate(g, moreLabel(hidden, ctx.t), Math.max(1, m.w - indent), font), m.x + indent, m.y + (m.h + MIN_PX * 0.7) / 2, font);
}

/** An empty list's message: the SDK's, the same as every list, unless it would be cut short; then wrapped. */
export function drawEmptyList(g: Graphics, ctx: Ctx, message: string): void {
  const size = Math.max(10, Math.round(Math.min(32, ctx.box.h * 0.3)));
  if (size >= MIN_PX && ctx.kit.measureTracked(g, message, { size, family: ctx.theme.fonts.sans }) <= ctx.box.w) return drawEmpty(g, ctx, message);
  drawMessage(g, ctx, message);
}
