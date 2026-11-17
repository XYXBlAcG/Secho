import {
  characterProfileSchema,
  countCharacterProfileChars,
  CHARACTER_PROFILE_TOTAL_CHARS,
  type CharacterPragmatics,
  type CharacterProfile,
  type DialogueCounterpart,
  type SpeechProfile,
} from "@secho/contracts";

export const PROFILE_TOTAL_MAX_CHARS = CHARACTER_PROFILE_TOTAL_CHARS;

export const PROFILE_LIMITS = {
  longDescription: 20_000,
  speechStyle: 4_000,
  relationships: 4_000,
  worldSetting: 6_000,
  greetingVariant: 2_000,
  greetingVariants: 5,
  quirk: 200,
  quirks: 20,
  exampleDialogueUser: 2_000,
  exampleDialogueAssistant: 4_000,
  exampleDialogues: 10,
  stickerPack: 120,
  stickerPacks: 3,
} as const;

export const PROFILE_FIELD_LABELS = {
  longDescription: "长描述",
  speechStyle: "语言风格",
  relationships: "与用户关系",
  worldSetting: "世界观",
  greetingVariants: "开场白",
  quirks: "小习惯",
  exampleDialogues: "示例对话",
  stickerPacks: "贴纸包",
} as const;

export interface ProfileDialogueForm {
  user: string;
  assistant: string;
}

export interface ProfileForm {
  speech?: SpeechProfile;
  pragmatics?: CharacterPragmatics;
  counterpart?: DialogueCounterpart;
  longDescription: string;
  speechStyle: string;
  relationships: string;
  worldSetting: string;
  greetingVariants: string[];
  quirks: string[];
  exampleDialogues: ProfileDialogueForm[];
  stickerPacks: string[];
}

export type ProfileContent = CharacterProfile;

export interface ProfileErrors {
  speech?: string;
  longDescription?: string;
  speechStyle?: string;
  relationships?: string;
  worldSetting?: string;
  greetingVariants?: string;
  quirks?: string;
  exampleDialogues?: string;
  stickerPacks?: string;
  total?: string;
}

export interface ProfileValidation {
  profile: CharacterProfile | null;
  errors: ProfileErrors;
}

export function emptyProfileForm(): ProfileForm {
  return {
    longDescription: "",
    speechStyle: "",
    relationships: "",
    worldSetting: "",
    greetingVariants: [],
    quirks: [],
    exampleDialogues: [],
    stickerPacks: [],
  };
}

export function profileToForm(profile: CharacterProfile | null): ProfileForm {
  if (profile === null) return emptyProfileForm();
  return {
    ...(profile.speech
      ? { speech: { ...profile.speech, fillers: [...profile.speech.fillers] } }
      : {}),
    ...(profile.pragmatics === undefined
      ? {}
      : { pragmatics: structuredClone(profile.pragmatics) }),
    ...(profile.counterpart === undefined
      ? {}
      : { counterpart: structuredClone(profile.counterpart) }),
    longDescription: profile.longDescription ?? "",
    speechStyle: profile.speechStyle ?? "",
    relationships: profile.relationships ?? "",
    worldSetting: profile.worldSetting ?? "",
    greetingVariants: [...profile.greetingVariants],
    quirks: [...profile.quirks],
    exampleDialogues: profile.exampleDialogues.map((dialogue) => ({ ...dialogue })),
    stickerPacks: [...profile.stickerPacks],
  };
}

function normalizeTexts(values: readonly string[]): string[] {
  const texts: string[] = [];
  for (const value of values) {
    const text = value.trim();
    if (text.length > 0) texts.push(text);
  }
  return texts;
}

export function profileFormToContent(form: ProfileForm): ProfileContent {
  const content: ProfileContent = {
    ...(form.speech
      ? { speech: { ...form.speech, fillers: normalizeTexts(form.speech.fillers) } }
      : {}),
    ...(form.pragmatics === undefined ? {} : { pragmatics: structuredClone(form.pragmatics) }),
    ...(form.counterpart === undefined ? {} : { counterpart: structuredClone(form.counterpart) }),
    greetingVariants: normalizeTexts(form.greetingVariants),
    quirks: normalizeTexts(form.quirks),
    exampleDialogues: form.exampleDialogues
      .map((dialogue) => ({ user: dialogue.user.trim(), assistant: dialogue.assistant.trim() }))
      .filter((dialogue) => dialogue.user.length > 0 || dialogue.assistant.length > 0),
    stickerPacks: [...new Set(normalizeTexts(form.stickerPacks))],
  };
  const longDescription = form.longDescription.trim();
  if (longDescription.length > 0) content.longDescription = longDescription;
  const speechStyle = form.speechStyle.trim();
  if (speechStyle.length > 0) content.speechStyle = speechStyle;
  const relationships = form.relationships.trim();
  if (relationships.length > 0) content.relationships = relationships;
  const worldSetting = form.worldSetting.trim();
  if (worldSetting.length > 0) content.worldSetting = worldSetting;
  return content;
}

export const countProfileChars = countCharacterProfileChars;

function isProfileContentEmpty(content: ProfileContent): boolean {
  return (
    content.speech === undefined &&
    content.longDescription === undefined &&
    content.speechStyle === undefined &&
    content.relationships === undefined &&
    content.worldSetting === undefined &&
    content.greetingVariants.length === 0 &&
    content.quirks.length === 0 &&
    content.exampleDialogues.length === 0 &&
    content.stickerPacks.length === 0 &&
    content.pragmatics === undefined &&
    content.counterpart === undefined
  );
}

function recordIssue(
  errors: ProfileErrors,
  path: readonly PropertyKey[],
  content: ProfileContent,
): void {
  const head = path[0];
  if (head === undefined) {
    const used = countProfileChars(content);
    errors.total = `合计 ${used} 字，超过上限 ${PROFILE_TOTAL_MAX_CHARS} 字`;
    return;
  }
  if (typeof head !== "string") return;
  if (head === "speech") {
    errors.speech = "消息节奏参数无效";
    return;
  }
  const index = path[1];
  if (index !== undefined) {
    const position = Number(index) + 1;
    const nested = path[2];
    switch (head) {
      case "greetingVariants":
        errors.greetingVariants = `第 ${position} 条开场白最多 ${PROFILE_LIMITS.greetingVariant} 字`;
        return;
      case "quirks":
        errors.quirks = `第 ${position} 条小习惯最多 ${PROFILE_LIMITS.quirk} 字`;
        return;
      case "stickerPacks":
        errors.stickerPacks = `第 ${position} 个贴纸包名称最多 ${PROFILE_LIMITS.stickerPack} 字`;
        return;
      case "exampleDialogues": {
        const assistant = nested === "assistant";
        errors.exampleDialogues = `第 ${position} 组示例对话的${assistant ? "角色" : "用户"}台词最多 ${
          assistant ? PROFILE_LIMITS.exampleDialogueAssistant : PROFILE_LIMITS.exampleDialogueUser
        } 字`;
        return;
      }
      default:
        return;
    }
  }
  switch (head) {
    case "longDescription":
      errors.longDescription = `长描述最多 ${PROFILE_LIMITS.longDescription} 字`;
      return;
    case "speechStyle":
      errors.speechStyle = `语言风格最多 ${PROFILE_LIMITS.speechStyle} 字`;
      return;
    case "relationships":
      errors.relationships = `与用户关系最多 ${PROFILE_LIMITS.relationships} 字`;
      return;
    case "worldSetting":
      errors.worldSetting = `世界观最多 ${PROFILE_LIMITS.worldSetting} 字`;
      return;
    case "greetingVariants":
      errors.greetingVariants = `开场白最多 ${PROFILE_LIMITS.greetingVariants} 条`;
      return;
    case "exampleDialogues":
      errors.exampleDialogues = `示例对话最多 ${PROFILE_LIMITS.exampleDialogues} 组`;
      return;
    case "stickerPacks":
      errors.stickerPacks = `贴纸包最多 ${PROFILE_LIMITS.stickerPacks} 个`;
      return;
    default:
      return;
  }
}

export function validateProfileForm(form: ProfileForm): ProfileValidation {
  const content = profileFormToContent(form);
  if (isProfileContentEmpty(content)) return { profile: null, errors: {} };
  const parsed = characterProfileSchema.safeParse(content);
  if (parsed.success) return { profile: parsed.data, errors: {} };
  const errors: ProfileErrors = {};
  for (const issue of parsed.error.issues) recordIssue(errors, issue.path, content);
  return { profile: null, errors };
}

export function hasProfileErrors(errors: ProfileErrors): boolean {
  return Object.values(errors).some((message) => message !== undefined);
}

export function isProfileDirty(form: ProfileForm, saved: CharacterProfile | null): boolean {
  return (
    JSON.stringify(profileFormToContent(form)) !==
    JSON.stringify(profileFormToContent(profileToForm(saved)))
  );
}

export function appendListEntry<T>(list: readonly T[], entry: T, maxEntries: number): T[] {
  if (list.length >= maxEntries) return [...list];
  return [...list, entry];
}

export function replaceListEntry<T>(list: readonly T[], index: number, entry: T): T[] {
  return list.map((item, itemIndex) => (itemIndex === index ? entry : item));
}

export function removeListEntry<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, itemIndex) => itemIndex !== index);
}
