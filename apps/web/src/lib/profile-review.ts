import type { ProfileReviewDto } from "@secho/contracts";

export function normalizeProfileReviewContent(content: string): string {
  return content.replace(/\r\n?/g, "\n").trim();
}

export function visibleProfileReviews(reviews: ProfileReviewDto[]): ProfileReviewDto[] {
  return reviews
    .filter((review) => review.status === "pending")
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
}
