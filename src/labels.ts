/** The words the widgets paint, in the plugin's five languages. */
import { L } from './i18n.ts';

export const NO_STATUS = L('No status', 'Sin estado', 'Ohne Status', '无状态', '無狀態');
export const OPEN = L('Open', 'Abiertas', 'Offen', '未分类', '未分類');
export const CLOSED = L('Closed', 'Cerradas', 'Geschlossen', '已关闭', '已關閉');
export const READING = L('Reading the board…', 'Leyendo el tablero…', 'Board wird gelesen…', '正在读取看板…', '正在讀取看板…');
export const NOT_SET_UP = L('No board set up', 'Sin tablero configurado', 'Kein Board eingerichtet', '尚未设置看板', '尚未設定看板');
export const SET_UP_HINT = L('Choose one in Data sources', 'Elige uno en Fuentes de datos', 'Unter Datenquellen auswählen', '请在数据源中选择', '請在資料來源中選擇');
export const NO_COLUMNS = L('The board has no columns', 'El tablero no tiene columnas', 'Das Board hat keine Spalten', '看板没有列', '看板沒有欄');
export const NOTHING_MINE = L('Nothing assigned to you', 'Nada asignado a ti', 'Dir ist nichts zugewiesen', '没有分配给你的卡片', '沒有指派給你的卡片');
export const NOTHING_STUCK = L('Nothing blocked or stuck', 'Nada bloqueado ni estancado', 'Nichts blockiert oder liegen geblieben', '没有受阻或停滞的卡片', '沒有受阻或停滯的卡片');
export const BLOCKED = L('blocked', 'bloqueada', 'blockiert', '受阻', '受阻');
export const LEFT = L('{n} d left', 'quedan {n} d', 'noch {n} T.', '剩 {n} 天', '剩 {n} 天');
export const ENDS_TODAY = L('ends today', 'acaba hoy', 'endet heute', '今天结束', '今天結束');
export const DAYS = L('{n} d', '{n} d', '{n} T.', '{n} 天', '{n} 天');
export const DAYS_IN = L('{n} d in {col}', '{n} d en {col}', '{n} T. in {col}', '在 {col} 中已 {n} 天', '在 {col} 中已 {n} 天');
export const DONE_OF = L('{done}/{total} done', '{done}/{total} hechas', '{done}/{total} erledigt', '已完成 {done}/{total}', '已完成 {done}/{total}');
export const LIMITED = L('rate-limited · from {at}', 'límite de peticiones · desde {at}', 'Ratenlimit · Stand {at}', '已限流 · 数据截至 {at}', '已限流 · 資料截至 {at}');

export const fill = (s: string, vars: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
