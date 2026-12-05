import { describe, expect, it } from "vitest";
import { parseSseStream, SseIdleTimeoutError } from "../../src/core/providers/sse";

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

  it("cancels underlying stream cleanly on early break before EOF to avoid dangling HTTP/2 streams", async () => {
    const encoder = new TextEncoder();
    let cancelled = false;
    let pullCount = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pullCount += 1;
        if (pullCount === 1) {
          controller.enqueue(encoder.encode('event: message_stop\ndata: {"type":"message_stop"}\n\n'));
        }
        // Leave stream open without closing to simulate chunked/HTTP2 trailing bytes
      },
      cancel() {
        cancelled = true;
      },
    });

    const received = [];
    for await (const evt of parseSseStream(stream)) {
      received.push(evt);
      if (evt.event === "message_stop") {
        break;
      }
    }

    expect(received).toHaveLength(1);
    expect(cancelled).toBe(true);
  });

  it("throws SseIdleTimeoutError and cancels cleanly when stream stalls with zero bytes", async () => {
    let cancelled = false;
    const stalled = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });

    await expect(async () => {
      for await (const _evt of parseSseStream(stalled, { idleTimeoutMs: 25 })) {
        // Never emits
      }
    }).rejects.toBeInstanceOf(SseIdleTimeoutError);
    expect(cancelled).toBe(true);
  });

  it("cancels underlying stream when AbortSignal aborts during read", async () => {
    let cancelled = false;
    const ctrl = new AbortController();
    const openStream = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });

    const consumePromise = (async () => {
      for await (const _evt of parseSseStream(openStream, { signal: ctrl.signal })) {
        // Waiting
      }
    })();

    setTimeout(() => ctrl.abort(), 15);
    await consumePromise;
    expect(cancelled).toBe(true);
  });
});
