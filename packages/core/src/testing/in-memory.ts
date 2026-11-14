import type {
  AttributeDefinition,
  AttributePlan,
  LlmProvider,
  LlmRequest,
  LlmStreamResult,
  LlmTextResult,
  LlmUsage,
} from "@secho/contracts";
import { compilePrompt } from "@secho/contracts";
import type {
  CharacterRecord,
  CharacterVersion,
  Conversation,
  Message,
  PromptSnapshot,
  UsageEvent,
} from "../entities.ts";
import type {
  CharacterRepository,
  ChatModelConfig,
  Clock,
  CompiledPrompt,
  ConversationRepository,
  AddCharacterVersionRecord,
  CreateCharacterRecord,
  CreateConversationRecord,
  IdGenerator,
  MessageRepository,
  PromptComposeInput,
  PromptComposer,
  PromptSnapshotRepository,
  Repositories,
  UnitOfWork,
  UsageRepository,
} from "../ports.ts";

export const EMPTY_ATTRIBUTE_PLAN: AttributePlan = {
  templateVersion: "persona-test",
  selections: [],
  dropped: [],
  conflicts: [],
  synergies: [],
  categoryBudgets: {
    appearance: 0,
    personality: 0,
    relationship: 0,
    speech: 0,
    habit: 0,
    ability: 0,
    background: 0,
  },
  hash: "test-plan-hash",
};

const DEFAULT_USAGE: LlmUsage = {
  inputTokens: 12,
  outputTokens: 4,
  totalTokens: 16,
  latencyMs: 80,
};

export class InMemoryCharacterRepository implements CharacterRepository {
  readonly characters: CharacterRecord[] = [];
  readonly versions: CharacterVersion[] = [];

  async createWithVersion(input: CreateCharacterRecord): Promise<CharacterRecord> {
    const version: CharacterVersion = {
      id: input.versionId,
      characterId: input.id,
      version: 1,
      core: input.core,
      attributeWeights: input.attributeWeights,
      createdAt: input.createdAt,
    };
    const record: CharacterRecord = {
      id: input.id,
      ownerId: input.ownerId,
      name: input.name,
      nickname: input.nickname,
      visibility: "private",
      currentVersionId: version.id,
      currentVersion: version,
      createdAt: input.createdAt,
    };
    this.versions.push(version);
    this.characters.push(record);
    return record;
  }

  async addVersion(input: AddCharacterVersionRecord): Promise<CharacterRecord> {
    const character = this.characters.find((item) => item.id === input.characterId);
    if (!character) throw new Error(`character ${input.characterId} 不存在`);
    const version: CharacterVersion = {
      id: input.versionId,
      characterId: input.characterId,
      version: character.currentVersion.version + 1,
      core: input.core,
      attributeWeights: input.attributeWeights,
      createdAt: input.createdAt,
    };
    this.versions.push(version);
    character.currentVersionId = version.id;
    character.currentVersion = version;
    return character;
  }

  async activateVersion(characterId: string, versionId: string): Promise<CharacterRecord> {
    const character = this.characters.find((item) => item.id === characterId);
    if (!character) throw new Error(`character ${characterId} 不存在`);
    const version = this.versions.find((item) => item.id === versionId);
    if (!version) throw new Error(`version ${versionId} 不存在`);
    character.currentVersionId = version.id;
    character.currentVersion = version;
    return character;
  }

  async findById(id: string): Promise<CharacterRecord | null> {
    return this.characters.find((character) => character.id === id) ?? null;
  }

  async findVersion(versionId: string): Promise<CharacterVersion | null> {
    return this.versions.find((version) => version.id === versionId) ?? null;
  }

  async listVersions(characterId: string): Promise<CharacterVersion[]> {
    return this.versions
      .filter((version) => version.characterId === characterId)
      .sort((left, right) => left.version - right.version);
  }

  async listByOwner(ownerId: string): Promise<CharacterRecord[]> {
    return this.characters.filter((character) => character.ownerId === ownerId);
  }
}

export class InMemoryConversationRepository implements ConversationRepository {
  readonly items: Conversation[] = [];

  async create(input: CreateConversationRecord): Promise<Conversation> {
    const conversation: Conversation = {
      id: input.id,
      ownerId: input.ownerId,
      characterId: input.characterId,
      characterVersionId: input.characterVersionId,
      mode: input.mode,
      title: input.title,
      activeLeafMessageId: null,
      createdAt: input.createdAt,
    };
    this.items.push(conversation);
    return conversation;
  }

  async findById(id: string): Promise<Conversation | null> {
    return this.items.find((conversation) => conversation.id === id) ?? null;
  }

  async listByOwner(ownerId: string): Promise<Conversation[]> {
    return this.items.filter((conversation) => conversation.ownerId === ownerId);
  }

  async setActiveLeaf(conversationId: string, messageId: string): Promise<void> {
    const conversation = this.items.find((item) => item.id === conversationId);
    if (!conversation) throw new Error(`conversation ${conversationId} 不存在`);
    conversation.activeLeafMessageId = messageId;
  }
}

export class InMemoryMessageRepository implements MessageRepository {
  readonly items: Message[] = [];

  async insert(message: Message): Promise<void> {
    this.items.push({ ...message });
  }

  async findById(id: string): Promise<Message | null> {
    return this.items.find((message) => message.id === id) ?? null;
  }

  async listPathTo(messageId: string | null): Promise<Message[]> {
    if (!messageId) return [];
    const byId = new Map(this.items.map((message) => [message.id, message]));
    const path: Message[] = [];
    let current = byId.get(messageId);
    while (current) {
      path.unshift({ ...current });
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return path;
  }
}

export class InMemoryPromptSnapshotRepository implements PromptSnapshotRepository {
  readonly items: PromptSnapshot[] = [];

  async insert(snapshot: PromptSnapshot): Promise<void> {
    this.items.push(snapshot);
  }

  async findById(id: string): Promise<PromptSnapshot | null> {
    return this.items.find((snapshot) => snapshot.id === id) ?? null;
  }
}

export class InMemoryUsageRepository implements UsageRepository {
  readonly items: UsageEvent[] = [];

  async insert(event: UsageEvent): Promise<void> {
    this.items.push(event);
  }
}

export class InMemoryRepositories implements Repositories, UnitOfWork {
  readonly characters = new InMemoryCharacterRepository();
  readonly conversations = new InMemoryConversationRepository();
  readonly messages = new InMemoryMessageRepository();
  readonly snapshots = new InMemoryPromptSnapshotRepository();
  readonly usage = new InMemoryUsageRepository();

  async run<T>(work: (repositories: Repositories) => Promise<T>): Promise<T> {
    return work(this);
  }
}

export function createFixedClock(start = new Date("2026-11-14T00:00:00.000Z")): Clock & {
  advance: (milliseconds: number) => void;
} {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance: (milliseconds) => {
      current += milliseconds;
    },
  };
}

export function createSequentialIds(prefix = "id"): IdGenerator {
  let count = 0;
  return {
    next: () => {
      count += 1;
      return `${prefix}-${count}`;
    },
  };
}

export class StubPromptComposer implements PromptComposer {
  readonly inputs: PromptComposeInput[] = [];
  private readonly baseSystem: string;
  private readonly templateVersion: string;

  constructor(options: { system?: string; templateVersion?: string } = {}) {
    this.baseSystem = options.system ?? "SYSTEM";
    this.templateVersion = options.templateVersion ?? "test-v1";
  }

  compose(input: PromptComposeInput): CompiledPrompt {
    this.inputs.push(input);
    const history = input.history
      .map((message) => `${message.senderType}:${message.content}`)
      .join("\n");
    const content = history.length > 0 ? `${this.baseSystem}\n${history}` : this.baseSystem;
    const plan = compilePrompt(
      [{ id: "system", priority: 100, minTokens: 1, maxTokens: 500, trim: "drop", content }],
      {
        model: input.model,
        contextWindow: input.contextWindow,
        reservedOutput: input.reservedOutput,
      },
    );
    return {
      system: plan.sections
        .map((section) => section.content)
        .filter((section) => section.length > 0)
        .join("\n\n"),
      plan,
      templateVersion: this.templateVersion,
      attributePlan: EMPTY_ATTRIBUTE_PLAN,
    };
  }
}

export interface StubLlmBehavior {
  deltas?: string[];
  text?: string;
  error?: Error;
  usage?: LlmUsage;
}

export class StubLlmProvider implements LlmProvider {
  readonly requests: LlmRequest[] = [];
  streamText?: (request: LlmRequest) => Promise<LlmStreamResult>;

  private readonly behavior: StubLlmBehavior;

  constructor(behavior: StubLlmBehavior = {}) {
    this.behavior = behavior;
    if (behavior.deltas) {
      const deltas = behavior.deltas;
      this.streamText = async (request) => {
        this.requests.push(request);
        if (behavior.error) throw behavior.error;
        return {
          textStream: (async function* () {
            for (const delta of deltas) yield delta;
          })(),
          usage: Promise.resolve(behavior.usage ?? DEFAULT_USAGE),
        };
      };
    }
  }

  async generateText(request: LlmRequest): Promise<LlmTextResult> {
    this.requests.push(request);
    if (this.behavior.error) throw this.behavior.error;
    return {
      text: this.behavior.text ?? this.behavior.deltas?.join("") ?? "默认回复",
      usage: this.behavior.usage ?? DEFAULT_USAGE,
    };
  }

  async generateObject(): Promise<never> {
    throw new Error("StubLlmProvider 不支持 generateObject");
  }
}

export interface CoreFixture {
  repositories: InMemoryRepositories;
  clock: Clock & { advance: (milliseconds: number) => void };
  ids: IdGenerator;
  llm: LlmProvider;
  composer: PromptComposer;
  model: ChatModelConfig;
  attributeDefinitions: AttributeDefinition[];
}

export function createCoreFixture(
  overrides: {
    llm?: LlmProvider;
    composer?: PromptComposer;
    model?: Partial<ChatModelConfig>;
  } = {},
): CoreFixture {
  return {
    repositories: new InMemoryRepositories(),
    clock: createFixedClock(),
    ids: createSequentialIds(),
    llm: overrides.llm ?? new StubLlmProvider({ deltas: ["你", "好"] }),
    composer: overrides.composer ?? new StubPromptComposer(),
    model: {
      model: "test-model",
      contextWindow: 8192,
      reservedOutput: 512,
      maxOutputTokens: 256,
      temperature: 0.8,
      ...overrides.model,
    },
    attributeDefinitions: [],
  };
}
