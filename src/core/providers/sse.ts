export interface SseEvent {
  event: string;
  data: string;
}

export interface ParseSseStreamOptions {
  /** Optional maximum idle duration (ms) with zero bytes received before aborting a stalled stream. */
  idleTimeoutMs?: number;
  signal?: AbortSignal;
}

export class SseIdleTimeoutError extends Error {
  public readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(
      `Stream timed out after ${Math.max(1, Math.round(timeoutMs / 1000))}s with no data received from the provider.`,
    );
    this.name = "SseIdleTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Incrementally parses a Server-Sent Events (SSE) byte stream into complete events.
 * Handles CRLF/LF line endings, multi-line `data:` blocks, UTF-8 chunk boundaries,
 * optional raw-byte idle stall protection (reset on every chunk including SSE keep-alive pings),
 * and trailing flush at EOF.
 */
export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  options?: ParseSseStreamOptions,
): AsyncGenerator<SseEvent, void, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  const idleTimeoutMs =
    typeof options?.idleTimeoutMs === "number" &&
    Number.isFinite(options.idleTimeoutMs) &&
    options.idleTimeoutMs > 0
      ? options.idleTimeoutMs
      : 0;
  let buffer = "";
  let currentEvent = "message";
  let dataLines: string[] = [];

  const readChunkWithIdleTimeout = async (): Promise<{
    value?: Uint8Array;
    done: boolean;
  }> => {
    if (idleTimeoutMs <= 0) {
      return reader.read();
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    let didIdleTimeout = false;
    try {
      const result = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            didIdleTimeout = true;
            reject(new SseIdleTimeoutError(idleTimeoutMs));
            if (!options?.signal?.aborted) {
              void reader.cancel().catch(() => {});
            }
          }, idleTimeoutMs);
        }),
      ]);
      if (didIdleTimeout) {
        throw new SseIdleTimeoutError(idleTimeoutMs);
      }
      return result;
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
  };

  const flushEvent = (): SseEvent | null => {
    if (dataLines.length === 0) {
      currentEvent = "message";
      return null;
    }
    const payload: SseEvent = {
      event: currentEvent,
      data: dataLines.join("\n"),
    };
    currentEvent = "message";
    dataLines = [];
    return payload;
  };

  try {
    while (true) {
      const { value, done } = await readChunkWithIdleTimeout();
      if (done) {
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        let line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        if (line.endsWith("\r")) {
          line = line.slice(0, -1);
        }

        if (line === "") {
          const evt = flushEvent();
          if (evt) {
            yield evt;
          }
        } else if (line.startsWith(":")) {
          // SSE comment / keep-alive ping
        } else {
          const colonIndex = line.indexOf(":");
          const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
          let val = colonIndex === -1 ? "" : line.slice(colonIndex + 1);
          if (val.startsWith(" ")) {
            val = val.slice(1);
          }

          if (field === "event") {
            currentEvent = val || "message";
          } else if (field === "data") {
            dataLines.push(val);
          }
        }

        newlineIndex = buffer.indexOf("\n");
      }
    }

    if (buffer.trim()) {
      const line = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
      if (line.startsWith("data:")) {
        const val = line.slice(5);
        dataLines.push(val.startsWith(" ") ? val.slice(1) : val);
      }
    }
    const finalEvent = flushEvent();
    if (finalEvent) {
      yield finalEvent;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors after timeout cancellation
    }
  }
}
