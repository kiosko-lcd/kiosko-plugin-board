/**
 * One optional full-screen alert, off by default: a column went over its
 * WIP limit. One per column and stretch over it (its id carries since when),
 * so "Seen" hides it until the column comes back under and goes over again.
 */
import type { Alert } from '@kiosko/sdk';
import { L } from './i18n.ts';
import type { BoardData } from './types.ts';

const SHORT: Record<string, string> = { github: 'GitHub', gitlab: 'GitLab', trello: 'Trello', linear: 'Linear' };

export function wipAlerts(data: BoardData | undefined, o: { alertWip: boolean }): Alert[] {
  if (!o.alertWip || !data || data.state !== 'ok') return [];
  return data.columns
    .filter((c) => (c.level === 'warn' || c.level === 'alert') && c.limit !== null && c.overSince !== undefined)
    .map((c) => ({
      id: `wip-${data.key}-${c.id || 'none'}-${c.overSince}`,
      level: 'warn' as const,
      icon: 'triangle-alert',
      // Short, it is painted as big as the panel allows: "Review 4/2".
      title: `${c.name} ${c.count}/${c.limit}`,
      text: L(
        `Over its WIP limit · ${data.title}`,
        `Por encima de su límite WIP · ${data.title}`,
        `Über dem WIP-Limit · ${data.title}`,
        `超出 WIP 上限 · ${data.title}`,
        `超出 WIP 上限 · ${data.title}`,
      ),
      source: SHORT[data.provider] ?? data.provider,
    }));
}
