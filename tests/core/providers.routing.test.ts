import { describe, expect, it } from "vitest";
import { resolveModelCapabilities } from "../../src/core/providers/catalog";
import { messagesContainImages, resolveProviderForTask } from "../../src/core/providers/routing";
import type { ProviderProfileSummary, TaskRoutingConfig } from "../../src/core/types";

function makeSummary(
  id: string,
  category: ProviderProfileSummary["category"],
  apiStyle: ProviderProfileSummary["apiStyle"],
  model: string,
  baseUrl: string,
): ProviderProfileSummary {
  return {
    id,
    name: id,
    category,
    apiStyle,
    baseUrl,
    model,
    hasApiKey: true,
    capabilities: resolveModelCapabilities(category, apiStyle, model, undefined, baseUrl),
  };
}

describe("task-based model routing (FR-1.3)", () => {
  const deepseek = makeSummary(
    "p-ds",
    "other",
    "openai",
    "deepseek-chat",
    "https://api.deepseek.com/v1",
  );
  const claude = makeSummary(
    "p-claude",
    "claude",
    "claude",
    "claude-sonnet-4-6",
    "https://api.anthropic.com/v1",
  );
  const geminiFlash = makeSummary(
    "p-fast",
    "google",
    "google",
    "gemini-2.5-flash",
    "https://generativelanguage.googleapis.com/v1beta",
  );
  const ollamaEmbed = makeSummary(
    "p-embed",
    "other",
    "openai",
    "nomic-embed-text",
    "http://localhost:11434/v1",
  );

  const all = [deepseek, claude, geminiFlash, ollamaEmbed];

  it("resolves explicit role assignments for chat, fast, vision, and embedding", () => {
    const routing: TaskRoutingConfig = {
      chat: "p-claude",
      fast: "p-fast",
      vision: "p-claude",
      embedding: "p-embed",
    };

    expect(resolveProviderForTask("chat", all, "p-ds", routing).profile?.id).toBe("p-claude");
    expect(resolveProviderForTask("fast", all, "p-claude", routing).profile?.id).toBe("p-fast");
    expect(resolveProviderForTask("vision", all, "p-ds", routing).profile?.id).toBe("p-claude");
    expect(resolveProviderForTask("embedding", all, "p-claude", routing).profile?.id).toBe(
      "p-embed",
    );
  });

  it("falls back smartly for vision when active chat model is text-only and auto-detects embedding profiles", () => {
    const emptyRouting: TaskRoutingConfig = {};

    // DeepSeek text-only active -> vision falls back to first vision-capable profile (Claude)
    const vision = resolveProviderForTask("vision", all, "p-ds", emptyRouting);
    expect(vision.profile?.id).toBe("p-claude");
    expect(vision.source).toBe("vision-fallback");

    // Fast falls back to active chat model
    const fast = resolveProviderForTask("fast", all, "p-ds", emptyRouting);
    expect(fast.profile?.id).toBe("p-ds");
    expect(fast.source).toBe("active");

    // Embedding auto-detects nomic-embed-text even if not explicitly routed
    const embed = resolveProviderForTask("embedding", all, "p-claude", emptyRouting);
    expect(embed.profile?.id).toBe("p-embed");
    expect(embed.source).toBe("embedding-auto");
  });

  it("detects multimodal image parts in chat message arrays", () => {
    expect(
      messagesContainImages([{ role: "user", parts: [{ type: "text", text: "hello" }] }]),
    ).toBe(false);
    expect(
      messagesContainImages([
        {
          role: "user",
          parts: [
            { type: "text", text: "What is in this figure?" },
            { type: "image", mimeType: "image/png", dataBase64: "AAAA" },
          ],
        },
      ]),
    ).toBe(true);
  });
});
