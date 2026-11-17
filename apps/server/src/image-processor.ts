import sharp from "sharp";
import type { ImageProcessor, ProcessedImage } from "@secho/core";
import { ChatServiceError } from "@secho/core";

export class SharpImageProcessor implements ImageProcessor {
  async process(data: Uint8Array): Promise<ProcessedImage> {
    try {
      const image = sharp(data, { limitInputPixels: 40000000, animated: false });
      const metadata = await image.metadata();
      if (!["jpeg", "png", "webp"].includes(metadata.format ?? "") || (metadata.pages ?? 1) > 1)
        throw new Error("unsupported image");
      const output = await image
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .png()
        .toBuffer({ resolveWithObject: true });
      return {
        mediaType: "image/png",
        data: new Uint8Array(output.data),
        width: output.info.width,
        height: output.info.height,
      };
    } catch {
      throw new ChatServiceError("invalid_input", "请上传有效的JPEG、PNG或WebP图片");
    }
  }
}
