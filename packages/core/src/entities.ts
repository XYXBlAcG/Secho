import type { AttributePlan, AttributeWeights, CharacterCore, PromptPlan } from "@secho/contracts";

export type CharacterVisibility = "private" | "public";
export type ConversationMode = "companion" | "stage" | "work";
export type MessageSenderType = "user" | "character" | "system";

export interface CharacterVersion {
  id: string;
  characterId: string;
  version: number;
  core: CharacterCore;
  attributeWeights: AttributeWeights;
  createdAt: Date;
}

export interface CharacterRecord {
  id: string;
  ownerId: string;
  name: string;
  nickname: string | null;
  visibility: CharacterVisibility;
  currentVersionId: string;
  currentVersion: CharacterVersion;
  createdAt: Date;
}

export interface Conversation {
  id: string;
  ownerId: string;
  characterId: string;
  characterVersionId: string;
  mode: ConversationMode;
  title: string | null;
  activeLeafMessageId: string | null;
  createdAt: Date;
}

export interface Message {
  id: string;
  conversationId: string;
  parentId: string | null;
  senderType: MessageSenderType;
  senderId: string;
  content: string;
  promptSnapshotId: string | null;
  createdAt: Date;
}

export interface PromptTokenCounts {
  prompt: number;
  contextWindow: number;
  reservedOutput: number;
}

export interface PromptSnapshot {
  id: string;
  conversationId: string;
  messageId: string | null;
  model: string;
  templateVersion: string;
  plan: PromptPlan;
  attributePlan: AttributePlan | null;
  tokenCounts: PromptTokenCounts;
  hash: string;
  createdAt: Date;
}

export interface UsageEvent {
  id: string;
  userId: string;
  conversationId: string;
  kind: "chat";
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  createdAt: Date;
}
