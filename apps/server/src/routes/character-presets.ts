import type { CharacterPresetDto } from "@secho/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { HttpError } from "../http-errors.ts";
import { parseParams } from "../parsers.ts";
import { characterPresets } from "../presets/index.ts";
import { authenticate } from "../session.ts";

const presetParamsSchema = z.object({ presetId: z.string().min(1) });

export function registerCharacterPresetRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/character-presets", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const presets: CharacterPresetDto[] = characterPresets.map((preset) => ({
      id: preset.id,
      name: preset.name,
      nickname: preset.nickname,
      description: Array.from(preset.core.description).slice(0, 80).join(""),
      tags: preset.tags,
      defaultAddress: preset.defaultAddress,
      personaFrozenByDefault: preset.personaFrozenByDefault,
    }));
    return presets;
  });

  app.post("/api/character-presets/:presetId/instantiate", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { presetId } = parseParams(request, presetParamsSchema);
    const preset = characterPresets.find((item) => item.id === presetId);
    if (preset === undefined) throw new HttpError(404, "not_found", "预设角色不存在");
    const character = await context.services.characters.createFromPreset(user.id, preset);
    return reply.code(201).send(character);
  });
}
