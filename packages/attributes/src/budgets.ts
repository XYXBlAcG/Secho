import type { AttributeCategory } from "@secho/contracts";

export const PERSONA_TEMPLATE_VERSION = "persona-v1";

export const DEFAULT_MAX_ATTRIBUTES = 30;

export const DEFAULT_CATEGORY_BUDGETS: Record<AttributeCategory, number> = {
  personality: 40,
  speech: 15,
  appearance: 15,
  relationship: 10,
  habit: 10,
  ability: 5,
  background: 5,
};

export const ATTRIBUTE_CATEGORY_LABELS: Record<AttributeCategory, string> = {
  appearance: "外貌",
  personality: "性格",
  relationship: "关系",
  speech: "语言",
  habit: "习惯",
  ability: "能力",
  background: "背景",
};

export const ATTRIBUTE_RENDER_ORDER: AttributeCategory[] = [
  "background",
  "personality",
  "speech",
  "appearance",
  "relationship",
  "habit",
  "ability",
];
