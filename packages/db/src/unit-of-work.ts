import type { Repositories, UnitOfWork } from "@chatbot/core";
import type { Database } from "./client.ts";
import { createRepositories } from "./repositories.ts";

export function createUnitOfWork(db: Database): UnitOfWork {
  return {
    async run<T>(work: (repositories: Repositories) => Promise<T>): Promise<T> {
      return db.transaction((tx) => work(createRepositories(tx)));
    },
  };
}
