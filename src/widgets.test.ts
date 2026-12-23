import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as kit from '@loksly/lcd-canvas-kit';
import { createCanvas } from '@napi-rs/canvas';
import { createBaseContext, THEMES, validate, type WidgetDefinition } from '@kiosko/sdk';
import { renderWidget, widgetState } from '@kiosko/sdk/testing';
import { computeBoard, DAY } from './board.ts';
import { MIN_PX, SOURCE } from './common.ts';
import { DEMO_OPTIONS, demoData, demoRaw } from './demo.ts';
import { unconfigured } from './read.ts';
import type { BoardData } from './types.ts';
import { board, pickStyle } from './widget-board.ts';
import { listColumns, mine, stale } from './widget-lists.ts';

const NOW = Date.parse('2026-11-26T10:00:00Z');
const SIZES = [{ w: 172, h: 320 }, { w: 240, h: 70 }, { w: 320, h: 200 }, { w: 480, h: 240 }, { w: 800, h: 160 }, { w: 1920, h: 140 }, { w: 320, h: 480 }, { w: 160, h: 44 }];
const LOCALES = ['en', 'es', 'zh-Hant'];
const WIDGETS = [board, mine, stale] as WidgetDefinition<any, any>[];

/** The demo, and the states that paint differently. */
function variants(): [string, BoardData][] {
  const d = demoData(NOW);
  const many = demoRaw(NOW);
  many.columns = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, name: ['Icebox', 'Ready for development', 'In development', 'Code review', 'QA on staging', 'Waiting for the customer', 'Ready to release', 'Released', 'Verified in production', 'Done'][i]! }));
  many.cards = many.cards.map((c, i) => ({ ...c, columnId: `c${i % 10}`, title: `${c.title} — and a much longer title than fits on one line of any panel`, labels: i % 4 ? [] : ['blocked'] }));
  const wide = computeBoard(many, { ...DEMO_OPTIONS, wipLimits: { 'In development': '1', 'Code review': '1' } }, NOW, { provider: 'trello', key: 'k' }).data;
  const zh = demoRaw(NOW);
  zh.columns = zh.columns.map((c, i) => ({ ...c, name: ['待办', '就绪', '进行中', '审查', '完成'][i]! }));
  zh.cards = zh.cards.map((c, i) => ({ ...c, title: ['修复登录页面的时区问题', '为设置页面添加深色模式', '升级到 Node 24', '发票 PDF 版式'][i % 4]! }));
  const chinese = computeBoard(zh, { ...DEMO_OPTIONS, wipLimits: { 进行中: '3', 审查: '2' } }, NOW, { provider: 'linear', key: 'k' }).data;
  const draft = demoRaw(NOW);
  draft.cards.push({ id: 'draft', title: 'Draft', columnId: '', assignees: ['you'], labels: [], enteredAt: NOW - 9 * DAY, updatedAt: NOW });
  const noStatus = computeBoard(draft, DEMO_OPTIONS, NOW, { provider: 'github', key: 'k' }).data;
  // A GitLab board: its own Open and Closed lists, an issue in two lists, times from the last update (~).
  const gl = demoRaw(NOW);
  gl.columns = [{ id: 'open', name: 'Open', builtin: 'open' }, ...gl.columns.slice(1, 4), { id: 'closed', name: 'Closed', builtin: 'closed', done: true, count: 9 }];
  gl.cards = gl.cards.filter((c) => c.columnId !== 'done').map((c, i) => ({ ...c, columnId: c.columnId === 'backlog' ? 'open' : c.columnId, approx: i % 2 === 0, ...(c.columnId === 'review' ? { alsoIn: ['doing'] } : {}) }));
  const gitlabBoard = computeBoard(gl, DEMO_OPTIONS, NOW, { provider: 'gitlab', key: 'k' }).data;
  return [
    ['demo', d],
    ['unconfigured', unconfigured('github', NOW)],
    ['empty lists', { ...d, mine: [], stuck: [], mineTotal: 0, stuckTotal: 0 }],
    ['no cycle', { ...d, cycle: null }],
    ['ten long columns', wide],
    ['chinese board', chinese],
    ['no status', noStatus],
    ['gitlab', gitlabBoard],
    ['rate-limited', { ...d, rateLimitedUntil: NOW + 600_000 }],
    ['no columns', { ...d, columns: [] }],
    ['one card', { ...d, mine: d.mine.slice(0, 1), mineTotal: 1, stuck: d.stuck.slice(0, 1), stuckTotal: 1 }],
  ];
}

test('every widget paints at 8 sizes × 3 languages, in every state, without throwing or spilling', () => {
  for (const w of WIDGETS)
    for (const [name, data] of variants())
      for (const size of SIZES)
        for (const locale of LOCALES) {
          const r = renderWidget(w, { size, locale, now: NOW, sources: { [SOURCE]: data } });
          const where = `${w.id} ${name} ${size.w}x${size.h} ${locale}`;
          assert.equal(r.error, undefined, where);
          assert.equal(r.outside, 0, where);
          assert.ok(r.texts.length > 0, `${where} paints text`);
        }
});

/** Paints a widget and returns every text drawn, with its size. */
function sizesOf(w: WidgetDefinition<any, any>, data: BoardData, size: { w: number; h: number }, locale: string, options: Record<string, unknown> = {}) {
  const texts: { text: string; size: number }[] = [];
  const spy = { ...kit, drawTracked: (g: never, text: string, x: number, y: number, o: { size: number }) => (texts.push({ text, size: o.size }), kit.drawTracked(g, text, x, y, o as never)) };
  const g = createCanvas(size.w, size.h).getContext('2d');
  const theme = THEMES[0]!;
  w.render(g as never, { ...createBaseContext({ now: NOW, locale }), options: validate(w.options!, options).value, data: undefined, sources: { [SOURCE]: data }, working: true, box: { x: 0, y: 0, w: size.w, h: size.h }, theme, fonts: theme.fonts, kit: spy, canvas: { createCanvas }, preview: false } as never);
  return texts;
}

test('nothing under 11 px, in every language, size, state and style', () => {
  for (const w of WIDGETS)
    for (const [name, data] of variants())
      for (const size of SIZES)
        for (const locale of LOCALES)
          for (const options of w === board ? [{}, { style: 'bars' }, { style: 'counts' }] : [{}, { layout: 'detailed' }, { rows: 2 }]) {
            const small = sizesOf(w, data, size, locale, options).filter((x) => x.size < MIN_PX);
            assert.deepEqual(small, [], `${w.id} ${name} ${size.w}x${size.h} ${locale} ${JSON.stringify(options)}`);
          }
});

test('board: rows in a tall tile, cells in a strip, counts in a small one', () => {
  assert.equal(pickStyle({ w: 172, h: 320 }, 5, true), 'rows');
  assert.equal(pickStyle({ w: 320, h: 200 }, 5, true), 'rows');
  assert.equal(pickStyle({ w: 800, h: 160 }, 5, true), 'cells');
  assert.equal(pickStyle({ w: 1920, h: 140 }, 5, true), 'cells');
  assert.equal(pickStyle({ w: 240, h: 70 }, 5, true), 'counts');
  assert.equal(pickStyle({ w: 800, h: 160 }, 5, true, 'counts'), 'counts');
});

test('board: counts and limits, the column over its limit in amber and the one far over in red, the sprint', () => {
  const theme = THEMES[0]!;
  const r = renderWidget(board, { size: { w: 320, h: 200 }, locale: 'en', now: NOW });
  const all = r.texts.join(' | ');
  for (const t of ['Backlog', '7', 'In progress', '4', '/3', 'Review', '/2', 'Done', '12', '52%']) assert.ok(r.texts.includes(t), `${t} in ${all}`);
  assert.ok(r.texts.some((t) => t.startsWith('Sprint 14')), all);
  const colours = sizesColours(320, 200);
  assert.equal(colours.get('4#1'), theme.colors.warn);
  assert.equal(colours.get('4#2'), theme.colors.alert);
  assert.equal(colours.get('7#1'), theme.colors.ink);
});

/** The colour of each text drawn ("4#2": the second "4"). */
function sizesColours(w: number, h: number): Map<string, string> {
  const out = new Map<string, string>();
  const n = new Map<string, number>();
  const spy = { ...kit, drawTracked: (g: never, text: string, x: number, y: number, o: { color?: string }) => { const i = (n.get(text) ?? 0) + 1; n.set(text, i); out.set(`${text}#${i}`, o.color ?? ''); return kit.drawTracked(g, text, x, y, o as never); } };
  const g = createCanvas(w, h).getContext('2d');
  const theme = THEMES[0]!;
  board.render(g as never, { ...createBaseContext({ now: NOW, locale: 'en' }), options: validate(board.options!, {}).value, data: undefined, sources: { [SOURCE]: demoData(NOW) }, working: true, box: { x: 0, y: 0, w, h }, theme, fonts: theme.fonts, kit: spy, canvas: { createCanvas }, preview: false } as never);
  return out;
}

test('board: columns left out by the widget, in Spanish; the sprint can be hidden', () => {
  const r = renderWidget(board, { size: { w: 320, h: 200 }, locale: 'es', now: NOW, options: { hideColumns: ['done', 'backlog'], showCycle: false } });
  assert.ok(!r.texts.includes('Done') && !r.texts.includes('Backlog') && !r.texts.some((t) => t.startsWith('Sprint')), r.texts.join(' | '));
  const s = renderWidget(board, { size: { w: 320, h: 200 }, locale: 'es', now: NOW });
  assert.ok(s.texts.includes('Sprint 14 · quedan 8 d'), s.texts.join(' | '));
});

test('board: GitHub\'s No Status column has a name in every language', () => {
  const d = Object.fromEntries(variants())['no status']!;
  for (const [locale, name] of [['en', 'No status'], ['es', 'Sin estado'], ['zh-Hant', '無狀態']]) {
    const r = renderWidget(board, { size: { w: 320, h: 240 }, locale: locale!, now: NOW, sources: { [SOURCE]: d } });
    assert.ok(r.texts.includes(name!), r.texts.join(' | '));
  }
});

test('mine: your cards and their columns; a wide strip lays them in columns', () => {
  const r = renderWidget(mine, { size: { w: 320, h: 200 }, locale: 'en', now: NOW });
  assert.deepEqual(r.texts.filter((t) => ['Invoice PDF layout', 'Review', 'CSV export of invoices', 'Ready'].includes(t)), ['Review', 'Invoice PDF layout', 'Ready', 'CSV export of invoices']);
  assert.equal(listColumns({ w: 1920, h: 140 }), 4);
  assert.equal(listColumns({ w: 320, h: 200 }), 1);
});

test('stale: blocked first in red, then the longest waiting with their days in amber; "+N more"', () => {
  const theme = THEMES[0]!;
  const r = renderWidget(stale, { size: { w: 320, h: 120 }, locale: 'en', now: NOW });
  const all = r.texts.join(' | ');
  assert.equal(r.texts[1], 'Postgres 17 migration plan', all);
  assert.ok(r.texts.includes('blocked') && r.texts.includes('31 d'), all);
  assert.ok(r.texts.some((t) => /^\+\d+ more$/.test(t)), all);
  const de = renderWidget(stale, { size: { w: 480, h: 480 }, locale: 'de', now: NOW, options: { layout: 'detailed' } });
  assert.ok(de.texts.includes('blockiert') && de.texts.some((t) => t.startsWith('31 T. in Backlog')), de.texts.join(' | '));
  void theme;
});

test('empty: Stale and Mine pass their turn when there is nothing; every widget while not set up', () => {
  const v = Object.fromEntries(variants());
  const at = (w: WidgetDefinition<any, any>, data: BoardData) => widgetState(w, 'empty', { now: NOW, sources: { [SOURCE]: data } });
  assert.equal(at(stale, v.demo!), false);
  assert.equal(at(stale, v['empty lists']!), true);
  assert.equal(at(mine, v['empty lists']!), true);
  assert.equal(at(board, v['empty lists']!), false);
  for (const w of WIDGETS) assert.equal(at(w, v.unconfigured!), true, w.id);
  assert.equal(widgetState(board, 'empty', { now: NOW, sources: { [SOURCE]: v.demo! }, options: { hideColumns: ['*'] } }), true);
  const s = renderWidget(stale, { size: { w: 320, h: 200 }, locale: 'es', now: NOW, sources: { [SOURCE]: v['empty lists']! } });
  // On one line or wrapped, as the font measures it: the words, whole.
  assert.equal(s.texts.join(' '), 'Nada bloqueado ni estancado');
  assert.equal(s.outside, 0);
});

test('before any data and while not set up: a message, not an empty tile', () => {
  for (const w of WIDGETS) {
    assert.deepEqual(renderWidget(w, { size: { w: 320, h: 200 }, locale: 'en', demo: false }).texts, ['Reading the board…']);
    const u = renderWidget(w, { size: { w: 320, h: 200 }, locale: 'en', now: NOW, sources: { [SOURCE]: unconfigured('trello', NOW) } });
    assert.deepEqual(u.texts, ['No board set up', 'Choose one in Data sources']);
  }
});

test('board: GitLab\'s Open and Closed in the panel\'s language; an issue in two lists counted in both; "~" for days from the last update', () => {
  const d = Object.fromEntries(variants()).gitlab!;
  assert.deepEqual(d.columns.map((c) => [c.name, c.count]), [['Open', 7], ['Ready', 3], ['In progress', 8], ['Review', 4], ['Closed', 9]]);
  for (const [locale, open, closed] of [['en', 'Open', 'Closed'], ['es', 'Abiertas', 'Cerradas'], ['de', 'Offen', 'Geschlossen'], ['zh-Hans', '未分类', '已关闭'], ['zh-Hant', '未分類', '已關閉']]) {
    const r = renderWidget(board, { size: { w: 320, h: 240 }, locale: locale!, now: NOW, sources: { [SOURCE]: d }, options: { showCycle: false } });
    assert.ok(r.texts.includes(open!) && r.texts.includes(closed!), `${locale}: ${r.texts.join(' | ')}`);
  }
  const s = renderWidget(stale, { size: { w: 320, h: 240 }, locale: 'en', now: NOW, sources: { [SOURCE]: d } });
  assert.ok(s.texts.some((t) => /^~\d+ d$/.test(t)), s.texts.join(' | '));
  const m = renderWidget(mine, { size: { w: 480, h: 480 }, locale: 'es', now: NOW, sources: { [SOURCE]: d }, options: { layout: 'detailed' } });
  assert.ok(m.texts.includes('Abiertas') || m.texts.some((t) => t.includes('~')), m.texts.join(' | '));
});

test('board: a tile too small for the names shows the numbers; a wide cell keeps the limit after its count', () => {
  const small = renderWidget(board, { size: { w: 104, h: 24 }, locale: 'en', now: NOW });
  assert.deepEqual(small.texts, ['7', '3', '4', '/3', '4', '/2']);
  assert.equal(small.outside, 0);
  const cells = renderWidget(board, { size: { w: 460, h: 170 }, locale: 'en', now: NOW });
  assert.ok(cells.texts.includes('/3') && cells.texts.includes('/2'), cells.texts.join(' | '));
});

test('big tiles: the text grows with them, in every widget and language', () => {
  for (const w of WIDGETS)
    for (const locale of LOCALES)
      for (const size of [{ w: 1880, h: 1020 }, { w: 1880, h: 400 }, { w: 1040, h: 1850 }]) {
        const biggest = Math.max(...sizesOf(w, demoData(NOW), size, locale).map((x) => x.size));
        assert.ok(biggest >= 24, `${w.id} ${size.w}x${size.h} ${locale}: ${biggest} px`);
        assert.equal(renderWidget(w, { size, locale, now: NOW }).outside, 0);
      }
});
