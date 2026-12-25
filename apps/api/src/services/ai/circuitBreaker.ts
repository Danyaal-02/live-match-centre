import { getEnv } from "../../config/env";

export type CircuitState = "closed" | "open" | "half_open";

export class CircuitBreaker {
  private state: CircuitState = "closed";
  private consecutiveFailures = 0;
  private openedAt = 0;

  constructor(
    private readonly failureThreshold: number,
    private readonly cooldownMs: number,
    private readonly nowFn: () => number = Date.now,
  ) {}

  getState(): CircuitState {
    if (this.state === "open" && this.nowFn() - this.openedAt >= this.cooldownMs) {
      this.state = "half_open";
    }
    return this.state;
  }

  canExecute(): boolean {
    const state = this.getState();
    return state === "closed" || state === "half_open";
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.state = "closed";
  }

  recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.state === "half_open" || this.consecutiveFailures >= this.failureThreshold) {
      this.state = "open";
      this.openedAt = this.nowFn();
    }
  }

  reset(): void {
    this.state = "closed";
    this.consecutiveFailures = 0;
    this.openedAt = 0;
  }
}

let sharedBreaker: CircuitBreaker | null = null;

export function getSharedCircuitBreaker(): CircuitBreaker {
  if (!sharedBreaker) {
    const env = getEnv();
    sharedBreaker = new CircuitBreaker(
      env.AI_CIRCUIT_BREAKER_THRESHOLD,
      env.AI_CIRCUIT_BREAKER_COOLDOWN_MS,
    );
  }
  return sharedBreaker;
}
