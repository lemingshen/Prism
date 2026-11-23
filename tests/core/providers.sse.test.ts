import { describe, expect, it } from "vitest";
import { parseSseStream } from "../../src/core/providers/sse";

function makeByteStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe("parseSseStream", () => {
  it("parses chunked SSE frames with comments, CRLF, and multi-line data", async () => {
    const stream = makeByteStream([
      ": keepalive\r\n",
      "event: content_block_delta\r\ndata: {\"a\":",
      "1}\r\n\r\n",
      "data: line1\ndata: line2\n\n",
      "data: [DONE]",
    ]);

    const events = [];
    for await (const evt of parseSseStream(stream)) {
      events.push(evt);
    }

    expect(events).toEqual([
      { event: "content_block_delta", data: '{"a":1}' },
      { event: "message", data: "line1\nline2" },
      { event: "message", data: "[DONE]" },
    ]);
  });
});
