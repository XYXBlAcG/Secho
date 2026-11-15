import type { ProfileReviewDto, ProfileReviewListDto } from "@secho/contracts";
import { toProfileReviewDto } from "./dto.ts";
import { ChatServiceError } from "./errors.ts";
import type { CharacterRepository, Clock, ProfileReviewRepository } from "./ports.ts";

export interface ProfileReviewServiceDependencies {
  characters: CharacterRepository;
  profileReviews: ProfileReviewRepository;
  clock: Clock;
}

export class ProfileReviewService {
  private readonly deps: ProfileReviewServiceDependencies;

  constructor(deps: ProfileReviewServiceDependencies) {
    this.deps = deps;
  }

  async listPending(ownerId: string, characterId: string): Promise<ProfileReviewListDto> {
    const character = await this.deps.characters.findById(characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const reviews = await this.deps.profileReviews.listPending(ownerId, characterId);
    return reviews.map(toProfileReviewDto);
  }

  async review(
    ownerId: string,
    reviewId: string,
    action: "accept" | "dismiss",
  ): Promise<ProfileReviewDto> {
    const review = await this.deps.profileReviews.findById(reviewId);
    if (!review || review.userId !== ownerId)
      throw new ChatServiceError("memory_not_found", "画像审阅不存在");
    const updated = await this.deps.profileReviews.updateStatus(
      reviewId,
      action === "accept" ? "accepted" : "dismissed",
      this.deps.clock.now(),
    );
    return toProfileReviewDto(updated);
  }
}
