import { Readable } from 'stream';
import { Response } from '@dto';

/** One event of an event stream (server-sent events, the format EventSource reads). */
export type ServerSentEvent = {
  // text as it is, anything else as JSON
  data: unknown;
  // the name a client listens to; without one it is a "message"
  event?: string;
  // what a client sends back as Last-Event-ID when it connects again
  id?: string | number;
  // how long the client waits before it connects again, in milliseconds
  retry?: number;
};

/** What the function given to eventStream() writes with. */
export interface EventSender {
  /**
   * Sends an event. Resolves once the client has room for more: awaited, a slow client slows the source
   * down instead of filling the memory. Once the client has left it rejects with an AbortError, which
   * ends a loop of awaited sends; it may be left unawaited in a listener.
   */
  send(event: ServerSentEvent): Promise<void>;
  /** Resolves when the client has left: for a source that calls back, await it and then unsubscribe. */
  readonly closed: Promise<void>;
}

export type EventStreamOptions = {
  // a comment is sent this often, in milliseconds, so that proxies do not close a quiet stream
  // (default 15 000, 0 for none)
  heartbeatMs?: number;
  // added to the headers of the stream; one of the same name replaces it
  headers?: Record<string, string | string[]>;
};

const lineBreak: RegExp = /\r\n|\r|\n/;
// a line break would end the field and start another one: text from a user could add events of its own
const fieldText = (name: string, value: string): string => {
  if (/[\r\n\0]/.test(value)) {
    throw new Error(`The ${name} of a server-sent event is one line of text, without line breaks`);
  }
  return `${name}: ${value}\n`;
};

/** An event as it is sent (WHATWG HTML 9.2.6). */
export function formatEvent({ data, event, id, retry }: ServerSentEvent): string {
  let text: string = '';
  if (event !== undefined) {
    text += fieldText('event', String(event));
  }
  if (id !== undefined) {
    text += fieldText('id', String(id));
  }
  if (retry !== undefined) {
    if (!Number.isSafeInteger(retry) || retry < 0) {
      throw new Error('The retry of a server-sent event is a whole number of milliseconds from 0');
    }
    text += `retry: ${retry}\n`;
  }
  const body: string | undefined = typeof data === 'string' ? data : JSON.stringify(data);
  if (body === undefined) {
    throw new Error('A server-sent event has no data: a client ignores such an event, send null or an empty text');
  }
  // every line of the data is a field of its own; the client puts them together again
  for (const line of body.split(lineBreak)) {
    text += `data: ${line}\n`;
  }
  return `${text}\n`;
}

const gone = (): Error => new DOMException('The client of the event stream has left', 'AbortError');

/**
 * The body of an event stream. The function that writes it starts when the body is first read: not for a
 * HEAD request, nor for a response a beforeSend hook replaced. Its end is the end of the stream.
 */
export class EventStreamBody extends Readable {
  // EventSender.closed; Readable has a `closed` of its own
  private readonly left: Promise<void>;
  // told about an error of the function once the stream is over, when there is no response to end with it
  public onLateError?: (error: Error) => void;
  private started: boolean = false;
  private heartbeat?: NodeJS.Timeout;
  // the sends that wait for the client to read on
  private waiting: { resolve: () => void; reject: (error: Error) => void }[] = [];

  constructor(
    private readonly run: (stream: EventSender) => void | Promise<void>,
    private readonly heartbeatMs: number,
  ) {
    super();
    this.left = new Promise((resolve) => this.once('close', resolve));
  }

  public send(event: ServerSentEvent): Promise<void> {
    if (this.destroyed || this.readableEnded) {
      return this.refused(gone());
    }
    let text: string;
    try {
      text = formatEvent(event);
    } catch (error) {
      // the stream ends with it and it is logged, also when nobody awaits this promise
      this.destroy(error as Error);
      return this.refused(error as Error);
    }
    if (this.push(text)) {
      return Promise.resolve();
    }
    const room: Promise<void> = new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject });
    });
    room.catch(() => undefined);
    return room;
  }

  // an unawaited send to a client that left is not an unhandled rejection, which would end the process
  private refused(error: Error): Promise<void> {
    const refused: Promise<void> = Promise.reject(error);
    refused.catch(() => undefined);
    return refused;
  }

  public override _read(): void {
    if (!this.started) {
      this.started = true;
      // sends the headers now: the client sees an open stream before the first event
      this.push(':\n\n');
      if (this.heartbeatMs) {
        this.heartbeat = setInterval(() => this.beat(), this.heartbeatMs);
        this.heartbeat.unref();
      }
      void this.start();
      return;
    }
    for (const { resolve } of this.waiting.splice(0)) {
      resolve();
    }
  }

  private beat(): void {
    // a client that does not read what it has is not helped by more
    if (!this.waiting.length) {
      this.push(':\n\n');
    }
  }

  private async start(): Promise<void> {
    try {
      await this.run({ send: (event) => this.send(event), closed: this.left });
      if (!this.destroyed) {
        clearInterval(this.heartbeat);
        this.push(null);
      }
    } catch (error) {
      if (!this.destroyed) {
        this.destroy(error as Error);
      } else if (error !== this.errored && (error as Error | undefined)?.name !== 'AbortError') {
        this.onLateError?.(error as Error);
      }
    }
  }

  public override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
    clearInterval(this.heartbeat);
    for (const { reject } of this.waiting.splice(0)) {
      reject(gone());
    }
    done(error);
  }
}

/**
 * A response that sends events while `run` produces them:
 *
 *     return eventStream(async (stream) => {
 *       for await (const token of tokens) {
 *         await stream.send({ event: 'token', data: token });
 *       }
 *     });
 *
 * The stream ends with the function.
 */
export function eventStream(
  run: (stream: EventSender) => void | Promise<void>,
  options: EventStreamOptions = {},
): Response<any> {
  const { heartbeatMs = 15_000, headers } = options;
  if (typeof run !== 'function') {
    throw new Error('eventStream() takes the function that sends the events');
  }
  if (!Number.isSafeInteger(heartbeatMs) || heartbeatMs < 0 || heartbeatMs > 2_147_483_647) {
    throw new Error('eventStream(): heartbeatMs should be a number of milliseconds, 0 for none');
  }
  const own: Set<string> = new Set(Object.keys(headers || {}).map((name: string) => name.toLowerCase()));
  const defaults: Record<string, string> = {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    // nginx collects a response before it passes it on, unless it is told not to
    'X-Accel-Buffering': 'no',
  };
  return {
    statusCode: 200,
    headers: {
      ...Object.fromEntries(Object.entries(defaults).filter(([name]) => !own.has(name.toLowerCase()))),
      ...headers,
    },
    body: new EventStreamBody(run, heartbeatMs),
  };
}
