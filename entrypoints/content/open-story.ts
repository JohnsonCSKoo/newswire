import type { EffectiveSettings, LinkKind, SplitOrientation, Story } from '@core/types';
import { resolveLink } from '@features/reader';

export type OpenTarget =
  'thread' | 'inline' | 'split' | 'native-split' | 'sidepanel' | 'newtab' | 'same-tab';

/** Link kinds the reader pipeline can turn into text. */
const READABLE = new Set(['article', 'repo', 'paper']);
const SETTING_KINDS = new Set(['article', 'paper', 'pdf', 'video', 'image', 'repo', 'social']);

/** True when the inline reader can show the link's text. */
export function canReadInline(story: Story): boolean {
  return Boolean(story.url) && READABLE.has(resolveLink(story.url!, story.title).kind);
}

/** What a click on a story title opens, from the link type and the reading settings. */
export function chooseOpenTarget(
  story: Story,
  { layout, reading }: Pick<EffectiveSettings, 'layout' | 'reading'>,
): OpenTarget {
  if (!story.url || layout.rowClick === 'comments') return 'thread';

  const { kind } = resolveLink(story.url, story.title);
  const settingKind = (SETTING_KINDS.has(kind) ? kind : 'other') as LinkKind;
  const action = reading.autoOpen[settingKind];
  if (action === 'newtab' || action === 'same-tab' || action === 'sidepanel') return action;
  if (action === 'frame') return 'split';

  if (reading.openMode === 'inline' || layout.inlineReader === 'title-click') {
    return READABLE.has(kind) ? 'inline' : 'split';
  }
  return reading.openMode === 'inpage-split' ? 'split' : reading.openMode;
}

/** Below this, two columns are unreadable whatever the setting says. */
export const NARROW_PX = 700;

/** Side by side needs room for two columns; below that the panes stack. */
export function splitDirection(
  setting: SplitOrientation,
  viewportWidth: number,
): 'horizontal' | 'vertical' {
  if (viewportWidth < NARROW_PX) return 'vertical';
  if (setting === 'horizontal' || setting === 'vertical') return setting;
  return viewportWidth >= 900 ? 'horizontal' : 'vertical';
}
