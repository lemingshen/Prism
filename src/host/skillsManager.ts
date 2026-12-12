/**
 * Extensible Custom User Skills Manager (FR-8.5 & `/` Slash Command Builder):
 * - Persists user skills cleanly in `<Zotero.Profile.dir>/prism-cache/skills/` (device-local
 *   JSON + individual `SKILL.md` files)
 * - Supports creating, editing, importing `SKILL.md`, toggling, deleting, and optional
 *   one-click backup to a synced Zotero Note
 * - Builds `/` SlashCommandCandidate list from enabled Skills (tool selection is determined autonomously by the agent)
 */

import {
  buildMcpSlashCommandCandidates,
  BUILTIN_RESEARCH_SKILLS,
  formatSkillCategoryBadge,
  normalizeSkillCategory,
  normalizeSkillColor,
  normalizeSkillOutputMode,
  normalizeSkillPosition,
  parseSkillMarkdown,
  serializeSkillToMarkdown,
  slugifySkillTrigger,
  sortSkillsByPosition,
  validateAutoTriggerRule,
} from "../core/skills";
import type {
  ExternalMcpServerSummary,
  PrismSkill,
  SlashCommandCandidate,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { logger } from "./logger";
import {
  formatZoteroError,
  getLocalProfileDir,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

const SKILLS_BACKUP_TAG = "_ai_prism_skills_backup";

interface GlobalIoUtils {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  exists: (path: string) => Promise<boolean>;
  makeDirectory: (
    path: string,
    options?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
  remove: (path: string, options?: { ignoreAbsent?: boolean }) => Promise<void>;
}

interface GlobalPathUtils {
  join: (...parts: string[]) => string;
}

function getIoUtils(): GlobalIoUtils | null {
  return (globalThis as unknown as { IOUtils?: GlobalIoUtils }).IOUtils ?? null;
}

function getPathUtils(): GlobalPathUtils | null {
  return (globalThis as unknown as { PathUtils?: GlobalPathUtils }).PathUtils ?? null;
}

class SkillsManager {
  private skills: PrismSkill[] | null = null;
  private loadPromise: Promise<PrismSkill[]> | null = null;

  private getSkillsDirPath(): string | null {
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!pathUtils || !profileDir) return null;
    return pathUtils.join(profileDir, "prism-cache", "skills");
  }

  public async ensureLoaded(): Promise<PrismSkill[]> {
    if (this.skills) return this.skills;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = (async () => {
      const io = getIoUtils();
      const pathUtils = getPathUtils();
      const dir = this.getSkillsDirPath();
      const defaults = BUILTIN_RESEARCH_SKILLS.map((s) => ({ ...s }));

      if (!io || !pathUtils || !dir) {
        this.skills = defaults;
        return this.skills;
      }

      const indexFile = pathUtils.join(dir, "skills.json");
      try {
        if (await io.exists(indexFile)) {
          const raw = await io.readUTF8(indexFile);
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            const loaded = parsed.filter(
              (s): s is PrismSkill =>
                Boolean(s && typeof s === "object" && typeof (s as PrismSkill).id === "string"),
            );
            // Merge any newly added built-in skills and refresh unedited built-in starters cleanly
            const byId = new Map(loaded.map((s) => [s.id, s]));
            for (const b of defaults) {
              const existing = byId.get(b.id);
              if (!existing) {
                byId.set(b.id, b);
              } else if (existing.source === "builtin") {
                if (existing.updatedAt === 1) {
                  // Unmodified built-in skill: refresh definition while preserving user's enabled/pin/position overrides
                  byId.set(b.id, {
                    ...b,
                    enabled: existing.enabled,
                    ...(typeof existing.pinnedToRibbon === "boolean"
                      ? { pinnedToRibbon: existing.pinnedToRibbon }
                      : {}),
                    ...(typeof existing.position === "number"
                      ? { position: existing.position }
                      : {}),
                    ...(existing.color ? { color: existing.color } : {}),
                  });
                } else {
                  // User-edited built-in skill: keep custom edits and backfill missing category/color
                  byId.set(b.id, {
                    ...existing,
                    ...(!existing.category && b.category ? { category: b.category } : {}),
                    ...(!existing.color && b.color ? { color: b.color } : {}),
                  });
                }
              }
            }
            this.skills = Array.from(byId.values());
            return this.skills;
          }
        }
      } catch (err) {
        logger.debug(`Failed loading Prism skills.json; using defaults: ${String(err)}`);
      }

      this.skills = defaults;
      return this.skills;
    })();

    try {
      return await this.loadPromise;
    } finally {
      this.loadPromise = null;
    }
  }

  private async persistToDisk(): Promise<void> {
    if (!this.skills) return;
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const dir = this.getSkillsDirPath();
    if (!io || !pathUtils || !dir) return;
    try {
      await io.makeDirectory(dir, { ignoreExisting: true, createAncestors: true });
      await io.writeUTF8(pathUtils.join(dir, "skills.json"), JSON.stringify(this.skills, null, 2));
      // Also mirror each user skill as a readable `<slug>.SKILL.md` file in profile/prism-cache/skills/
      for (const skill of this.skills) {
        if (skill.source === "user") {
          await io.writeUTF8(
            pathUtils.join(dir, `${skill.slug}.SKILL.md`),
            serializeSkillToMarkdown(skill),
          );
        }
      }
    } catch (err) {
      logger.error(err, "Failed persisting Prism skills to local profile directory");
    }
  }

  public async listSkills(): Promise<PrismSkill[]> {
    const list = await this.ensureLoaded();
    return sortSkillsByPosition(list);
  }

  public async saveSkill(rawSkill: PrismSkill): Promise<PrismSkill[]> {
    const list = await this.ensureLoaded();
    const slug = slugifySkillTrigger(rawSkill.trigger || rawSkill.slug || rawSkill.name);
    const source = rawSkill.source === "builtin" ? "builtin" : "user";
    const color = normalizeSkillColor(rawSkill.color);
    const position = normalizeSkillPosition(rawSkill.position);
    const outputMode = normalizeSkillOutputMode(rawSkill.outputMode);
    const validatedTrigger = validateAutoTriggerRule(rawSkill.autoTrigger);
    const autoTrigger =
      validatedTrigger.valid && validatedTrigger.kind !== "none"
        ? validatedTrigger.normalized
        : undefined;

    const clean: PrismSkill = {
      id: rawSkill.id?.trim() || `skill-${slug}-${createUuid().slice(0, 6)}`,
      name: rawSkill.name.trim() || "Custom Skill",
      slug,
      trigger: `/${slug}`,
      description: rawSkill.description.trim() || "Custom research skill",
      category: normalizeSkillCategory(rawSkill.category, source),
      instructions: rawSkill.instructions.trim() || "Follow user instructions carefully.",
      allowedTools:
        !rawSkill.disableTools && rawSkill.allowedTools && rawSkill.allowedTools.length > 0
          ? rawSkill.allowedTools.map((t) => t.trim()).filter(Boolean)
          : undefined,
      ...(rawSkill.disableTools ? { disableTools: true } : {}),
      ...(color ? { color } : {}),
      ...(typeof position === "number" ? { position } : {}),
      ...(typeof rawSkill.pinnedToRibbon === "boolean"
        ? { pinnedToRibbon: rawSkill.pinnedToRibbon }
        : {}),
      ...(rawSkill.isolated === true ? { isolated: true } : {}),
      ...(autoTrigger ? { autoTrigger } : {}),
      ...(outputMode && outputMode !== "chat" ? { outputMode } : {}),
      ...(rawSkill.fallbackContext === true || rawSkill.fallbackAllowClipboard === true
        ? { fallbackContext: true }
        : {}),
      ...(rawSkill.fallbackAllowClipboard === true ? { fallbackAllowClipboard: true } : {}),
      enabled: rawSkill.enabled !== false,
      source,
      updatedAt: Date.now(),
    };

    const idx = list.findIndex((s) => s.id === clean.id);
    const oldSlug = idx >= 0 ? list[idx]?.slug : undefined;
    if (idx >= 0) list[idx] = clean;
    else list.push(clean);
    this.skills = [...list];
    await this.persistToDisk();

    // Remove stale `<oldSlug>.SKILL.md` file when a user skill's trigger/slug was renamed
    if (oldSlug && oldSlug !== clean.slug && clean.source === "user") {
      const io = getIoUtils();
      const pathUtils = getPathUtils();
      const dir = this.getSkillsDirPath();
      if (io && pathUtils && dir) {
        await io
          .remove(pathUtils.join(dir, `${oldSlug}.SKILL.md`), { ignoreAbsent: true })
          .catch(() => {});
      }
    }
    return this.listSkills();
  }

  public async importSkillMarkdown(markdown: string): Promise<PrismSkill[]> {
    const parsed = parseSkillMarkdown(markdown, { source: "user" });
    return this.saveSkill(parsed);
  }

  public async toggleSkill(skillId: string, enabled: boolean): Promise<PrismSkill[]> {
    const list = await this.ensureLoaded();
    this.skills = list.map((s) =>
      s.id === skillId ? { ...s, enabled, updatedAt: s.updatedAt === 1 ? 1 : Date.now() } : s,
    );
    await this.persistToDisk();
    return this.listSkills();
  }

  public async toggleSkillPin(skillId: string, pinned: boolean): Promise<PrismSkill[]> {
    const list = await this.ensureLoaded();
    const maxPinnedPos = list.reduce(
      (max, s) =>
        s.pinnedToRibbon && typeof s.position === "number" ? Math.max(max, s.position) : max,
      0,
    );
    this.skills = list.map((s) => {
      if (s.id !== skillId) return s;
      const nextPos = pinned ? (s.position ?? maxPinnedPos + 1) : s.position;
      return {
        ...s,
        pinnedToRibbon: pinned,
        ...(typeof nextPos === "number" ? { position: nextPos } : {}),
        updatedAt: s.updatedAt === 1 ? 1 : Date.now(),
      };
    });
    await this.persistToDisk();
    return this.listSkills();
  }

  public async reorderSkills(orderedSkillIds: string[]): Promise<PrismSkill[]> {
    const list = await this.ensureLoaded();
    const posMap = new Map<string, number>();
    let rank = 1;
    for (const id of orderedSkillIds) {
      if (id && !posMap.has(id)) {
        posMap.set(id, rank);
        rank += 1;
      }
    }
    this.skills = list.map((s) => {
      const nextPos = posMap.get(s.id);
      if (typeof nextPos !== "number") return s;
      return {
        ...s,
        position: nextPos,
        updatedAt: s.updatedAt === 1 ? 1 : Date.now(),
      };
    });
    await this.persistToDisk();
    return this.listSkills();
  }

  public async deleteSkill(skillId: string): Promise<PrismSkill[]> {
    const list = await this.ensureLoaded();
    const target = list.find((s) => s.id === skillId);
    this.skills = list.filter((s) => s.id !== skillId);
    await this.persistToDisk();

    if (target && target.source === "user") {
      const io = getIoUtils();
      const pathUtils = getPathUtils();
      const dir = this.getSkillsDirPath();
      if (io && pathUtils && dir) {
        await io
          .remove(pathUtils.join(dir, `${target.slug}.SKILL.md`), { ignoreAbsent: true })
          .catch(() => {});
      }
    }
    return this.listSkills();
  }

  /**
   * Optional Zotero-note sync backup for user skills so power users can back up / share across devices (`FR-8.5`).
   */
  public async backupSkillsToZoteroNote(): Promise<{ ok: boolean; message: string }> {
    if (typeof Zotero === "undefined") {
      return { ok: false, message: "Zotero host unavailable." };
    }
    const list = await this.listSkills();
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const blocks = list.map(
      (s) =>
        `<h3>${esc(s.name)} (<code>${esc(s.trigger)}</code>)</h3><pre>${esc(
          serializeSkillToMarkdown(s),
        )}</pre>`,
    );
    const html = `<div data-prism-skills-backup="1"><h2>Prism Skills Library Backup (${list.length} skills)</h2><p>Updated ${new Date().toISOString()}</p>${blocks.join("\n")}</div>`;

    try {
      const libraryID = Zotero.Libraries.userLibraryID;
      const search = new Zotero.Search({ libraryID });
      search.addCondition("tag", "is", SKILLS_BACKUP_TAG);
      search.addCondition("deleted", "false");
      const ids = await search.search();
      let note: Zotero.Item | null = null;
      for (const id of ids) {
        const it = Zotero.Items.get(id);
        if (it && !it.deleted && it.isNote?.()) {
          note = it;
          break;
        }
      }
      if (!note) {
        note = new Zotero.Item("note");
        note.libraryID = libraryID;
        note.addTag(SKILLS_BACKUP_TAG);
        note.addTag("Prism Skills Backup");
      }
      note.setNote(html);
      await note.saveTx();
      return {
        ok: true,
        message: `Backed up ${list.length} skills to Zotero standalone note ("Prism Skills Backup").`,
      };
    } catch (err) {
      return {
        ok: false,
        message: formatZoteroError(err),
      };
    }
  }

  /**
   * Restores user skills from a previously synced "Prism Skills Backup" Zotero Note (`FR-8.5`).
   */
  public async restoreSkillsFromZoteroNote(): Promise<{
    ok: boolean;
    message: string;
    restoredCount?: number;
  }> {
    if (typeof Zotero === "undefined") {
      return { ok: false, message: "Zotero host unavailable." };
    }
    try {
      const libraryID = Zotero.Libraries.userLibraryID;
      const search = new Zotero.Search({ libraryID });
      search.addCondition("tag", "is", SKILLS_BACKUP_TAG);
      search.addCondition("deleted", "false");
      const ids = await search.search();
      let note: Zotero.Item | null = null;
      for (const id of ids) {
        const it = Zotero.Items.get(id);
        if (it && !it.deleted && it.isNote?.()) {
          note = it;
          break;
        }
      }
      if (!note) {
        return {
          ok: false,
          message: 'No "Prism Skills Backup" Zotero note was found in this library.',
        };
      }
      const html = String(note.getNote?.() ?? "");
      const unescape = (s: string) =>
        s
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, "&");
      const matches = Array.from(html.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/gi));
      if (matches.length === 0) {
        return { ok: false, message: "Backup note does not contain any SKILL.md blocks." };
      }

      const list = await this.ensureLoaded();
      const bySlug = new Map(list.map((s) => [s.slug, s]));
      let restoredCount = 0;

      for (const m of matches) {
        const md = unescape(m[1] ?? "").trim();
        if (!md) continue;
        const parsed = parseSkillMarkdown(md, { source: "user" });
        const existing = bySlug.get(parsed.slug);
        if (existing) {
          // Preserve builtin id/source if restoring edits onto a built-in skill; otherwise update in place
          await this.saveSkill({
            ...parsed,
            id: existing.id,
            source: existing.source,
          });
        } else {
          await this.saveSkill(parsed);
        }
        restoredCount += 1;
      }

      return {
        ok: true,
        restoredCount,
        message: `Restored ${restoredCount} skill${restoredCount === 1 ? "" : "s"} from Zotero Note backup.`,
      };
    } catch (err) {
      return { ok: false, message: formatZoteroError(err) };
    }
  }

  /**
   * Exports a single skill as a portable `<slug>.SKILL.md` file via cross-version FilePicker (`FR-8.5`).
   */
  public async exportSkillToFile(
    win: Window,
    skillId: string,
  ): Promise<{ ok: boolean; message: string }> {
    const list = await this.listSkills();
    const skill = list.find((s) => s.id === skillId);
    if (!skill) {
      return { ok: false, message: "Skill not found." };
    }
    const res = await promptSaveFileCrossVersion(win, {
      title: `Export Skill — ${skill.name}`,
      defaultFileName: `${skill.slug}.SKILL.md`,
      defaultExtension: "md",
      filterLabel: "Markdown Skill (*.md)",
      filterPattern: "*.md",
      data: serializeSkillToMarkdown(skill),
    });
    return { ok: res.ok, message: res.message };
  }

  public destroy(): void {
    this.skills = null;
    this.loadPromise = null;
  }

  /**
   * Builds the `/` slash command list from enabled Skills and enabled External MCP servers & tools (`FR-8.4`, `FR-8.5`).
   */
  public async buildSlashCommands(
    externalMcpServers: ExternalMcpServerSummary[] = [],
  ): Promise<SlashCommandCandidate[]> {
    const skills = await this.listSkills();
    const out: SlashCommandCandidate[] = [];
    const usedTriggers = new Set<string>();

    for (const s of skills) {
      if (!s.enabled) continue;
      usedTriggers.add(s.trigger.toLowerCase());
      out.push({
        id: `skill:${s.id}`,
        kind: "skill",
        trigger: s.trigger,
        label: s.name,
        description: s.description,
        badge: formatSkillCategoryBadge(s),
        skillId: s.id,
        ...(s.color ? { color: s.color } : {}),
        ...(s.isolated ? { isolated: true } : {}),
      });
    }

    if (!usedTriggers.has("/ocr")) {
      usedTriggers.add("/ocr");
      out.push({
        id: "tool:vision_ocr",
        kind: "tool",
        trigger: "/ocr",
        label: "Vision OCR",
        description:
          "Run Vision OCR on scanned or formula-heavy PDF pages into local Markdown + LaTeX cache",
        badge: "OCR",
        toolName: "vision_ocr",
      });
    }

    if (!usedTriggers.has("/citation-graph")) {
      usedTriggers.add("/citation-graph");
      out.push({
        id: "tool:citation_graph",
        kind: "tool",
        trigger: "/citation-graph",
        label: "Citation Graph",
        description:
          "Open the interactive Citation & Related-Work Graph window for the active paper or selected collection",
        badge: "Graph",
        toolName: "citation_graph",
      });
    }

    if (!usedTriggers.has("/contradictions")) {
      usedTriggers.add("/contradictions");
      out.push({
        id: "tool:contradiction_radar",
        kind: "tool",
        trigger: "/contradictions",
        label: "Contradiction & Consensus Radar",
        description:
          "Detect consensus, conditional divergences, and direct contradictions across 2–30 papers or a collection with verbatim page citations",
        badge: "Radar",
        toolName: "contradiction_radar",
      });
    }

    if (!usedTriggers.has("/benchmark")) {
      usedTriggers.add("/benchmark");
      out.push({
        id: "tool:benchmark_explorer",
        kind: "tool",
        trigger: "/benchmark",
        label: "SOTA & Pareto Benchmark Explorer",
        description:
          "Extract quantitative benchmark metrics across 1–40 papers or a Research Extraction Matrix and plot interactive SOTA timelines, 2D Pareto frontiers, and grouped box/bar comparisons",
        badge: "SOTA",
        toolName: "benchmark_explorer",
      });
    }

    if (!usedTriggers.has("/audit-numbers")) {
      usedTriggers.add("/audit-numbers");
      out.push({
        id: "tool:math_audit",
        kind: "tool",
        trigger: "/audit-numbers",
        label: "Math & Table Audit",
        description:
          "Extract tables, sample splits, and percentage gain claims from the active paper and verify arithmetic in Code Execution or Prism's local deterministic verifier",
        badge: "Audit",
        toolName: "math_audit",
      });
    }

    if (!usedTriggers.has("/toy-repro")) {
      usedTriggers.add("/toy-repro");
      out.push({
        id: "tool:toy_repro",
        kind: "tool",
        trigger: "/toy-repro",
        label: "Toy Reproduction Lab (.ipynb)",
        description:
          "Synthesize and sandbox-validate a self-contained Jupyter Notebook (.ipynb) implementing the paper's core equation or algorithm on synthetic toy data",
        badge: ".ipynb",
        toolName: "toy_repro",
      });
    }

    if (!usedTriggers.has("/code-bridge")) {
      usedTriggers.add("/code-bridge");
      out.push({
        id: "tool:code_bridge",
        kind: "tool",
        trigger: "/code-bridge",
        label: "Paper ↔ Code Repository Companion",
        description:
          "Discover the paper's official GitHub or Hugging Face repository, map equations and algorithms to exact source lines, and audit Paper vs. Code hyperparameter discrepancies",
        badge: "Code",
        toolName: "code_bridge",
      });
    }

    if (!usedTriggers.has("/diff")) {
      usedTriggers.add("/diff");
      out.push({
        id: "tool:paper_diff",
        kind: "tool",
        trigger: "/diff",
        label: "Paper-to-Paper Diff & Delta Reader",
        description:
          "Isolate the exact technical delta (method, KaTeX equations, dataset overlap, quantitative gains & caveats) between two papers with dual [A · p. N] / [B · p. M] PDF jumps",
        badge: "Diff",
        toolName: "paper_diff",
      });
    }

    if (!usedTriggers.has("/research-gaps")) {
      usedTriggers.add("/research-gaps");
      out.push({
        id: "tool:research_gaps",
        kind: "tool",
        trigger: "/research-gaps",
        label: "Verified Research Gap & Novelty Finder",
        description:
          "Mine verbatim limitations across 2–30 papers, cross-check against newer papers & local library neighbors, and surface verified open gaps with candidate hypotheses and validation checklists",
        badge: "Gaps",
        toolName: "research_gaps",
      });
    }

    if (!usedTriggers.has("/upgrade-preprints")) {
      usedTriggers.add("/upgrade-preprints");
      out.push({
        id: "tool:upgrade_preprints",
        kind: "tool",
        trigger: "/upgrade-preprints",
        label: "Preprint → Published Venue Upgrade Detector",
        description:
          "Zero-LLM check across 1–50 arXiv/bioRxiv/medRxiv/SSRN preprints via Crossref, OpenAlex & Semantic Scholar with atomic Preview → Approve → Commit + Undo upgrades and duplicate detection",
        badge: "Hygiene",
        toolName: "upgrade_preprints",
      });
    }

    if (!usedTriggers.has("/reading-queue")) {
      usedTriggers.add("/reading-queue");
      out.push({
        id: "tool:reading_queue",
        kind: "tool",
        trigger: "/reading-queue",
        label: "Smart Reading Queue",
        description:
          "Zero-LLM multi-signal ranker prioritizing unread papers by Tier 1 Semantic Centroid fit, citation velocity, recency, and local PDF reading-time estimates",
        badge: "Queue",
        toolName: "reading_queue",
      });
    }

    if (!usedTriggers.has("/guide-read")) {
      usedTriggers.add("/guide-read");
      out.push({
        id: "tool:guided_read",
        kind: "tool",
        trigger: "/guide-read",
        label: "Guided Paper Skim & Auto-Highlight",
        description:
          "Persona-tailored Must-Read vs. Skim section roadmap with [p. N] jumps and 5 color-coded PDF-verified key highlights via Approval Card + Undo",
        badge: "Skim",
        toolName: "guided_read",
      });
    }

    if (!usedTriggers.has("/reading-path")) {
      usedTriggers.add("/reading-path");
      out.push({
        id: "tool:reading_path",
        kind: "tool",
        trigger: "/reading-path",
        label: "Prerequisite Reading Path Builder",
        description:
          "Build an ordered Level 1 → Level 2 → Level 3 foundational learning ladder, matching owned Zotero papers, 1-click OA PDF imports, and Research Canvas timeline export",
        badge: "Path",
        toolName: "reading_path",
      });
    }

    if (!usedTriggers.has("/pulse")) {
      usedTriggers.add("/pulse");
      out.push({
        id: "tool:field_pulse",
        kind: "tool",
        trigger: "/pulse",
        label: "Weekly Field Pulse",
        description:
          "Open your personalized zero-key new-paper radar tailored to watched Zotero collections, citation links, and local semantic centroids",
        badge: "Pulse",
        toolName: "field_pulse",
      });
    }

    if (!usedTriggers.has("/canvas")) {
      usedTriggers.add("/canvas");
      out.push({
        id: "tool:research_canvas",
        kind: "tool",
        trigger: "/canvas",
        label: "Research Canvas",
        description:
          "Open the infinite spatial whiteboard to map papers, PDF quotes, figure crops, semantic edges, AI clusters, and Obsidian .canvas exports",
        badge: "Canvas",
        toolName: "research_canvas",
      });
    }

    out.push(...buildMcpSlashCommandCandidates(externalMcpServers, usedTriggers));

    return out;
  }
}

export const skillsManager = new SkillsManager();
