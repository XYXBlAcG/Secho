import type { CharacterCore, CharacterProfile } from "@secho/contracts";

export function renderCharacterDialogue(
  core: CharacterCore,
  profile: CharacterProfile | null,
  speaker: string,
): string {
  if (!profile?.exampleDialogues.length) return core.exampleDialogue;
  return profile.exampleDialogues
    .map(({ user, assistant }) => `用户：${user}\n${speaker}：${assistant}`)
    .join("\n");
}
