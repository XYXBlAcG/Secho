import type { ChatService } from "@secho/core";

export class ChatTurnRunner {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly running = new Set<Promise<void>>();
  private readonly chat: ChatService;
  private readonly onError: (error: unknown) => void;

  constructor(chat: ChatService, onError: (error: unknown) => void) {
    this.chat = chat;
    this.onError = onError;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running.size >= 2) return;
      const work = this.chat
        .processPending()
        .then(() => {})
        .catch(this.onError)
        .finally(() => this.running.delete(work));
      this.running.add(work);
    }, 250);
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await Promise.all(this.running);
  }
}
