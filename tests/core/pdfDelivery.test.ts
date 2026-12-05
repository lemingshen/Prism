import { afterEach, describe, expect, it } from "vitest";
import {
  buildNativePdfCitationPrompt,
  extractStructuredCitations,
} from "../../src/core/citations";
import {
  convertPdfBytesToMarkdownPages,
  splitPdf2MdMarkdownIntoPages,
} from "../../src/core/pdf2mdAdapter";
import { buildProviderRequest } from "../../src/core/providers/adapters";
import { resolveModelCapabilities } from "../../src/core/providers/catalog";
import {
  ANTHROPIC_FILES_BETA,
  buildMultipartFormData,
  clearUploadedFileCache,
  computeAdaptiveFilesApiTimeoutMs,
  MAX_TIMEOUT_INLINE_FALLBACK_BYTES,
  prepareProviderPdfDocument,
} from "../../src/core/providers/fileUpload";
import type { ProviderProfile } from "../../src/core/types";

/**
 * Generates a valid, minimal 2-page PDF-1.4 binary in memory (zero external fixtures)
 * for end-to-end verification of `@opendocsg/pdf2md` + `unpdf`.
 */
function buildMinimalTwoPagePdf(page1Text: string, page2Text: string): Uint8Array {
  const esc = (s: string) => s.replace(/([()\\])/g, "\\$1");
  const stream1 = `BT /F1 12 Tf 72 720 Td (${esc(page1Text)}) Tj ET`;
  const stream2 = `BT /F1 12 Tf 72 720 Td (${esc(page2Text)}) Tj ET`;

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `6 0 obj\n<< /Length ${stream1.length} >>\nstream\n${stream1}\nendstream\nendobj\n`,
    `7 0 obj\n<< /Length ${stream2.length} >>\nstream\n${stream2}\nendstream\nendobj\n`,
  ];

  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(out.length);
    out += obj;
  }
  const xrefOffset = out.length;
  out += `xref\n0 ${objects.length + 1}\n`;
  out += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

afterEach(() => {
  clearUploadedFileCache();
});

describe("Native PDF upload capabilities & wire serialization", () => {
  it("enables native raw PDF upload for Claude, OpenAI, and Gemini, and disables it for DeepSeek/Ollama", () => {
    const claude = resolveModelCapabilities("claude", "claude", "claude-sonnet-5-5");
    expect(claude.supportsNativePdf).toBe(true);
    expect(claude.pdfUploadStrategy).toBe("claude-files");

    const openai = resolveModelCapabilities("openai", "openai", "gpt-6.2-sol");
    expect(openai.supportsNativePdf).toBe(true);
    expect(openai.pdfUploadStrategy).toBe("openai-files");

    const gemini = resolveModelCapabilities("google", "google", "gemini-3.8-flash");
    expect(gemini.supportsNativePdf).toBe(true);
    expect(gemini.pdfUploadStrategy).toBe("gemini-files");

    const deepseek = resolveModelCapabilities(
      "other",
      "openai",
      "deepseek-chat",
      undefined,
      "https://api.deepseek.com/v1",
    );
    expect(deepseek.supportsNativePdf).toBe(false);
    expect(deepseek.pdfUploadStrategy).toBe("none");

    const ollama = resolveModelCapabilities(
      "other",
      "openai",
      "qwen3:8b",
      undefined,
      "http://localhost:11434/v1",
    );
    expect(ollama.supportsNativePdf).toBe(false);
    expect(ollama.pdfUploadStrategy).toBe("none");
  });

  it("uploads raw PDF once to Anthropic Files API, caches file_id, and falls back to inline raw PDF when /files is unavailable", async () => {
    const profile: ProviderProfile = {
      id: "claude-main",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-5-5",
    };
    const fakePdfBytes = new TextEncoder().encode("%PDF-1.4 sample raw bytes");
    let uploadCalls = 0;
    let capturedHeaders: Record<string, string> = {};
    let capturedUrl = "";

    const res1 = await prepareProviderPdfDocument({
      profile,
      apiKey: "sk-ant-key",
      strategy: "claude-files",
      attachmentKey: "ATT1",
      filename: "FedConv.pdf",
      title: "FedConv",
      bytes: fakePdfBytes,
      mtimeMs: 12345,
      fetchImpl: async (url, init) => {
        uploadCalls += 1;
        capturedUrl = url;
        capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
        return new Response(JSON.stringify({ id: "file_01ABC" }), { status: 200 });
      },
    });

    expect(uploadCalls).toBe(1);
    expect(capturedUrl).toBe("https://api.anthropic.com/v1/files");
    expect(capturedHeaders["anthropic-beta"]).toBe(ANTHROPIC_FILES_BETA);
    expect(capturedHeaders["Content-Type"]).toContain("multipart/form-data; boundary=");
    expect(res1?.prepared).toMatchObject({
      fileId: "file_01ABC",
      method: "claude-files",
      cacheControl: true,
    });

    // Second call with identical file metadata hits cache (0 network calls)
    const res2 = await prepareProviderPdfDocument({
      profile,
      apiKey: "sk-ant-key",
      strategy: "claude-files",
      attachmentKey: "ATT1",
      filename: "FedConv.pdf",
      title: "FedConv",
      bytes: fakePdfBytes,
      mtimeMs: 12345,
      fetchImpl: async () => {
        uploadCalls += 1;
        throw new Error("Should not hit network on cache hit");
      },
    });
    expect(uploadCalls).toBe(1);
    expect(res2?.prepared.fileId).toBe("file_01ABC");

    // Proxy returning 404 on /v1/files falls back cleanly to raw base64 inline document
    clearUploadedFileCache();
    const fallback = await prepareProviderPdfDocument({
      profile,
      apiKey: "sk-ant-key",
      strategy: "claude-files",
      attachmentKey: "ATT2",
      filename: "FedConv.pdf",
      bytes: fakePdfBytes,
      fetchImpl: async () => new Response("Not Found", { status: 404 }),
    });
    expect(fallback?.prepared.method).toBe("claude-inline");
    expect(fallback?.prepared.dataBase64).toBeTruthy();

    // Exceeding Anthropic's 100-page PDF limit returns null so host uses @opendocsg/pdf2md
    const tooManyPages = await prepareProviderPdfDocument({
      profile,
      apiKey: "sk-ant-key",
      strategy: "claude-files",
      attachmentKey: "ATT3",
      filename: "Thesis.pdf",
      bytes: fakePdfBytes,
      pageCount: 150,
    });
    expect(tooManyPages).toBeNull();
  });

  it("fast-fails stalled /v1/files uploads via uploadTimeoutMs and negatively caches unavailable endpoints for subsequent PDFs", async () => {
    const proxyProfile: ProviderProfile = {
      id: "claude-proxy-slow",
      name: "Claude Proxy",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://proxy.example.com/v1",
      model: "claude-sonnet-5-5",
    };
    const fakePdfBytes = new TextEncoder().encode("%PDF-1.4 sample proxy bytes");
    let networkCalls = 0;
    let attemptNotices = 0;

    // 1. Stalled upload hits `uploadTimeoutMs`, aborts cleanly, and falls back to native inline base64
    const timedOut = await prepareProviderPdfDocument({
      profile: proxyProfile,
      apiKey: "sk-ant-proxy",
      strategy: "claude-files",
      attachmentKey: "ATT_TIMEOUT_1",
      filename: "paper1.pdf",
      bytes: fakePdfBytes,
      uploadTimeoutMs: 40,
      onFilesApiAttemptStart: () => {
        attemptNotices += 1;
      },
      fetchImpl: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          networkCalls += 1;
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    });

    expect(networkCalls).toBe(1);
    expect(attemptNotices).toBe(1);
    expect(timedOut?.prepared.method).toBe("claude-inline");
    expect(timedOut?.prepared.dataBase64).toBeTruthy();
    expect(timedOut?.filesApiFallbackReason).toContain("timeout");

    // 2. Subsequent PDF on the same profile/endpoint skips /v1/files completely (0 network calls)
    const secondPdf = await prepareProviderPdfDocument({
      profile: proxyProfile,
      apiKey: "sk-ant-proxy",
      strategy: "claude-files",
      attachmentKey: "ATT_TIMEOUT_2",
      filename: "paper2.pdf",
      bytes: fakePdfBytes,
      uploadTimeoutMs: 40,
      onFilesApiAttemptStart: () => {
        attemptNotices += 1;
      },
      fetchImpl: async () => {
        networkCalls += 1;
        throw new Error("Should not hit /v1/files while endpoint is negatively cached");
      },
    });

    expect(networkCalls).toBe(1);
    expect(attemptNotices).toBe(1);
    expect(secondPdf?.prepared.method).toBe("claude-inline");
    expect(secondPdf?.filesApiFallbackReason).toContain("cached unavailable");

    // 3. Explicit user cancellation returns null without falling back or polluting negative cache
    clearUploadedFileCache();
    const userCtrl = new AbortController();
    userCtrl.abort();
    const cancelled = await prepareProviderPdfDocument({
      profile: proxyProfile,
      apiKey: "sk-ant-proxy",
      strategy: "claude-files",
      attachmentKey: "ATT_ABORT",
      filename: "paper3.pdf",
      bytes: fakePdfBytes,
      signal: userCtrl.signal,
      fetchImpl: async () => {
        throw new DOMException("User aborted", "AbortError");
      },
    });
    expect(cancelled).toBeNull();
  });

  it("scales Files API upload timeout adaptively and skips huge inline base64 fallback after timeout on PDFs > 1.5 MB", async () => {
    expect(computeAdaptiveFilesApiTimeoutMs(500 * 1024)).toBe(15_000);
    expect(computeAdaptiveFilesApiTimeoutMs(Math.round(2.4 * 1024 * 1024))).toBeGreaterThan(30_000);
    expect(computeAdaptiveFilesApiTimeoutMs(20 * 1024 * 1024)).toBe(45_000);

    const openAiProfile: ProviderProfile = {
      id: "oai-large-timeout",
      name: "OpenAI",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-6.2-sol",
    };
    const largePdfBytes = new Uint8Array(MAX_TIMEOUT_INLINE_FALLBACK_BYTES + 256 * 1024);
    largePdfBytes.set(new TextEncoder().encode("%PDF-1.4 large"));

    // Timeout on a > 1.5 MB PDF returns null (so host uses fast local page-anchored text index)
    // instead of blowing up into a 3+ MB inline base64 JSON payload on every chat step.
    const timedOutLarge = await prepareProviderPdfDocument({
      profile: openAiProfile,
      apiKey: "sk-openai",
      strategy: "openai-files",
      attachmentKey: "ATT_LARGE_TIMEOUT",
      filename: "FedConv.pdf",
      bytes: largePdfBytes,
      uploadTimeoutMs: 25,
      fetchImpl: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    });
    expect(timedOutLarge).toBeNull();

    // By contrast, an explicit HTTP 404 (proxy without /v1/files) still supports inline PDF fallback
    clearUploadedFileCache();
    const proxyNoFiles = await prepareProviderPdfDocument({
      profile: {
        ...openAiProfile,
        id: "oai-proxy-404",
        baseUrl: "https://proxy.example.com/v1",
      },
      apiKey: "sk-proxy",
      strategy: "openai-files",
      attachmentKey: "ATT_LARGE_404",
      filename: "FedConv.pdf",
      bytes: largePdfBytes,
      fetchImpl: async () => new Response("Not Found", { status: 404 }),
    });
    expect(proxyNoFiles?.prepared.method).toBe("openai-inline");
  });

  it("uploads raw PDF to OpenAI Files API (purpose=user_data) and Gemini resumable Files API", async () => {
    const fakePdfBytes = new TextEncoder().encode("%PDF-1.4 payload");

    // OpenAI
    const openAiProfile: ProviderProfile = {
      id: "oai-main",
      name: "OpenAI",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-6.2-sol",
    };
    let openAiBodyText = "";
    const oaiRes = await prepareProviderPdfDocument({
      profile: openAiProfile,
      apiKey: "sk-openai",
      strategy: "openai-files",
      attachmentKey: "ATT_OAI",
      filename: "paper.pdf",
      bytes: fakePdfBytes,
      fetchImpl: async (_url, init) => {
        openAiBodyText = new TextDecoder().decode(init?.body as Uint8Array);
        return new Response(JSON.stringify({ id: "file-oai-99" }), { status: 200 });
      },
    });
    expect(openAiBodyText).toContain('name="purpose"\r\n\r\nuser_data');
    expect(openAiBodyText).toContain("Content-Type: application/pdf");
    expect(oaiRes?.prepared).toMatchObject({ fileId: "file-oai-99", method: "openai-files" });

    // Gemini resumable upload
    const geminiProfile: ProviderProfile = {
      id: "gem-main",
      name: "Google Gemini",
      category: "google",
      apiStyle: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-3.8-flash",
    };
    const seenUrls: string[] = [];
    const gemRes = await prepareProviderPdfDocument({
      profile: geminiProfile,
      apiKey: "AIza-test",
      strategy: "gemini-files",
      attachmentKey: "ATT_GEM",
      filename: "paper.pdf",
      title: "FedConv",
      bytes: fakePdfBytes,
      fetchImpl: async (url) => {
        seenUrls.push(url);
        if (seenUrls.length === 1) {
          return new Response("", {
            status: 200,
            headers: { "x-goog-upload-url": "https://generativelanguage.googleapis.com/upload/session/abc" },
          });
        }
        return new Response(
          JSON.stringify({
            file: {
              name: "files/abc123",
              uri: "https://generativelanguage.googleapis.com/v1beta/files/abc123",
              state: "ACTIVE",
            },
          }),
          { status: 200 },
        );
      },
    });
    expect(seenUrls).toEqual([
      "https://generativelanguage.googleapis.com/upload/v1beta/files",
      "https://generativelanguage.googleapis.com/upload/session/abc",
    ]);
    expect(gemRes?.prepared).toMatchObject({
      fileUri: "https://generativelanguage.googleapis.com/v1beta/files/abc123",
      method: "gemini-files",
    });
  });

  it("serializes pdf_document blocks accurately for Claude, OpenAI Responses, and Gemini", () => {
    // 1. Claude with Files API file_id
    const claudeReq = buildProviderRequest({
      profile: {
        id: "c1",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-5-5",
      },
      apiKey: "sk-ant-1",
      stream: true,
      messages: [
        {
          role: "user",
          parts: [
            {
              type: "pdf_document",
              filename: "FedConv.pdf",
              title: "FedConv",
              fileId: "file_01XYZ",
              cacheControl: true,
            },
            { type: "text", text: "Summarize Section 1." },
          ],
        },
      ],
    });
    expect(claudeReq.headers["anthropic-beta"]).toBe(ANTHROPIC_FILES_BETA);
    const claudeMsgs = claudeReq.body.messages as Array<{ content: Array<Record<string, unknown>> }>;
    expect(claudeMsgs[0]?.content[0]).toEqual({
      type: "document",
      source: { type: "file", file_id: "file_01XYZ" },
      title: "FedConv",
      cache_control: { type: "ephemeral" },
    });

    // 2. OpenAI Responses API with file_id
    const oaiReq = buildProviderRequest({
      profile: {
        id: "o1",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-6.2-sol",
      },
      apiKey: "sk-oai-1",
      stream: true,
      messages: [
        {
          role: "user",
          parts: [
            { type: "pdf_document", filename: "FedConv.pdf", fileId: "file-oai-42" },
            { type: "text", text: "Explain Figure 1." },
          ],
        },
      ],
    });
    const oaiInput = oaiReq.body.input as Array<{ content: Array<Record<string, unknown>> }>;
    expect(oaiInput[0]?.content[0]).toEqual({
      type: "input_file",
      file_id: "file-oai-42",
    });

    // 3. Google Gemini with fileUri
    const gemReq = buildProviderRequest({
      profile: {
        id: "g1",
        name: "Google Gemini",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.8-flash",
      },
      apiKey: "AIza-1",
      stream: true,
      messages: [
        {
          role: "user",
          parts: [
            {
              type: "pdf_document",
              filename: "FedConv.pdf",
              fileUri: "https://generativelanguage.googleapis.com/v1beta/files/xyz",
            },
            { type: "text", text: "Explain Table 2." },
          ],
        },
      ],
    });
    const gemContents = gemReq.body.contents as Array<{ parts: Array<Record<string, unknown>> }>;
    expect(gemContents[0]?.parts[0]).toEqual({
      fileData: {
        mimeType: "application/pdf",
        fileUri: "https://generativelanguage.googleapis.com/v1beta/files/xyz",
      },
    });
  });

  it("grounds citations against defaultActivePaper when raw PDF was attached with zero pre-processed excerpts", () => {
    const prompt = buildNativePdfCitationPrompt({
      itemKey: "FEDCONV01",
      attachmentKey: "ATT_PDF",
      paperTitle: "FedConv",
    });
    expect(prompt).toContain("complete, unprocessed raw PDF");

    const raw =
      'FedConv compresses global weights directly [1] and evaluates on six datasets [p. 8].\n<!--prism-citations\n[{"id":"1","pageNumber":2,"label":"p. 2","quoteSnippet":"FedConv compresses the global model directly on the server"}]\n-->';
    const { cleanMarkdown, citations } = extractStructuredCitations(raw, [], {
      defaultActivePaper: {
        itemKey: "FEDCONV01",
        attachmentKey: "ATT_PDF",
        paperTitle: "FedConv",
      },
    });
    expect(cleanMarkdown).not.toContain("prism-citations");
    expect(citations).toHaveLength(2);
    expect(citations[0]).toMatchObject({
      itemKey: "FEDCONV01",
      attachmentKey: "ATT_PDF",
      pageNumber: 2,
      quoteSnippet: "FedConv compresses the global model directly on the server",
    });
    expect(citations[1]).toMatchObject({
      itemKey: "FEDCONV01",
      attachmentKey: "ATT_PDF",
      pageNumber: 8,
      label: "p. 8",
    });
  });

  it("builds valid binary multipart/form-data bodies without FormData", () => {
    const { body, contentType } = buildMultipartFormData({
      fields: [{ name: "purpose", value: "user_data" }],
      file: {
        fieldName: "file",
        filename: 'my "paper".pdf',
        mimeType: "application/pdf",
        bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      },
      boundary: "TESTBOUNDARY",
    });
    expect(contentType).toBe("multipart/form-data; boundary=TESTBOUNDARY");
    const decoded = new TextDecoder().decode(body);
    expect(decoded).toContain('filename="my _paper_.pdf"');
    expect(decoded).toContain("%PDF");
  });
});

describe("Off-the-shelf @opendocsg/pdf2md processor for non-native-PDF providers", () => {
  it("splits <!-- PAGE_BREAK --> markers into exact 1-based Markdown pages", () => {
    const pages = splitPdf2MdMarkdownIntoPages(
      "# 1 Introduction\n\nParagraph one.\n<!-- PAGE_BREAK -->\n## 2 Motivation\n\nParagraph two.\n",
    );
    expect(pages).toEqual([
      { pageNumber: 1, pageIndex: 0, text: "# 1 Introduction\n\nParagraph one." },
      { pageNumber: 2, pageIndex: 1, text: "## 2 Motivation\n\nParagraph two." },
    ]);
  });

  it("converts a real multi-page PDF binary into page-numbered LLM-ready Markdown via @opendocsg/pdf2md", async () => {
    const pdfBytes = buildMinimalTwoPagePdf(
      "Introduction to Federated Learning on Mobile Devices",
      "Experimental Results Across Six Heterogeneous Benchmarks",
    );
    const result = await convertPdfBytesToMarkdownPages(pdfBytes);
    expect(result.totalPages).toBe(2);
    expect(result.pages).toHaveLength(2);
    expect(result.pages[0]?.pageNumber).toBe(1);
    expect(result.pages[0]?.text).toContain("Introduction to Federated Learning on Mobile Devices");
    expect(result.pages[1]?.pageNumber).toBe(2);
    expect(result.pages[1]?.text).toContain(
      "Experimental Results Across Six Heterogeneous Benchmarks",
    );
  });

  it("serializes multimodal ToolResult.images across Claude, OpenAI Responses, OpenAI Chat, and Gemini", () => {
    const sampleToolMsg = {
      role: "user" as const,
      parts: [
        {
          type: "tool_result" as const,
          toolResult: {
            toolCallId: "call_view_1",
            name: "view_paper_pages",
            content: JSON.stringify({ renderedPages: [2] }),
            images: [{ mimeType: "image/jpeg", dataBase64: "AAAA" }],
          },
        },
      ],
    };

    // 1. Claude tool_result content array with text + base64 image block
    const claudeReq = buildProviderRequest({
      profile: {
        id: "c",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-5-5",
      },
      apiKey: "sk-ant",
      stream: true,
      messages: [sampleToolMsg],
    });
    const claudeContent = (claudeReq.body.messages as Array<{ content: Array<Record<string, unknown>> }>)[0]!
      .content[0]!.content as Array<Record<string, unknown>>;
    expect(claudeContent).toEqual([
      { type: "text", text: '{"renderedPages":[2]}' },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } },
    ]);

    // 2. OpenAI Responses API function_call_output with input_text + input_image
    const oaiReq = buildProviderRequest({
      profile: {
        id: "o",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-6.2-sol",
      },
      apiKey: "sk-oai",
      stream: true,
      messages: [sampleToolMsg],
    });
    const oaiOut = (oaiReq.body.input as Array<Record<string, unknown>>)[0]!;
    expect(oaiOut).toEqual({
      type: "function_call_output",
      call_id: "call_view_1",
      output: [
        { type: "input_text", text: '{"renderedPages":[2]}' },
        { type: "input_image", image_url: "data:image/jpeg;base64,AAAA", detail: "high" },
      ],
    });

    // 3. OpenAI-compatible Chat Completions (Ollama/OpenRouter/LM Studio): tool string + user image_url turn
    const otherReq = buildProviderRequest({
      profile: {
        id: "or",
        name: "OpenRouter",
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://openrouter.ai/api/v1",
        model: "qwen/qwen2.5-vl-72b",
      },
      apiKey: "sk-or",
      stream: true,
      messages: [sampleToolMsg],
    });
    const otherMsgs = otherReq.body.messages as Array<Record<string, unknown>>;
    expect(otherMsgs).toHaveLength(2);
    expect(otherMsgs[0]).toMatchObject({ role: "tool", tool_call_id: "call_view_1" });
    expect(otherMsgs[1]).toMatchObject({
      role: "user",
      content: [
        { type: "text", text: "Rendered PDF page image(s) returned by the tool call above:" },
        { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } },
      ],
    });

    // 4a. Google Gemini 3.x: multimodal inlineData nested inside `functionResponse.parts`
    const gemReq = buildProviderRequest({
      profile: {
        id: "g",
        name: "Google Gemini",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.8-flash",
      },
      apiKey: "AIza-1",
      stream: true,
      messages: [sampleToolMsg],
    });
    const gemParts = (gemReq.body.contents as Array<{ parts: Array<Record<string, unknown>> }>)[0]!.parts;
    expect(gemParts).toHaveLength(1);
    expect(gemParts[0]).toMatchObject({
      functionResponse: {
        name: "view_paper_pages",
        parts: [{ inlineData: { mimeType: "image/jpeg", data: "AAAA" } }],
      },
    });

    // 4b. Legacy Gemini 2.5: functionResponse first followed by trailing inlineData part
    const gem25Req = buildProviderRequest({
      profile: {
        id: "g25",
        name: "Google Gemini 2.5",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-2.5-flash",
      },
      apiKey: "AIza-1",
      stream: true,
      messages: [sampleToolMsg],
    });
    const gem25Parts = (gem25Req.body.contents as Array<{ parts: Array<Record<string, unknown>> }>)[0]!.parts;
    expect(gem25Parts).toHaveLength(2);
    expect(gem25Parts[0]).toHaveProperty("functionResponse");
    expect(gem25Parts[1]).toEqual({ inlineData: { mimeType: "image/jpeg", data: "AAAA" } });
  });
});
