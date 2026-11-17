import { curatedAttributes } from "@secho/attributes";
import {
  PersonaEvolutionService,
  RelationshipService,
  type CharacterRecord,
  type Clock,
  type CharacterRepository,
  type MemoryExtractionRun,
  type RelationshipRepository,
  type RelationshipState,
  type TraitEvidence,
  type TraitRepository,
  type TraitUpdate,
} from "@secho/core";
import { describe, expect, it } from "vitest";
import { applyExtractionRun } from "./extraction.ts";
import { InMemoryMemoryExtractionRunRepository } from "./testing/in-memory.ts";

const USER_ID = "user-1";
const CHARACTER_ID = "character-1";
const NOW = new Date("2026-11-15T09:00:00.000Z");
const fixedClock: Clock = { now: () => NOW };

const character: CharacterRecord = {
  id: CHARACTER_ID,
  ownerId: USER_ID,
  name: "测试角色",
  nickname: null,
  visibility: "private",
  personaFrozen: false,
  currentVersionId: "version-1",
  currentVersion: {
    id: "version-1",
    characterId: CHARACTER_ID,
    version: 1,
    core: {
      description: "",
      personality: "",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
    profile: null,
    attributeWeights: {
      tsundere: { weight: 40, locked: false },
      gentle: { weight: 50, locked: false },
    },
    sourceCard: {},
    createdAt: NOW,
  },
  createdAt: NOW,
};

function createRepositories(mode: "companion" | "work" = "companion"): {
  repositories: Parameters<typeof applyExtractionRun>[0]["repositories"];
  runs: InMemoryMemoryExtractionRunRepository;
  cursor: { value: string | null };
  relationships: RelationshipState[];
  evidence: TraitEvidence[];
  updates: TraitUpdate[];
} {
  const runs = new InMemoryMemoryExtractionRunRepository();
  const cursor: { value: string | null } = { value: null };
  const relationships: RelationshipState[] = [];
  const evidence: TraitEvidence[] = [];
  const updates: TraitUpdate[] = [];
  const characters = {
    findById: async (id: string) => (id === CHARACTER_ID ? character : null),
  } as unknown as CharacterRepository;
  const relationshipRepository: RelationshipRepository = {
    find: async (userId, characterId) =>
      relationships.find((item) => item.userId === userId && item.characterId === characterId) ??
      null,
    upsert: async (state) => {
      const index = relationships.findIndex(
        (item) => item.userId === state.userId && item.characterId === state.characterId,
      );
      if (index >= 0) relationships[index] = state;
      else relationships.push(state);
      return state;
    },
  };
  const traitRepository: TraitRepository = {
    appendEvidence: async (item) => {
      evidence.push(item);
    },
    appendUpdates: async (items) => {
      updates.push(...items);
    },
    aggregateDeltas: async () => {
      const deltas: Record<string, number> = {};
      for (const update of updates)
        deltas[update.attributeId] =
          (deltas[update.attributeId] ?? 0) + update.afterWeight - update.beforeWeight;
      return deltas;
    },
    listEvidence: async () => evidence,
    listUpdates: async () => updates,
    findUpdate: async () => null,
    listPairs: async () => [],
  };
  const conversations = {
    findById: async (id: string) => ({
      id,
      ownerId: USER_ID,
      characterId: CHARACTER_ID,
      characterVersionId: "version-1",
      mode,
      title: null,
      activeLeafMessageId: null,
      memoryCursorMessageId: null,
      createdAt: NOW,
    }),
    setMemoryCursor: async (_conversationId: string, messageId: string | null) => {
      cursor.value = messageId;
    },
  } as unknown as Parameters<typeof applyExtractionRun>[0]["repositories"]["conversations"];
  return {
    repositories: {
      extractionRuns: runs,
      conversations,
      characters,
      relationships: relationshipRepository,
      traits: traitRepository,
    },
    runs,
    cursor,
    relationships,
    evidence,
    updates,
  };
}

function createRun(overrides: Partial<MemoryExtractionRun> = {}): MemoryExtractionRun {
  return {
    id: "run-1",
    conversationId: "conversation-1",
    userId: USER_ID,
    characterId: CHARACTER_ID,
    windowStartMessageId: "message-1",
    windowEndMessageId: "message-6",
    payload: {
      memoryIds: ["memory-1"],
      sourceMessageIds: ["message-1", "message-6"],
      relationshipSignals: { familiarity: 2, trust: 1, affection: 0, tension: 0 },
      traitSignals: [
        {
          attributeId: "tsundere",
          direction: 1,
          strength: 5,
          kind: "explicit_preference",
          confidence: 0.8,
          note: "用户表示喜欢嘴硬心软的互动",
        },
      ],
      messageCount: 6,
    },
    status: "pending",
    attempts: 0,
    createdAt: NOW,
    appliedAt: null,
    ...overrides,
  };
}

function createServices(repositories: ReturnType<typeof createRepositories>["repositories"]) {
  const clock = fixedClock;
  return {
    relationship: new RelationshipService({
      characters: repositories.characters,
      relationships: repositories.relationships,
      clock,
    }),
    personaEvolution: new PersonaEvolutionService({
      characters: repositories.characters,
      traits: repositories.traits,
      attributeDefinitions: curatedAttributes,
      clock,
    }),
  };
}

describe("applyExtractionRun", () => {
  it("applies signals, marks the run applied and advances the memory cursor", async () => {
    const fixture = createRepositories();
    const services = createServices(fixture.repositories);
    const run = await fixture.runs.insert(createRun());

    const result = await applyExtractionRun({
      repositories: fixture.repositories,
      run,
      ...services,
      clock: fixedClock,
    });

    expect(result.applied).toBe(true);
    expect(fixture.cursor.value).toBe("message-6");
    expect((await fixture.runs.findById("run-1"))?.status).toBe("applied");
    expect(fixture.relationships[0]).toMatchObject({ familiarity: 2, trust: 1 });
    expect(fixture.updates).toHaveLength(1);
    expect(fixture.updates[0]).toMatchObject({ attributeId: "tsundere", beforeWeight: 40 });
    expect(fixture.evidence[0]?.sourceMessageIds).toEqual(["message-1", "message-6"]);
  });

  it("skips persona signals for assistant-mode conversations", async () => {
    const fixture = createRepositories("work");
    const services = createServices(fixture.repositories);
    const run = await fixture.runs.insert(createRun());

    await applyExtractionRun({
      repositories: fixture.repositories,
      run,
      ...services,
      clock: fixedClock,
    });

    expect(fixture.updates).toHaveLength(0);
    expect(fixture.evidence).toHaveLength(0);
  });

  it("is idempotent when the run was already applied", async () => {
    const fixture = createRepositories();
    const services = createServices(fixture.repositories);
    const clock = fixedClock;
    const run = await fixture.runs.insert(createRun());

    await applyExtractionRun({ repositories: fixture.repositories, run, ...services, clock });
    const relationship = fixture.relationships[0];
    const updatesAfterFirst = fixture.updates.length;
    const result = await applyExtractionRun({
      repositories: fixture.repositories,
      run: (await fixture.runs.findById("run-1")) as MemoryExtractionRun,
      ...services,
      clock,
    });

    expect(result.applied).toBe(false);
    expect(fixture.relationships[0]).toBe(relationship);
    expect(fixture.updates).toHaveLength(updatesAfterFirst);
    expect(fixture.cursor.value).toBe("message-6");
  });

  it("does not mark the run applied when signal application fails", async () => {
    const fixture = createRepositories();
    const failingServices = {
      relationship: {
        applySignals: async () => {
          throw new Error("关系更新失败");
        },
      } as unknown as RelationshipService,
      personaEvolution: createServices(fixture.repositories).personaEvolution,
    };
    const run = await fixture.runs.insert(createRun());

    await expect(
      applyExtractionRun({
        repositories: fixture.repositories,
        run,
        ...failingServices,
        clock: fixedClock,
      }),
    ).rejects.toThrow("关系更新失败");
    expect((await fixture.runs.findById("run-1"))?.status).toBe("pending");
    expect(fixture.cursor.value).toBeNull();
  });
});
