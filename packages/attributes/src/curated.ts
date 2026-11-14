import { attributeDefinitionsSchema } from "@secho/contracts";
import type { AttributeDefinition } from "@secho/contracts";
import { animeGameAttributes } from "./seed/anime-game.ts";
import { generalAttributes } from "./seed/general.ts";

export const curatedAttributes: AttributeDefinition[] = attributeDefinitionsSchema.parse([
  ...animeGameAttributes,
  ...generalAttributes,
]);

export const curatedDefinitionsVersion = curatedAttributes.reduce(
  (version, definition) => Math.max(version, definition.version),
  0,
);
