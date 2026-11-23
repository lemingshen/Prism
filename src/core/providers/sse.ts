export interface SseEvent {
  event: string;
  data: string;
}

/**
 * Incrementally parses a Server-Sent Events (SSE) byte stream into complete events.
 * Handles CRLF/LF line endings, multi-line `data:` blocks, UTF-8 chunk boundaries,
 * and trailing flush at EOF.
 */
export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<SseEvent, void, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let currentEvent = "message";
  let dataLines: string[] = [];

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
      const { value, done } = await reader.read();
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
    reader.releaseLock();
  }
}
