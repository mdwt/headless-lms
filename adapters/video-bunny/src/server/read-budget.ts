export class ReadFailed extends Error {
  constructor(readonly reason: unknown) {
    super("read failed");
  }
}

export class ReadBudget {
  private readonly halted = new AbortController();
  private failed = 0;
  private open = 0;
  private lastAttempts = 0;
  private recovered = false;
  private waiting: (() => void)[] = [];

  constructor(private readonly failureLimit: number) {}

  get stopped(): AbortSignal {
    return this.halted.signal;
  }

  get failures(): number {
    return this.failed;
  }

  tryOpen(): boolean {
    if (!this.recovered && this.failed + this.open >= this.failureLimit) {
      return false;
    }
    this.open += 1;
    return true;
  }

  close(): void {
    this.open -= 1;
    this.wake();
  }

  tryLastAttempt(): boolean {
    if (this.failed + this.lastAttempts >= this.failureLimit) {
      return false;
    }
    this.lastAttempts += 1;
    return true;
  }

  endLastAttempt(): void {
    this.lastAttempts -= 1;
    this.wake();
  }

  answered(failuresBefore: number): void {
    if (failuresBefore === this.failed) {
      this.recovered = true;
    }
  }

  fail(reason: unknown): ReadFailed {
    this.failed += 1;
    this.recovered = false;
    if (this.failed >= this.failureLimit) {
      this.stop();
    }
    return new ReadFailed(reason);
  }

  stop(): void {
    this.halted.abort();
    this.wake();
  }

  changed(): Promise<void> {
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  private wake(): void {
    for (const resolve of this.waiting.splice(0)) {
      resolve();
    }
  }
}
