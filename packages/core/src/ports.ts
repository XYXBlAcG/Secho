import type {
  CharacterCore,
  LlmProvider,
  PromptPlan,
} from "@chatbot/contracts";
import type {
  CharacterRecord,
  CharacterVersion,
  Conversation,
  ConversationMode,
  Message,
  PromptSnapshot,
  UsageEvent,
} from "./entities.ts";

export interface CreateCharacterRecord {
  id: string;
  ownerId: string;
  name: string;
  nickname: string | null;
  versionId: string;
  core: CharacterCore;
  createdAt: Date;
}

export interface CharacterRepository {
  createWithVersion(input: CreateCharacterRecord): Promise<CharacterRecord>;
  findById(id: string): Promise<CharacterRecord | null>;
  findVersion(versionId: string): Promise<CharacterVersion | null>;
  listByOwner(ownerId: string): Promise<CharacterRecord[]>;
}

export interface CreateConversationRecord {
  id: string;
  ownerId: string;
  characterId: string;
  characterVersionId: string;
  mode: ConversationMode;
  title: string | null;
  createdAt: Date;
}

export interface ConversationRepository {
  create(input: CreateConversationRecord): Promise<Conversation>;
  findById(id: string): Promise<Conversation | null>;
  listByOwner(ownerId: string): Promise<Conversation[]>;
  setActiveLeaf(conversationId: string, messageId: string): Promise<void>;
}

export interface MessageRepository {
  insert(message: Message): Promise<void>;
  findById(id: string): Promise<Message | null>;
  listPathTo(messageId: string | null): Promise<Message[]>;
}

export interface PromptSnapshotRepository {
  insert(snapshot: PromptSnapshot): Promise<void>;
  findById(id: string): Promise<PromptSnapshot | null>;
}

export interface UsageRepository {
  insert(event: UsageEvent): Promise<void>;
}

export interface Repositories {
  characters: CharacterRepository;
  conversations: ConversationRepository;
  messages: MessageRepository;
  snapshots: PromptSnapshotRepository;
  usage: UsageRepository;
}

export interface UnitOfWork {
  run<T>(work: (repositories: Repositories) => Promise<T>): Promise<T>;
}

export interface PromptComposeInput {
  character: CharacterRecord;
  history: Message[];
  currentMessage: Message;
  model: string;
  contextWindow: number;
  reservedOutput: number;
}

export interface CompiledPrompt {
  system: string;
  plan: PromptPlan;
  templateVersion: string;
}

export interface PromptComposer {
  compose(input: PromptComposeInput): CompiledPrompt;
}

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  next(): string;
}

export interface ChatModelConfig {
  model: string;
  contextWindow: number;
  reservedOutput: number;
  maxOutputTokens: number;
  temperature: number;
}

export interface ServiceDependencies {
  repositories: Repositories;
  unitOfWork: UnitOfWork;
  ids: IdGenerator;
  clock: Clock;
  llm: LlmProvider;
  composer: PromptComposer;
  model: ChatModelConfig;
}
