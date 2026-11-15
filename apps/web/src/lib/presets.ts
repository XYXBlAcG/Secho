export const PRESET_VISIBLE_TAG_COUNT = 2;

export interface PresetTagSummary {
  visible: string[];
  hiddenCount: number;
}

export function summarizePresetTags(tags: readonly string[]): PresetTagSummary {
  return {
    visible: tags.slice(0, PRESET_VISIBLE_TAG_COUNT),
    hiddenCount: Math.max(0, tags.length - PRESET_VISIBLE_TAG_COUNT),
  };
}
