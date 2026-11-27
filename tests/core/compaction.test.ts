import { describe, expect, it, vi } from "vitest";
import {
  chunkCompactionTurns,
  cleanMessageTextForCompaction,
  computeCompactionBudget,
  computeEffectivePaperTokenBudget,
  computeSinglePaperCharBudget,
  enforceHardSummaryCap,
  prepareCompactionTranscript,
} from "../../src/core/chat/compaction";
import { compactConversationWithProvider, type FetchLike } from "../../src/core/providers/client";
import type { LlmChatMessage, ProviderProfile } from "../../src/core/types";
import { estimateTokens } from "../../src/core/uiHelpers";

function makeSseResponse(lines: string[]): Response {
  const payload = lines.join("");
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function makeOpenAiChatChunk(text: string): Response {
  return makeSseResponse([
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
    "data: [DONE]\n\n",
  ]);
}

describe("optimized context compaction engine", () => {
  it("scales paper context budget proportionally on small custom caps without breaking large windows", () => {
    // Tight 10k custom cap: paper gets ~4.6k tokens (18.4k chars), leaving >5k for conversation
    expect(computeSinglePaperCharBudget(10_240)).toBe(18_432);
    expect(computeEffectivePaperTokenBudget(9_600, 10_240)).toBe(4_608);

    // Normal 128k / 200k window: full 14-page paper (9.6k tok) fits 100% unclipped
    expect(computeEffectivePaperTokenBudget(9_600, 128_000)).toBe(9_600);
    expect(computeEffectivePaperTokenBudget(9_600, 200_000)).toBe(9_600);
    expect(computeSinglePaperCharBudget(200_000)).toBe(260_000);
  });

  it("computes tight adaptive compaction budgets targeting ~80%+ reduction", () => {
    // Repro of the user's ~1.9k DeepSeek chat under a 10k cap
    const smallCap = computeCompactionBudget(1_940, 10_240);
    expect(smallCap.targetTokens).toBeLessThanOrEqual(400);
    expect(smallCap.targetTokens).toBeGreaterThanOrEqual(250);
    expect(smallCap.acceptableCeilingTokens).toBeLessThan(900);

    // Large 50k conversation under a 200k window caps checkpoint at <= 1,000 tokens
    const largeCap = computeCompactionBudget(50_000, 200_000);
    expect(largeCap.targetTokens).toBe(1_000);
    expect(largeCap.maxOutputTokens).toBeLessThanOrEqual(1_300);
  });

  it("strips citation manifests, trims oversized code dumps, and tags prior checkpoints for merge-and-prune", () => {
    const giantCode = "```json\n" + '{"a":1}\n'.repeat(300) + "```";
    const cleaned = cleanMessageTextForCompaction(
      `Summary [1]\n\n\n\n${giantCode}\n<!-- prism-citations [{"id":1,"page":2}] -->`,
    );
    expect(cleaned).not.toContain("prism-citations");
    expect(cleaned).toContain("[truncated ");
    expect(cleaned).not.toContain("\n\n\n");

    const transcript = prepareCompactionTranscript([
      {
        role: "user",
        parts: [
          {
            type: "text",
            text: "[Compacted conversation summary from earlier turns]\n**Discussed:** Sec 2 (p. 3).",
          },
        ],
      },
      {
        role: "assistant",
        parts: [{ type: "text", text: "Understood. Continuing from the compacted context." }],
      },
      {
        role: "user",
        parts: [{ type: "text", text: "Now explain Fig. 3." }],
      },
    ]);
    expect(transcript.hasPriorCheckpoint).toBe(true);
    expect(transcript.turns).toHaveLength(2);
    expect(transcript.turns[0]?.roleLabel).toBe("PRIOR_STATE");
    expect(transcript.turns[1]?.roleLabel).toBe("USER");
  });

  it("chunks oversized transcripts on turn boundaries and enforces line-safe hard caps", () => {
    const turns = Array.from({ length: 6 }, (_, i) => ({
      roleLabel: i % 2 === 0 ? "USER" : "ASSISTANT",
      text: `Turn ${i + 1}: ` + "research content ".repeat(120),
      isPriorCheckpoint: false,
    }));
    const chunks = chunkCompactionTurns(turns, 4_500);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(4_500);
    }

    const longSummary = Array.from({ length: 40 }, (_, i) => `- Bullet ${i + 1}: important point`).join(
      "\n",
    );
    const capped = enforceHardSummaryCap(longSummary, 100);
    expect(estimateTokens(capped)).toBeLessThanOrEqual(105);
    expect(capped.split("\n").every((line) => line.startsWith("- Bullet "))).toBe(true);
  });

  it("passes tight academic instructions to native OpenAI & Claude compaction and propagates OpenAI output_tokens", async () => {
    const openaiProfile: ProviderProfile = {
      id: "oa-native",
      name: "OpenAI",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-6.2-astra",
      maxContextTokens: 14_336,
    };

    const oaFetch = vi.fn<FetchLike>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          output: [{ type: "compaction", encrypted_content: "enc_tight_v2" }],
          usage: { input_tokens: 4200, output_tokens: 280 },
        }),
        { status: 200 },
      ),
    );
    const oaRes = await compactConversationWithProvider({
      profile: openaiProfile,
      apiKey: "sk-oa",
      messages: [
        { role: "user", parts: [{ type: "text", text: "Explain FedConv" }] },
        { role: "assistant", parts: [{ type: "text", text: "FedConv uses weight convolution. ".repeat(120) }] },
      ],
      maxContextTokens: 14_336,
      fetchImpl: oaFetch,
    });
    expect(oaRes.method).toBe("native-openai");
    expect(oaRes.reportedTokensAfter).toBe(280);
    const oaSentBody = JSON.parse(String(oaFetch.mock.calls[0]?.[1]?.body ?? "{}")) as {
      instructions?: string;
    };
    expect(oaSentBody.instructions).toContain("HARD LIMIT:");

    const claudeProfile: ProviderProfile = {
      id: "cl-native",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-5-5",
    };
    const clFetch = vi.fn<FetchLike>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          content: [{ type: "compaction", content: "**Discussed:** Eq. 1–4 (p. 3)." }],
        }),
        { status: 200 },
      ),
    );
    const clRes = await compactConversationWithProvider({
      profile: claudeProfile,
      apiKey: "sk-ant",
      messages: [
        { role: "user", parts: [{ type: "text", text: "Deep technical discussion. ".repeat(7500) }] },
        { role: "assistant", parts: [{ type: "text", text: "Detailed derivations." }] },
      ],
      fetchImpl: clFetch,
    });
    expect(clRes.method).toBe("native-claude");
    const clSentBody = JSON.parse(String(clFetch.mock.calls[0]?.[1]?.body ?? "{}")) as {
      context_management?: { edits?: Array<{ instructions?: string; pause_after_compaction?: boolean }> };
    };
    expect(clSentBody.context_management?.edits?.[0]?.pause_after_compaction).toBe(true);
    expect(clSentBody.context_management?.edits?.[0]?.instructions).toContain("HARD LIMIT:");
  });

  it("runs automatic condensation pass on verbose DeepSeek summaries while preserving reasoning max_tokens headroom", async () => {
    const deepseekProfile: ProviderProfile = {
      id: "ds-1",
      name: "DeepSeek",
      category: "other",
      apiStyle: "openai",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-flash",
      maxContextTokens: 10_240,
    };

    const messages: LlmChatMessage[] = [
      { role: "user", parts: [{ type: "text", text: "Summarize FedConv contributions" }] },
      {
        role: "assistant",
        parts: [{ type: "text", text: "Detailed FedConv analysis covering SR and weight conv. ".repeat(80) }],
      },
      { role: "user", parts: [{ type: "text", text: "Explain Figure 8" }] },
      {
        role: "assistant",
        parts: [{ type: "text", text: "Figure 8 Grad-CAM saliency maps show preserved attention. ".repeat(70) }],
      },
    ];

    // Pass 1 simulates a bloated 1.4k-token summary (like the user's screenshot);
    // Pass 2 tightens it down to ~120 tokens!
    const bloatedPass1 = "Verbose paragraph repeating the whole paper background. ".repeat(100);
    const tightPass2 =
      "**Discussed:** FedConv overview (p. 1–4), Fig. 8 Grad-CAM (p. 9).\n" +
      "**Established:** Server applies learned (9,5) weight convolution per client SR; 75% sub-model keeps salient regions vs pruning.";

    const fetchMock = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(makeOpenAiChatChunk(bloatedPass1))
      .mockResolvedValueOnce(makeOpenAiChatChunk(tightPass2));

    const res = await compactConversationWithProvider({
      profile: deepseekProfile,
      apiKey: "sk-ds",
      messages,
      maxContextTokens: 10_240,
      fetchImpl: fetchMock,
    });

    expect(res.method).toBe("prompt-fallback");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.summary).toBe(tightPass2);
    expect(estimateTokens(res.summary)).toBeLessThan(200);

    // Ensure DeepSeek kept >= 2048 max_tokens headroom so implicit reasoning never starves text output
    const pass1Body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? "{}")) as {
      max_tokens?: number;
    };
    expect(pass1Body.max_tokens).toBeGreaterThanOrEqual(2048);
  });

  it("uses hierarchical chunked map-reduce compaction when history exceeds single-shot cap", async () => {
    const localProfile: ProviderProfile = {
      id: "ol-1",
      name: "Ollama",
      category: "other",
      apiStyle: "openai",
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "llama3.2",
      apiKeyRequired: false,
      maxContextTokens: 8_192,
    };

    // >24k chars exceeds singleShotInputCharBudget (~18k chars for 8k window)
    const bigTurns: LlmChatMessage[] = [
      { role: "user", parts: [{ type: "text", text: "Turn 1: " + "alpha ".repeat(1400) }] },
      { role: "assistant", parts: [{ type: "text", text: "Reply 1: " + "beta ".repeat(1400) }] },
      { role: "user", parts: [{ type: "text", text: "Turn 2: " + "gamma ".repeat(1400) }] },
      { role: "assistant", parts: [{ type: "text", text: "Reply 2: " + "delta ".repeat(1400) }] },
    ];

    const fetchMock = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(makeOpenAiChatChunk("- Chunk 1: alpha/beta findings (p. 2)"))
      .mockResolvedValueOnce(makeOpenAiChatChunk("- Chunk 2: gamma/delta findings (p. 5)"))
      .mockResolvedValueOnce(
        makeOpenAiChatChunk(
          "**Discussed:** alpha/beta (p. 2), gamma/delta (p. 5).\n**Established:** Unified findings.",
        ),
      );

    const res = await compactConversationWithProvider({
      profile: localProfile,
      apiKey: "",
      messages: bigTurns,
      maxContextTokens: 8_192,
      fetchImpl: fetchMock,
    });

    expect(res.method).toBe("prompt-fallback");
    // 2 map chunk calls + 1 reduce merge call
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(res.summary).toContain("Unified findings");
  });
});
