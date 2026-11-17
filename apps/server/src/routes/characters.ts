import {
  characterCardExportFormatSchema,
  characterCardImportInputSchema,
  createCharacterInputSchema,
  personaEditInputSchema,
  previewPersonaInputSchema,
  saveCharacterAddressInputSchema,
  setPersonaFrozenInputSchema,
  updateCharacterVersionInputSchema,
} from "@secho/contracts";
import type { CharacterCardExportFormat } from "@secho/contracts";
import { compilePersona, suggestAttributeWeights } from "@secho/attributes";
import {
  CharacterCardError,
  characterCardTemplate,
  extractCharacterCardJsonFromPng,
  parseCharacterCard,
} from "@secho/core";
import type { ParsedCharacterCard } from "@secho/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { parseBody, parseParams, parseQuery } from "../parsers.ts";
import { authenticate } from "../session.ts";

const characterParamsSchema = z.object({ id: z.uuid() });
const characterVersionParamsSchema = z.object({ id: z.uuid(), versionId: z.uuid() });
const exportQuerySchema = z.object({ format: characterCardExportFormatSchema.default("v3") });
const templateQuerySchema = z.object({ v: z.enum(["2", "3"]).default("3") });

export function registerCharacterRoutes(app: FastifyInstance, context: AppContext): void {
  app.get("/api/characters", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    return context.services.characters.list(user.id);
  });

  app.post("/api/characters", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const input = parseBody(request, createCharacterInputSchema);
    const character = await context.services.characters.create(user.id, input);
    return reply.code(201).send(character);
  });

  app.get("/api/characters/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    return context.services.characters.get(user.id, id);
  });

  app.delete("/api/characters/:id", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    await context.services.characters.delete(user.id, id);
    return reply.code(204).send();
  });

  app.patch("/api/characters/:id/persona-freeze", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const input = parseBody(request, setPersonaFrozenInputSchema);
    return context.services.characters.setPersonaFrozen(user.id, id, input.frozen);
  });

  app.get("/api/characters/:id/versions", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    return context.services.characters.listVersions(user.id, id);
  });

  app.post("/api/characters/:id/versions", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const input = parseBody(request, updateCharacterVersionInputSchema);
    const character = await context.services.characters.createVersion(user.id, id, input);
    return reply.code(201).send(character);
  });

  app.post("/api/characters/:id/versions/:versionId/activate", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id, versionId } = parseParams(request, characterVersionParamsSchema);
    return context.services.characters.activateVersion(user.id, id, versionId);
  });

  app.post("/api/characters/:id/preview", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const input = parseBody(request, previewPersonaInputSchema);
    return context.services.preview.preview(user.id, id, input);
  });

  app.post("/api/characters/import", { bodyLimit: 16 * 1024 * 1024 }, async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const input = parseBody(request, characterCardImportInputSchema);
    let parsed: ParsedCharacterCard;
    if (input.kind === "json") {
      parsed = parseCharacterCard(input.card);
    } else {
      const bytes = Buffer.from(input.pngBase64, "base64");
      if (bytes.length === 0) throw new CharacterCardError("invalid_png", "PNG 数据无效");
      const extracted = extractCharacterCardJsonFromPng(bytes);
      parsed = parseCharacterCard(extracted.card);
      parsed.warnings.push(...extracted.warnings);
    }
    const character = await context.services.characters.importCard(user.id, parsed);
    const suggestedAttributeWeights = suggestAttributeWeights({
      text: [
        parsed.core.description,
        parsed.core.personality,
        parsed.core.scenario,
        parsed.core.exampleDialogue,
      ].join("\n"),
      tags: parsed.tags,
      definitions: context.attributeCatalog.definitions,
    });
    const attributePlan = compilePersona({
      weights: suggestedAttributeWeights,
      definitions: context.attributeCatalog.definitions,
    });
    return reply.code(201).send({
      character,
      suggestedAttributeWeights,
      attributePlan,
      warnings: parsed.warnings,
    });
  });

  app.get("/api/character-cards/template", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { v } = parseQuery(request, templateQuerySchema);
    const format: CharacterCardExportFormat = v === "2" ? "v2" : "v3";
    return reply
      .header(
        "content-disposition",
        `attachment; filename="secho-character-card-template-${format}.json"`,
      )
      .send(characterCardTemplate(format));
  });

  app.get("/api/characters/:id/export", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const { format } = parseQuery(request, exportQuerySchema);
    const file = await context.services.characters.exportCard(user.id, id, format);
    const name = typeof file.data.name === "string" ? file.data.name : "character";
    return reply
      .header(
        "content-disposition",
        `attachment; filename="${encodeURIComponent(name)}-${format}.json"`,
      )
      .send(file);
  });

  app.get("/api/characters/:id/address", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    return context.services.characters.getAddress(user.id, id);
  });

  app.put("/api/characters/:id/address", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const input = parseBody(request, saveCharacterAddressInputSchema);
    return context.services.characters.setAddress(user.id, id, input);
  });

  app.post("/api/characters/:id/persona-edit", async (request, reply) => {
    const user = await authenticate(context, request, reply);
    if (!user) return reply;
    const { id } = parseParams(request, characterParamsSchema);
    const input = parseBody(request, personaEditInputSchema);
    return context.services.personaEdit.suggest(user.id, id, input);
  });
}
