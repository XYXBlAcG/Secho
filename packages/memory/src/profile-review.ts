import type { LlmRequest } from "@secho/contracts";
import type {
  CharacterRepository,
  Clock,
  IdGenerator,
  LlmProviderResolver,
  MemoryRepository,
  ProfileReviewRepository,
} from "@secho/core";
import { cleanLlmText, formatMemoryLines } from "./consolidation.ts";
import { deriveSensitivity } from "./derivation.ts";

const PROFILE_REVIEW_MEMORY_LIMIT = 30;
const PROFILE_REVIEW_MAX_CHARS = 200;
const MEMORY_SCAN_LIMIT = 500;

const PROFILE_REVIEW_SYSTEM_PROMPT = `你在为用户生成一份“我目前记住的你”，供用户审阅。
要求：
- 只输出正文，分点写事实、偏好与边界，不超过 200 字。
- 不评价、不演绎、不虚构，不写建议。
- 不要标题、Markdown 代码块或解释。`;

export interface ProfileReviewInput {
  userId: string;
  characterId: string;
}

export type ProfileReviewResult = { status: "generated"; reviewId: string } | { status: "skipped" };

export interface ProfileReviewDependencies {
  characters: Pick<CharacterRepository, "findById">;
  memory: Pick<MemoryRepository, "list">;
  profileReviews: Pick<ProfileReviewRepository, "insert" | "listPending">;
  llmResolver: LlmProviderResolver;
  ids: IdGenerator;
  clock: Clock;
}

export class ProfileReviewService {
  private readonly deps: ProfileReviewDependencies;

  constructor(deps: ProfileReviewDependencies) {
    this.deps = deps;
  }

  async generateWeekly(input: ProfileReviewInput): Promise<ProfileReviewResult> {
    const character = await this.deps.characters.findById(input.characterId);
    if (!character || character.ownerId !== input.userId)
      throw new Error(`画像审阅角色不匹配：${input.characterId}`);
    const pending = await this.deps.profileReviews.listPending(input.userId, input.characterId);
    if (pending.length > 0) return { status: "skipped" };
    const memories = await this.deps.memory.list({
      userId: input.userId,
      characterId: input.characterId,
      statuses: ["active"],
      limit: MEMORY_SCAN_LIMIT,
    });
    const selected = [...memories]
      .sort((left, right) => right.importance - left.importance)
      .slice(0, PROFILE_REVIEW_MEMORY_LIMIT);
    if (selected.length === 0) return { status: "skipped" };
    const runtime = await this.deps.llmResolver.resolve(input.userId);
    const request: LlmRequest = {
      model: runtime.model,
      system: PROFILE_REVIEW_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `记忆（按重要性排序）：\n${formatMemoryLines(selected)}`,
        },
      ],
      temperature: 0.2,
      maxOutputTokens: 400,
    };
    const result = await runtime.provider.generateText(request);
    const content = cleanLlmText(result.text, PROFILE_REVIEW_MAX_CHARS);
    const review = await this.deps.profileReviews.insert({
      id: this.deps.ids.next(),
      userId: input.userId,
      characterId: input.characterId,
      content,
      memoryIds: selected.map((memory) => memory.id),
      sensitivity: deriveSensitivity(selected),
      status: "pending",
      createdAt: this.deps.clock.now(),
      reviewedAt: null,
      invalidatedAt: null,
    });
    return { status: "generated", reviewId: review.id };
  }
}
