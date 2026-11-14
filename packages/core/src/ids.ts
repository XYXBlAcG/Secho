import { uuidv7 } from "uuidv7";
import type { Clock, IdGenerator } from "./ports.ts";

export function createIdGenerator(): IdGenerator {
  return { next: () => uuidv7() };
}

export function createSystemClock(): Clock {
  return { now: () => new Date() };
}
