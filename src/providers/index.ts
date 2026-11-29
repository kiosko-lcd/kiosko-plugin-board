/** Every board provider the plugin knows. Add a new one here (and its options in source.ts). */
import { github } from './github/index.ts';
import { gitlab } from './gitlab/index.ts';
import { linear } from './linear/index.ts';
import type { BoardProvider } from './provider.ts';
import { trello } from './trello/index.ts';

export const PROVIDERS = { github, gitlab, trello, linear } satisfies Record<string, BoardProvider>;
export type ProviderKey = keyof typeof PROVIDERS;
export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderKey[];

export const providerOf = (id: string): BoardProvider => PROVIDERS[id as ProviderKey] ?? PROVIDERS.github;
