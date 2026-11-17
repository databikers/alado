/** A pending deadline of a DeadlineTracker; also its node in the tracker's list. */
export type Deadline = {
  // the tick at which it expires
  due: number;
  readonly expire: () => void;
  prev: Deadline | null;
  next: Deadline | null;
  // whether it is in the list (not removed and not expired yet)
  linked: boolean;
};

/**
 * Timeouts for many requests at once, without a timer per request. A setTimeout and clearTimeout on
 * every request cost alado about 15% of a small route; here a request only joins and leaves a list.
 *
 * Every deadline of one tracker has the same duration, so the list (in insertion order) is also in
 * deadline order: a tick only looks at the deadlines that are due, and `touch` restarts one by moving
 * it to the end. One interval of timeoutMs / 20 (5 ms to 1 s) runs while deadlines are pending; it is
 * unref'd, so it never keeps the process alive. A deadline expires between timeoutMs and timeoutMs
 * plus one tick after it was added or last touched, never earlier.
 */
export class DeadlineTracker {
  public readonly tickMs: number;
  private readonly ticks: number;
  private now: number = 0;
  private head: Deadline | null = null;
  private tail: Deadline | null = null;
  private interval: NodeJS.Timeout | undefined;

  constructor(timeoutMs: number) {
    this.tickMs = Math.min(1000, Math.max(5, Math.floor(timeoutMs / 20)));
    // + 1: the current tick is already under way, so it does not count
    this.ticks = Math.ceil(timeoutMs / this.tickMs) + 1;
  }

  /** Starts a deadline; `expire` is called once if it is not removed in time. */
  public add(expire: () => void): Deadline {
    const deadline: Deadline = { due: this.now + this.ticks, expire, prev: null, next: null, linked: false };
    this.link(deadline);
    if (this.interval === undefined) {
      this.interval = setInterval(() => this.tick(), this.tickMs);
      this.interval.unref?.();
    }
    return deadline;
  }

  /** Restarts a pending deadline, as if it had been added now. */
  public touch(deadline: Deadline): void {
    if (deadline.linked) {
      this.unlink(deadline);
      deadline.due = this.now + this.ticks;
      this.link(deadline);
    }
  }

  public remove(deadline: Deadline): void {
    if (deadline.linked) {
      this.unlink(deadline);
    }
  }

  private link(deadline: Deadline): void {
    deadline.prev = this.tail;
    deadline.next = null;
    if (this.tail) {
      this.tail.next = deadline;
    } else {
      this.head = deadline;
    }
    this.tail = deadline;
    deadline.linked = true;
  }

  private unlink(deadline: Deadline): void {
    if (deadline.prev) {
      deadline.prev.next = deadline.next;
    } else {
      this.head = deadline.next;
    }
    if (deadline.next) {
      deadline.next.prev = deadline.prev;
    } else {
      this.tail = deadline.prev;
    }
    deadline.prev = deadline.next = null;
    deadline.linked = false;
  }

  private tick(): void {
    this.now++;
    while (this.head && this.head.due <= this.now) {
      const deadline: Deadline = this.head;
      this.unlink(deadline);
      try {
        deadline.expire();
      } catch {
        // an expire callback answers or aborts a request and guards itself; a throw here would end
        // the process (this runs in a timer), so nothing may escape
      }
    }
    if (!this.head) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
  }
}
