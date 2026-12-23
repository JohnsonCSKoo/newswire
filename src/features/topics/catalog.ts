import type { AiSettings } from '@core/types';

/**
 * The built-in list follows the article categories of Harmonic for Hacker News
 * (https://github.com/SimonHalvdansson/Harmonic-HN, Apache License 2.0).
 */
export interface Topic {
  id: string;
  name: string;
  /** Tells the model what belongs here. Topics the reader added have none. */
  description: string;
  custom?: boolean;
}

export const BUILTIN_TOPICS: readonly Topic[] = [
  { id: 'ai', name: 'AI', description: 'Artificial intelligence and machine learning' },
  {
    id: 'software',
    name: 'Programming',
    description: 'Languages, developer tools and software engineering',
  },
  { id: 'security', name: 'Security', description: 'Vulnerabilities, malware and cryptography' },
  { id: 'privacy', name: 'Privacy', description: 'Personal data, tracking and digital rights' },
  {
    id: 'science',
    name: 'Science',
    description: 'Scientific discoveries, physics, biology and research',
  },
  { id: 'space', name: 'Space', description: 'Astronomy, rockets and space exploration' },
  {
    id: 'hardware',
    name: 'Hardware',
    description: 'Chips, devices, electronics and computer architecture',
  },
  {
    id: 'business',
    name: 'Business',
    description: 'Companies, acquisitions and corporate strategy',
  },
  {
    id: 'startups',
    name: 'Startups',
    description: 'Founders, venture capital and building a company',
  },
  {
    id: 'economy',
    name: 'Economy',
    description: 'Employment, inflation, trade and economic policy',
  },
  {
    id: 'finance',
    name: 'Finance',
    description: 'Banking, payments, investing and personal finance',
  },
  {
    id: 'world',
    name: 'World news',
    description: 'International affairs, public policy and society',
  },
  {
    id: 'climate',
    name: 'Climate',
    description: 'Climate science, emissions and the energy transition',
  },
  {
    id: 'cars',
    name: 'Cars',
    description: 'Vehicles, transport and the automotive industry',
  },
  {
    id: 'history',
    name: 'History',
    description: 'Past civilizations, archaeology and historical events',
  },
  {
    id: 'culture',
    name: 'Culture',
    description: 'Art, music, literature, languages and philosophy',
  },
  {
    id: 'energy',
    name: 'Energy',
    description: 'Electricity generation, power grids, fuels and energy storage',
  },
  {
    id: 'health',
    name: 'Health',
    description: 'Medicine, treatments, public health and wellbeing',
  },
];

export const MAX_CUSTOM_TOPICS = 20;
export const MAX_TOPIC_NAME_LENGTH = 32;

export function cleanTopicName(raw: string): string {
  return raw
    .replace(/[\s,]+/g, ' ')
    .trim()
    .slice(0, MAX_TOPIC_NAME_LENGTH)
    .trim();
}

export function customTopicId(name: string): string {
  return `custom:${cleanTopicName(name).toLowerCase()}`;
}

/** Every topic a story can be tagged with: the built-in list, then the reader's own. */
export function allTopics(customNames: readonly string[] = []): Topic[] {
  const topics = [...BUILTIN_TOPICS];
  const names = new Set(topics.map((t) => t.name.toLowerCase()));
  for (const raw of customNames.slice(0, MAX_CUSTOM_TOPICS)) {
    const name = cleanTopicName(raw);
    if (!name || names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    topics.push({ id: customTopicId(name), name, description: '', custom: true });
  }
  return topics;
}

/** The topics the reader left on. */
export function activeTopics(ai: Pick<AiSettings, 'customTopics' | 'topicsOff'>): Topic[] {
  const off = new Set(ai.topicsOff);
  return allTopics(ai.customTopics).filter((t) => !off.has(t.id));
}

/**
 * Whether a feed limited to `filter` leaves this story out. Stories that are not tagged
 * yet stay, so nothing disappears while the model is still working or after it failed.
 */
export function isOutsideTopics(
  storyTopics: readonly string[] | undefined,
  filter: ReadonlySet<string>,
): boolean {
  if (filter.size === 0 || storyTopics === undefined) return false;
  return !storyTopics.some((id) => filter.has(id));
}
