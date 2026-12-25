import { getLogger } from "../../config/logger";
import { metrics } from "../metrics.service";

export class BoundedAsyncQueue {
  private readonly pending: Array<() => Promise<void>> = [];
  private active = 0;
  private droppedCount = 0;

  constructor(
    private readonly maxSize: number,
    private readonly concurrency = 2,
  ) {}

  getPendingCount(): number {
    return this.pending.length;
  }

  getActiveCount(): number {
    return this.active;
  }

  getDroppedCount(): number {
    return this.droppedCount;
  }

  enqueue(job: () => Promise<void>): boolean {
    if (this.pending.length >= this.maxSize) {
      this.droppedCount += 1;
      metrics.incrementAiFallbacks();
      getLogger().warn(
        { maxSize: this.maxSize, droppedCount: this.droppedCount },
        "Bounded AI queue full; dropping job",
      );
      return false;
    }
    this.pending.push(job);
    this.pump();
    return true;
  }

  async drain(): Promise<void> {
    while (this.pending.length > 0 || this.active > 0) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  clear(): void {
    this.pending.length = 0;
  }

  private pump(): void {
    while (this.active < this.concurrency && this.pending.length > 0) {
      const job = this.pending.shift();
      if (!job) {
        return;
      }
      this.active += 1;
      void job()
        .catch((err) => {
          getLogger().warn({ err }, "Queued AI job failed");
        })
        .finally(() => {
          this.active -= 1;
          this.pump();
        });
    }
  }
}
