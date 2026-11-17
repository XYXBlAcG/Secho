import { describe, expect, it } from "vitest";
import { curatedAttributes } from "@secho/attributes";
import {
  createDefaultRelationship,
  exportCharacterCard,
  parseCharacterCard,
  type CharacterRecord,
} from "@secho/core";
import { ChatPromptComposer } from "../../../../packages/llm/src/composer.ts";
import { characterPresets } from "./index.ts";

const at = new Date("2026-11-16T00:00:00Z");

describe("built-in voice prompt and card round trip", () => {
  it.each(characterPresets)(
    "preserves $name voice with real compiler, attributes and card parsing",
    (preset) => {
      const character: CharacterRecord = {
        id: preset.id,
        ownerId: "owner",
        name: preset.name,
        nickname: preset.nickname,
        visibility: "private",
        personaFrozen: false,
        currentVersionId: "version",
        createdAt: at,
        currentVersion: {
          id: "version",
          characterId: preset.id,
          version: 1,
          core: preset.core,
          profile: preset.profile ?? null,
          attributeWeights: preset.attributeWeights,
          sourceCard: {},
          createdAt: at,
        },
      };
      const input = {
        character,
        attributeDefinitions: curatedAttributes,
        loreEntries: [],
        userAddress: preset.defaultAddress,
        memories: [],
        relationship: createDefaultRelationship("owner", preset.id, at),
        attributeAdaptations: {},
        history: [],
        currentMessage: {
          id: "message",
          conversationId: "conversation",
          parentId: null,
          senderType: "user" as const,
          senderId: "owner",
          content: "今天过得怎么样？",
          promptSnapshotId: null,
          createdAt: at,
        },
        channel: "web" as const,
        mode: "companion" as const,
        dialoguePolicyMode: "direct" as const,
        model: "test",
        contextWindow: 8000,
        reservedOutput: 1024,
      };
      const composer = new ChatPromptComposer();
      const prompt = composer.compose(input);
      expect(prompt.plan.sections.find((section) => section.id === "character")?.included).toBe(
        true,
      );
      for (const example of preset.profile?.exampleDialogues ?? [])
        expect(prompt.system.split(example.assistant)).toHaveLength(2);
      expect(prompt.system).toContain(preset.defaultAddress);

      const pragmatics = preset.profile?.pragmatics;
      expect(pragmatics).toBeDefined();
      expect(pragmatics?.strategies.length).toBeGreaterThanOrEqual(4);
      expect(pragmatics?.register).toBeTruthy();
      const pragmaticsSection = prompt.plan.sections.find(
        (section) => section.id === "character_pragmatics",
      );
      expect(pragmaticsSection?.included).toBe(true);
      for (const strategy of pragmatics?.strategies ?? [])
        expect(prompt.system).toContain(strategy.example);

      const counterpart = preset.profile?.counterpart;
      expect(counterpart).toBeDefined();
      expect(counterpart?.userVoice.length).toBeGreaterThan(0);
      expect(prompt.system).not.toContain("conversation_choices");
      const exported = exportCharacterCard({
        character,
        version: character.currentVersion,
        format: "v3",
      });
      const parsed = parseCharacterCard(exported);
      const imported = {
        ...character,
        currentVersion: { ...character.currentVersion, core: parsed.core, profile: parsed.profile },
      };
      expect(composer.compose({ ...input, character: imported }).system).toBe(prompt.system);
    },
  );
});
