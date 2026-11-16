import type { CharacterPreset } from "@secho/core";
import { banamiPreset } from "./banami.ts";
import { senjougaharaPreset } from "./senjougahara.ts";

export const characterPresets: readonly CharacterPreset[] = [banamiPreset, senjougaharaPreset];
