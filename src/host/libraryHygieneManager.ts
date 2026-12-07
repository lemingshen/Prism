/**
 * Host Orchestrator for Epic 40 — Preprint -> Published Venue Upgrade Detector (`/upgrade-preprints`)
 * & Smart Reading Queue (`/reading-queue`) (`FR-40.1`, `FR-40.2`, `FR-40.3`).
 *
 * - Zero LLM required for both workflows!
 * - Strictly enforces Fail-Closed Local-Only Privacy Guardrail (`FR-40.3`) and excludes
 *   unpublished drafts without public identifiers BEFORE any external Crossref / OpenAlex /
 *   Semantic Scholar HTTP call.
 * - Routes all Zotero metadata upgrades through `libraryMutationManager.proposeUpdateMetadata`
 *   (`Zotero.DB.executeTransaction` + atomic 1-click Undo) preserving every PDF attachment,
 *   highlight, note, tag, and Better BibTeX history.
 */

import {
  buildPreprintUpgradeDiff,
  classifyPreprintLookupEligibility,
  detectPreprintInfo,
  extractArxivId,
  findDuplicatePublishedLibraryItem,
  isPreprintArchiveUrl,
  isPreprintDoi,
  isPreprintVenueName,
  MAX_PREPRINT_UPGRADE_ITEMS,
  MAX_READING_QUEUE_ITEMS,
  normalizeDoi,
  normalizePublishedVenueName,
  pickBestPublishedCandidate,
  rankSmartReadingQueue,
  type HygieneItemSnapshot,
  type PublishedVenueCandidate,
  type ReadingQueueCandidateInput,
} from "../core/libraryHygiene";
import type { ProviderRuntime } from "../core/providers/client";
import type {
  ApprovalProposal,
  PreprintUpgradeItemResult,
  PreprintUpgradePayload,
  PreprintUpgradeProgressPhase,
  ProviderProfile,
  ReadingQueuePayload,
  ReadingQueueProgressPhase,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import {
  PRISM_BRIEF_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { detectReadingContext } from "./contextDetector";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import { paperBriefManager } from "./paperBriefManager";
import { formatAuthorYear } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { semanticIndexManager } from "./semanticIndexManager";
import { formatZoteroError } from "./zoteroDbHelpers";

const MAX_CONCURRENT_LOOKUPS = 3;
const HTTP_TIMEOUT_MS = 10_000;
const POLITE_MAILTO = "prism-zotero@users.noreply.github.com";

const SYNTHETIC_CLOUD_PROFILE: ProviderProfile = {
  id: "__hygiene_privacy_probe__",
  name: "External Registry Probe",
  category: "openai",
  apiStyle: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
};

function isInternalPrismItem(item: Zotero.Item | null | undefined): boolean {
  if (!item) return true;
  try {
    return Boolean(
      item.hasTag?.(PRISM_CHAT_STORE_TAG) ||
        item.hasTag?.(PRISM_CHAT_MEDIA_TAG) ||
        item.hasTag?.(PRISM_WORKSPACE_TAG) ||
        item.hasTag?.(PRISM_BRIEF_TAG),
    );
  } catch {
    return false;
  }
}

function getSafeField(item: Zotero.Item, field: string): string {
  try {
    return String(item.getField?.(field) ?? "").trim();
  } catch {
    return "";
  }
}

function extractYearString(item: Zotero.Item): string | undefined {
  const raw = getSafeField(item, "year") || getSafeField(item, "date");
  const m = raw.match(/\b(19\d{2}|20\d{2})\b/);
  return m?.[1];
}

function extractVenueString(item: Zotero.Item): string | undefined {
  for (const f of ["proceedingsTitle", "conferenceName", "publicationTitle", "bookTitle", "repository"]) {
    const val = getSafeField(item, f);
    if (val) return val.slice(0, 160);
  }
  return undefined;
}

function getCreatorNames(item: Zotero.Item): string[] {
  try {
    const creators = (item.getCreators?.() ?? []) as Array<{
      firstName?: string;
      lastName?: string;
      name?: string;
    }>;
    return creators
      .map((c) => {
        if (c.lastName && c.firstName) return `${c.firstName} ${c.lastName}`.trim();
        return (c.lastName || c.name || c.firstName || "").trim();
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function getItemTags(item: Zotero.Item): string[] {
  try {
    const raw = (item.getTags?.() ?? []) as Array<{ tag?: string } | string>;
    return raw
      .map((t) => (typeof t === "string" ? t : String(t?.tag ?? "")).trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function inspectItemAttachments(item: Zotero.Item): {
  pdfAttachment?: Zotero.Item;
  attachmentCount: number;
  annotationCount: number;
} {
  let pdfAttachment: Zotero.Item | undefined;
  let attachmentCount = 0;
  let annotationCount = 0;
  try {
    const attIds = item.getAttachments?.() ?? [];
    for (const id of attIds) {
      const att = Zotero.Items.get(id);
      if (!att || att.deleted || isInternalPrismItem(att)) continue;
      attachmentCount += 1;
      const isPdf = Boolean(
        att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf",
      );
      if (isPdf && !pdfAttachment) pdfAttachment = att;
      try {
        const anns = (att as Zotero.Item & { getAnnotations?: () => Zotero.Item[] }).getAnnotations?.();
        if (Array.isArray(anns)) {
          annotationCount += anns.filter((a) => a && !a.deleted).length;
        }
      } catch {
        // Non-fatal on older Zotero builds
      }
    }
  } catch {
    // Non-fatal
  }
  return { pdfAttachment, attachmentCount, annotationCount };
}

function buildItemSnapshot(
  item: Zotero.Item,
  isPrivacyProtected: boolean,
): { snapshot: HygieneItemSnapshot; pdfAttachment?: Zotero.Item } {
  const { pdfAttachment, attachmentCount, annotationCount } = inspectItemAttachments(item);
  const title = getSafeField(item, "title") || "Untitled";
  const authors = getCreatorNames(item);
  const authorsYear = formatAuthorYear(item) ?? "";
  const snapshot: HygieneItemSnapshot = {
    itemKey: item.key,
    attachmentKey: pdfAttachment?.key,
    libraryID: item.libraryID,
    itemType: String(item.itemType ?? "journalArticle"),
    title,
    authors,
    authorsYear,
    year: extractYearString(item),
    doi: getSafeField(item, "DOI") || undefined,
    url: getSafeField(item, "url") || undefined,
    venue: extractVenueString(item),
    archive: getSafeField(item, "archive") || getSafeField(item, "repository") || undefined,
    archiveLocation: getSafeField(item, "archiveLocation") || undefined,
    extra: getSafeField(item, "extra") || undefined,
    pages: getSafeField(item, "pages") || undefined,
    volume: getSafeField(item, "volume") || undefined,
    issue: getSafeField(item, "issue") || undefined,
    publisher: getSafeField(item, "publisher") || undefined,
    abstractNote: getSafeField(item, "abstractNote") || undefined,
    tags: getItemTags(item),
    isPrivacyProtected,
    attachmentCount,
    annotationCount,
  };
  return { snapshot, pdfAttachment };
}

function collectCollectionRegularItems(
  libraryID: number,
  collectionKey: string,
  maxItems: number,
): { items: Zotero.Item[]; collectionName: string; resolvedLibraryID: number } {
  if (typeof Zotero === "undefined") {
    return { items: [], collectionName: collectionKey, resolvedLibraryID: libraryID };
  }
  let resolvedLibraryID = libraryID;
  let rootCol = Zotero.Collections.getByLibraryAndKey(libraryID, collectionKey);
  if (!rootCol || typeof rootCol !== "object") {
    const fallbackLibs: number[] = [];
    const userLib = Zotero.Libraries.userLibraryID;
    if (userLib !== libraryID) fallbackLibs.push(userLib);
    try {
      for (const g of Zotero.Groups?.getAll?.() ?? []) {
        if (g.libraryID !== libraryID && !fallbackLibs.includes(g.libraryID)) {
          fallbackLibs.push(g.libraryID);
        }
      }
    } catch {
      // Ignore group lookup errors
    }
    for (const lid of fallbackLibs) {
      try {
        const cand = Zotero.Collections.getByLibraryAndKey(lid, collectionKey);
        if (cand && typeof cand === "object") {
          rootCol = cand;
          resolvedLibraryID = lid;
          break;
        }
      } catch {
        // Continue
      }
    }
  }
  if (!rootCol || typeof rootCol !== "object") {
    return { items: [], collectionName: collectionKey, resolvedLibraryID };
  }

  const visited = new Set<string>();
  const seenKeys = new Set<string>();
  const items: Zotero.Item[] = [];
  const queue: Zotero.Collection[] = [rootCol];

  while (queue.length > 0 && items.length < maxItems) {
    const col = queue.shift()!;
    if (!col?.key || visited.has(col.key)) continue;
    visited.add(col.key);

    try {
      for (const it of col.getChildItems?.(false) ?? []) {
        if (items.length >= maxItems) break;
        if (!it || it.deleted || !it.isRegularItem?.() || isInternalPrismItem(it)) continue;
        if (seenKeys.has(it.key)) continue;
        seenKeys.add(it.key);
        items.push(it);
      }
    } catch {
      // Non-fatal
    }

    try {
      for (const sub of col.getChildCollections?.(false) ?? []) {
        if (sub?.key && !visited.has(sub.key)) queue.push(sub);
      }
    } catch {
      // Non-fatal
    }
  }

  return {
    items,
    collectionName: rootCol.name || collectionKey,
    resolvedLibraryID,
  };
}

async function fetchJsonWithTimeout(
  url: string,
  signal: AbortSignal,
  timeoutMs = HTTP_TIMEOUT_MS,
): Promise<unknown | null> {
  const localCtrl = new AbortController();
  const onParentAbort = () => localCtrl.abort();
  if (signal.aborted) return null;
  signal.addEventListener("abort", onParentAbort, { once: true });
  const timer = setTimeout(() => localCtrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": `Zotero-Prism/2.1 (mailto:${POLITE_MAILTO})`,
      },
      signal: localCtrl.signal,
    });
    if (!resp.ok) return null;
    return (await resp.json()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onParentAbort);
  }
}

async function fetchTextWithTimeout(
  url: string,
  signal: AbortSignal,
  timeoutMs = HTTP_TIMEOUT_MS,
): Promise<string | null> {
  const localCtrl = new AbortController();
  const onParentAbort = () => localCtrl.abort();
  if (signal.aborted) return null;
  signal.addEventListener("abort", onParentAbort, { once: true });
  const timer = setTimeout(() => localCtrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5",
        "User-Agent": `Zotero-Prism/2.1 (mailto:${POLITE_MAILTO})`,
      },
      signal: localCtrl.signal,
    });
    if (!resp.ok) return null;
    return await resp.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onParentAbort);
  }
}

function decodeBasicXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function parseArxivAtomMetadata(xml: string): {
  title?: string;
  authors: string[];
  doi?: string;
  journalRef?: string;
} | null {
  const entryMatch = xml.match(/<entry\b[^>]*>([\s\S]*?)<\/entry>/i);
  if (!entryMatch?.[1]) return null;
  const entry = entryMatch[1];

  const titleMatch = entry.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1] ? decodeBasicXmlEntities(titleMatch[1]) : undefined;

  const authors: string[] = [];
  const authorRe = /<author\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi;
  let m: RegExpExecArray | null;
  while ((m = authorRe.exec(entry)) !== null) {
    const name = decodeBasicXmlEntities(m[1] ?? "");
    if (name) authors.push(name);
  }

  const doiMatch = entry.match(/<arxiv:doi\b[^>]*>([\s\S]*?)<\/arxiv:doi>/i);
  const doi = doiMatch?.[1] ? normalizeDoi(decodeBasicXmlEntities(doiMatch[1])) : undefined;

  const jrefMatch = entry.match(/<arxiv:journal_ref\b[^>]*>([\s\S]*?)<\/arxiv:journal_ref>/i);
  const journalRef = jrefMatch?.[1] ? decodeBasicXmlEntities(jrefMatch[1]) : undefined;

  return { title, authors, doi, journalRef };
}

// ── External Zero-Key Registry Parsers (Crossref / OpenAlex / Semantic Scholar / arXiv) ──

function parseCrossrefWork(work: Record<string, unknown>, explicitPreprintLink = false): PublishedVenueCandidate | null {
  const typeStr = String(work.type ?? "").toLowerCase();
  if (typeStr === "posted-content" || typeStr === "preprint") return null;
  const titleArr = Array.isArray(work.title) ? work.title : [];
  const title = typeof titleArr[0] === "string" ? titleArr[0].trim() : "";
  if (!title) return null;

  const containerArr = Array.isArray(work["container-title"]) ? work["container-title"] : [];
  const venue = typeof containerArr[0] === "string" ? containerArr[0].trim() : "";
  if (!venue) return null;

  const authorArr = Array.isArray(work.author) ? (work.author as Array<Record<string, unknown>>) : [];
  const authors = authorArr
    .map((a) => {
      const fam = typeof a.family === "string" ? a.family.trim() : "";
      const giv = typeof a.given === "string" ? a.given.trim() : "";
      const name = typeof a.name === "string" ? a.name.trim() : "";
      return giv && fam ? `${giv} ${fam}` : fam || name;
    })
    .filter(Boolean);

  const dateObj = (work.published ?? work["published-print"] ?? work["published-online"] ?? work.issued) as
    | { "date-parts"?: number[][] }
    | undefined;
  const yearNum = dateObj?.["date-parts"]?.[0]?.[0];
  const year = typeof yearNum === "number" && yearNum > 1900 ? String(yearNum) : undefined;
  const doi = typeof work.DOI === "string" ? work.DOI.trim() : undefined;
  const isConf = typeStr.includes("proceedings") || typeStr.includes("conference");

  return {
    source: "crossref",
    title,
    authors,
    venue,
    itemType: isConf ? "conferencePaper" : "journalArticle",
    year,
    doi,
    pages: typeof work.page === "string" ? work.page.trim() : undefined,
    volume: typeof work.volume === "string" ? work.volume.trim() : undefined,
    issue: typeof work.issue === "string" ? work.issue.trim() : undefined,
    publisher: typeof work.publisher === "string" ? work.publisher.trim() : undefined,
    url: typeof work.URL === "string" ? work.URL.trim() : undefined,
    explicitPreprintLink,
  };
}

function parseOpenAlexWork(work: Record<string, unknown>, explicitPreprintLink = false): PublishedVenueCandidate | null {
  const title = typeof work.title === "string" ? work.title.trim() : "";
  if (!title) return null;

  const candidateLocations: Array<Record<string, unknown>> = [];
  if (work.primary_location && typeof work.primary_location === "object") {
    candidateLocations.push(work.primary_location as Record<string, unknown>);
  }
  if (Array.isArray(work.locations)) {
    for (const loc of work.locations) {
      if (loc && typeof loc === "object") candidateLocations.push(loc as Record<string, unknown>);
    }
  }

  let bestLoc: Record<string, unknown> | undefined;
  let bestSource: Record<string, unknown> | undefined;
  let venue = "";
  let sourceType = "";
  let bestLocRank = -1;

  for (const loc of candidateLocations) {
    const src = loc.source as Record<string, unknown> | undefined;
    const st = String(src?.type ?? "").toLowerCase();
    const dn = typeof src?.display_name === "string" ? src.display_name.trim() : "";
    if (!dn || st === "repository" || isPreprintVenueName(dn)) continue;

    let rank = 1;
    if (st === "journal" || st === "conference") rank += 4;
    if (loc.is_published === true || loc.version === "publishedVersion") rank += 3;
    else if (loc.is_accepted === true || loc.version === "acceptedVersion") rank += 1;
    if (typeof loc.doi === "string" && !isPreprintDoi(loc.doi)) rank += 2;
    if (typeof loc.pdf_url === "string" && !isPreprintArchiveUrl(loc.pdf_url)) rank += 1;

    if (rank > bestLocRank) {
      bestLocRank = rank;
      bestLoc = loc;
      bestSource = src;
      venue = normalizePublishedVenueName(dn);
      sourceType = st;
    }
  }
  if (!venue) return null;

  const authorships = Array.isArray(work.authorships)
    ? (work.authorships as Array<Record<string, unknown>>)
    : [];
  const authors = authorships
    .map((a) => {
      const author = a.author as Record<string, unknown> | undefined;
      return typeof author?.display_name === "string" ? author.display_name.trim() : "";
    })
    .filter(Boolean);

  const year =
    typeof work.publication_year === "number" && work.publication_year > 1900
      ? String(work.publication_year)
      : undefined;

  // Prefer the published location's DOI, then the work's top-level DOI ONLY if it is NOT a preprint DOI
  // (e.g. ICLR / NeurIPS / ICML papers keep `10.48550/arxiv.*` as top-level `work.doi` in OpenAlex).
  const locDoi = typeof bestLoc?.doi === "string" ? normalizeDoi(bestLoc.doi) : "";
  const workDoi = typeof work.doi === "string" ? normalizeDoi(work.doi) : "";
  const doi =
    (locDoi && !isPreprintDoi(locDoi) ? locDoi : undefined) ??
    (workDoi && !isPreprintDoi(workDoi) ? workDoi : undefined);

  const biblio = work.biblio as Record<string, unknown> | undefined;
  const pages =
    biblio?.first_page && biblio?.last_page
      ? `${String(biblio.first_page)}-${String(biblio.last_page)}`
      : typeof biblio?.first_page === "string"
        ? biblio.first_page
        : undefined;

  const rawLandingUrl =
    typeof bestLoc?.landing_page_url === "string" ? bestLoc.landing_page_url.trim() : "";
  const url = rawLandingUrl && !isPreprintArchiveUrl(rawLandingUrl) ? rawLandingUrl : undefined;

  const oa = work.open_access as Record<string, unknown> | undefined;
  const locPdfUrl = typeof bestLoc?.pdf_url === "string" ? bestLoc.pdf_url.trim() : "";
  const oaFallbackUrl = typeof oa?.oa_url === "string" ? oa.oa_url.trim() : "";
  const oaPdfUrl =
    (locPdfUrl && !isPreprintArchiveUrl(locPdfUrl) ? locPdfUrl : undefined) ??
    (oaFallbackUrl && !isPreprintArchiveUrl(oaFallbackUrl) ? oaFallbackUrl : undefined);

  const workType = String(work.type ?? "").toLowerCase();
  const isConf =
    sourceType === "conference" ||
    workType.includes("proceedings") ||
    workType.includes("conference") ||
    /\b(?:proceedings|conference|neurips|neural information processing|icml|iclr|learning representations|cvpr|iccv|eccv|acl|emnlp|naacl|aaai|ijcai|sigir|kdd|www|mobisys|mobicom|sigcomm|osdi|sosp|chi|uist|icse|fse|ccs|ndss|colm|corl)\b/i.test(
      venue,
    );

  return {
    source: "openalex",
    title,
    authors,
    venue,
    itemType: isConf ? "conferencePaper" : "journalArticle",
    year,
    doi,
    pages,
    volume: typeof biblio?.volume === "string" ? biblio.volume : undefined,
    issue: typeof biblio?.issue === "string" ? biblio.issue : undefined,
    publisher:
      typeof bestSource?.host_organization_name === "string"
        ? bestSource.host_organization_name
        : undefined,
    url,
    oaPdfUrl,
    explicitPreprintLink,
  };
}

function parseSemanticScholarPaper(
  paper: Record<string, unknown>,
  explicitPreprintLink = false,
): PublishedVenueCandidate | null {
  const title = typeof paper.title === "string" ? paper.title.trim() : "";
  if (!title) return null;
  const pubVenue = paper.publicationVenue as Record<string, unknown> | undefined;
  const rawVenue =
    (typeof pubVenue?.name === "string" && pubVenue.name.trim()) ||
    (typeof paper.venue === "string" && paper.venue.trim()) ||
    "";
  const venue = normalizePublishedVenueName(rawVenue);
  if (!venue || isPreprintVenueName(venue)) return null;

  const authorArr = Array.isArray(paper.authors) ? (paper.authors as Array<Record<string, unknown>>) : [];
  const authors = authorArr
    .map((a) => (typeof a.name === "string" ? a.name.trim() : ""))
    .filter(Boolean);
  const extIds = (paper.externalIds as Record<string, unknown> | undefined) ?? {};
  const rawDoi = typeof extIds.DOI === "string" ? normalizeDoi(extIds.DOI) : "";
  const doi = rawDoi && !isPreprintDoi(rawDoi) ? rawDoi : undefined;
  const oaPdf = paper.openAccessPdf as Record<string, unknown> | undefined;
  const rawOaPdf = typeof oaPdf?.url === "string" ? oaPdf.url.trim() : "";
  const oaPdfUrl = rawOaPdf && !isPreprintArchiveUrl(rawOaPdf) ? rawOaPdf : undefined;
  const year =
    typeof paper.year === "number" && paper.year > 1900 ? String(paper.year) : undefined;
  const venueType = String(pubVenue?.type ?? "").toLowerCase();
  const pubTypes = Array.isArray(paper.publicationTypes)
    ? paper.publicationTypes.map((p) => String(p).toLowerCase())
    : [];
  const isConf =
    venueType === "conference" ||
    pubTypes.includes("conference") ||
    /\b(?:proceedings|conference|workshop|symposium|neurips|neural information processing|icml|iclr|learning representations|cvpr|iccv|eccv|acl|emnlp|aaai|kdd|mobisys|mobicom|colm|corl)\b/i.test(
      venue,
    );

  return {
    source: "semantic_scholar",
    title,
    authors,
    venue,
    itemType: isConf ? "conferencePaper" : "journalArticle",
    year,
    doi,
    oaPdfUrl,
    explicitPreprintLink,
  };
}

async function queryRegistriesForPreprint(
  snapshot: HygieneItemSnapshot,
  arxivId: string | undefined,
  signal: AbortSignal,
): Promise<PublishedVenueCandidate[]> {
  const candidates: PublishedVenueCandidate[] = [];
  const firstAuthorLast =
    snapshot.authors[0]?.split(/\s+/).slice(-1)[0]?.replace(/[^a-zA-Z0-9\u4e00-\u9fff-]/g, "") ?? "";

  const tasks: Array<Promise<void>> = [];

  // 1. Crossref: Direct relation["is-preprint-of"] check (bioRxiv / medRxiv / SSRN DOIs) + bibliographic title query
  tasks.push(
    (async () => {
      const cleanDoi = normalizeDoi(snapshot.doi);
      if (cleanDoi && !cleanDoi.startsWith("10.48550/")) {
        const direct = (await fetchJsonWithTimeout(
          `https://api.crossref.org/works/${encodeURIComponent(cleanDoi)}?mailto=${encodeURIComponent(POLITE_MAILTO)}`,
          signal,
        )) as { message?: Record<string, unknown> } | null;
        const rel = direct?.message?.relation as Record<string, Array<{ id?: string }>> | undefined;
        const linkedDoi = rel?.["is-preprint-of"]?.[0]?.id;
        if (linkedDoi) {
          const pubRes = (await fetchJsonWithTimeout(
            `https://api.crossref.org/works/${encodeURIComponent(linkedDoi)}?mailto=${encodeURIComponent(POLITE_MAILTO)}`,
            signal,
          )) as { message?: Record<string, unknown> } | null;
          if (pubRes?.message) {
            const parsed = parseCrossrefWork(pubRes.message, true);
            if (parsed) candidates.push(parsed);
          }
        }
      }

      const bibQuery = [snapshot.title.slice(0, 180), firstAuthorLast].filter(Boolean).join(" ");
      const searchRes = (await fetchJsonWithTimeout(
        `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(bibQuery)}&rows=4&mailto=${encodeURIComponent(POLITE_MAILTO)}`,
        signal,
      )) as { message?: { items?: Array<Record<string, unknown>> } } | null;
      for (const work of searchRes?.message?.items ?? []) {
        const parsed = parseCrossrefWork(work, false);
        if (parsed) candidates.push(parsed);
      }
    })(),
  );

  // 2. OpenAlex: Direct arXiv DOI entity lookup (free, fast, inspects all locations[]) -> title.search fallback
  tasks.push(
    (async () => {
      const fields = "id,title,doi,type,publication_year,primary_location,locations,open_access,authorships,biblio";
      let directFound = false;
      if (arxivId) {
        const directUrl = `https://api.openalex.org/works/https://doi.org/10.48550/arXiv.${encodeURIComponent(arxivId)}?select=${fields}&mailto=${encodeURIComponent(POLITE_MAILTO)}`;
        const direct = (await fetchJsonWithTimeout(directUrl, signal)) as Record<string, unknown> | null;
        if (direct && typeof direct.title === "string") {
          const parsed = parseOpenAlexWork(direct, true);
          if (parsed) {
            candidates.push(parsed);
            directFound = true;
          }
        }
      }
      if (!directFound) {
        const cleanTitleForFilter = snapshot.title.slice(0, 180).replace(/[,:|]/g, " ").replace(/\s+/g, " ").trim();
        const searchUrl = `https://api.openalex.org/works?filter=title.search:${encodeURIComponent(cleanTitleForFilter)}&per-page=5&select=${fields}&mailto=${encodeURIComponent(POLITE_MAILTO)}`;
        const res = (await fetchJsonWithTimeout(searchUrl, signal)) as {
          results?: Array<Record<string, unknown>>;
        } | null;
        for (const w of res?.results ?? []) {
          const parsed = parseOpenAlexWork(w, false);
          if (parsed) candidates.push(parsed);
        }
      }
    })(),
  );

  // 3. Semantic Scholar: Direct ARXIV:{id} lookup first; only fall back to title search when needed (avoids 429 rate-limits)
  tasks.push(
    (async () => {
      const fields = "title,venue,publicationVenue,year,authors,externalIds,openAccessPdf,publicationTypes";
      let directMatched = false;
      if (arxivId) {
        const direct = (await fetchJsonWithTimeout(
          `https://api.semanticscholar.org/graph/v1/paper/ARXIV:${encodeURIComponent(arxivId)}?fields=${fields}`,
          signal,
        )) as Record<string, unknown> | null;
        if (direct && typeof direct.title === "string") {
          const parsed = parseSemanticScholarPaper(direct, true);
          if (parsed) {
            candidates.push(parsed);
            directMatched = true;
          }
        }
      }
      if (!directMatched) {
        const searchRes = (await fetchJsonWithTimeout(
          `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(snapshot.title.slice(0, 160))}&limit=3&fields=${fields}`,
          signal,
        )) as { data?: Array<Record<string, unknown>> } | null;
        for (const p of searchRes?.data ?? []) {
          const parsed = parseSemanticScholarPaper(p, false);
          if (parsed) candidates.push(parsed);
        }
      }
    })(),
  );

  // 4. arXiv Official Atom API: resolve author-added `<arxiv:doi>` via Crossref or `<arxiv:journal_ref>`
  if (arxivId) {
    tasks.push(
      (async () => {
        const xml = await fetchTextWithTimeout(
          `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`,
          signal,
          8_000,
        );
        if (!xml) return;
        const meta = parseArxivAtomMetadata(xml);
        if (!meta) return;

        if (meta.doi && !isPreprintDoi(meta.doi)) {
          const pubRes = (await fetchJsonWithTimeout(
            `https://api.crossref.org/works/${encodeURIComponent(meta.doi)}?mailto=${encodeURIComponent(POLITE_MAILTO)}`,
            signal,
          )) as { message?: Record<string, unknown> } | null;
          if (pubRes?.message) {
            const parsed = parseCrossrefWork(pubRes.message, true);
            if (parsed) candidates.push(parsed);
          }
        }

        if (meta.journalRef && !isPreprintVenueName(meta.journalRef)) {
          const yearMatch = meta.journalRef.match(/\b(19\d{2}|20\d{2})\b/);
          const isConf =
            /\b(?:proceedings|conference|workshop|symposium|neurips|nips|icml|iclr|cvpr|iccv|eccv|acl|emnlp|naacl|aaai|ijcai|sigir|kdd|www|mobisys|mobicom|sigcomm|osdi|sosp|chi|uist|icse|fse|ccs|ndss|colm|corl)\b/i.test(
              meta.journalRef,
            );
          candidates.push({
            source: "arxiv",
            title: meta.title || snapshot.title,
            authors: meta.authors.length > 0 ? meta.authors : snapshot.authors,
            venue: meta.journalRef,
            itemType: isConf ? "conferencePaper" : "journalArticle",
            year: yearMatch?.[1],
            doi: meta.doi && !isPreprintDoi(meta.doi) ? meta.doi : undefined,
            explicitPreprintLink: true,
          });
        }
      })(),
    );
  }

  await Promise.all(tasks);
  return candidates;
}

/**
 * Estimates PDF page count & word count locally using Zotero 7/8 SQLite `fulltextItems`,
 * `.zotero-ft-cache` via `Zotero.Fulltext.getItemCacheFile` + `IOUtils.readUTF8`, and item
 * metadata — 100% offline with zero LLM or external calls.
 */
async function readLocalPdfReadingStats(
  item: Zotero.Item,
  pdfAttachment?: Zotero.Item,
): Promise<{ pageCount?: number; extractedWordCount?: number }> {
  let pageCount: number | undefined;
  let extractedWordCount: number | undefined;

  // 1. Check item's `numPages` or `pages` metadata first (instant)
  const numPagesRaw = getSafeField(item, "numPages");
  if (/^\d+$/.test(numPagesRaw)) {
    const n = Number(numPagesRaw);
    if (n > 0 && n < 2000) pageCount = n;
  } else {
    const pagesRange = getSafeField(item, "pages");
    const m = pagesRange.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    if (m) {
      const diff = Number(m[2]) - Number(m[1]) + 1;
      if (diff > 0 && diff < 300) pageCount = diff;
    }
  }

  // 2. Query Zotero's `fulltextItems` table for exact indexed/total PDF page count (< 0.5 ms)
  if (pdfAttachment && typeof Zotero !== "undefined") {
    try {
      const db = (
        Zotero as unknown as {
          DB?: {
            rowQueryAsync?: (
              sql: string,
              params?: unknown[],
            ) => Promise<{ totalPages?: number; indexedPages?: number } | false | null>;
          };
        }
      ).DB;
      if (typeof db?.rowQueryAsync === "function") {
        const row = await db.rowQueryAsync(
          "SELECT totalPages, indexedPages FROM fulltextItems WHERE itemID = ?",
          [pdfAttachment.id],
        );
        if (row && typeof row === "object") {
          const p = Number(row.totalPages || row.indexedPages || 0);
          if (p > 0 && p < 2000) pageCount = p;
        }
      }
    } catch {
      // Non-fatal
    }

    // 3. Read Zotero's local `.zotero-ft-cache` file via IOUtils for exact local word count
    try {
      const ft = (
        Zotero as unknown as {
          Fulltext?: {
            getItemCacheFile?: (att: Zotero.Item) => { path?: string } | null;
          };
        }
      ).Fulltext;
      const io = (
        globalThis as unknown as {
          IOUtils?: {
            exists: (p: string) => Promise<boolean>;
            readUTF8: (p: string) => Promise<string>;
            stat?: (p: string) => Promise<{ size?: number }>;
          };
        }
      ).IOUtils;
      const cacheFile = ft?.getItemCacheFile?.(pdfAttachment);
      if (cacheFile?.path && io && (await io.exists(cacheFile.path))) {
        const raw = await io.readUTF8(cacheFile.path);
        const trimmed = raw.trim();
        if (trimmed.length > 100) {
          const words = trimmed.split(/\s+/).length;
          if (words > 120) extractedWordCount = words;
          if (!pageCount) {
            const ffCount = (raw.match(/\f/g) ?? []).length;
            if (ffCount >= 1 && ffCount < 2000) pageCount = ffCount + 1;
          }
        }
      } else if (!pageCount && typeof pdfAttachment.getFilePathAsync === "function" && io?.stat) {
        // Gentle file-size heuristic when PDF hasn't been full-text indexed yet
        const filePath = await pdfAttachment.getFilePathAsync();
        if (filePath && (await io.exists(filePath))) {
          const st = await io.stat(filePath);
          if (typeof st?.size === "number" && st.size > 40_000) {
            pageCount = Math.max(4, Math.min(45, Math.round(st.size / 140_000)));
          }
        }
      }
    } catch {
      // Non-fatal; fall back cleanly to metadata estimate
    }
  }

  return { pageCount, extractedWordCount };
}

class LibraryHygieneManager {
  private readonly activeControllers = new Map<string, AbortController>();

  public cancelRun(requestId: string): void {
    const ctrl = this.activeControllers.get(requestId);
    if (!ctrl) return;
    try {
      ctrl.abort();
    } catch {
      // Ignore
    }
    this.activeControllers.delete(requestId);
  }

  public cancelAll(): void {
    for (const ctrl of this.activeControllers.values()) {
      try {
        ctrl.abort();
      } catch {
        // Ignore
      }
    }
    this.activeControllers.clear();
  }

  private resolveItemByKey(itemKey: string, preferredLibID?: number): Zotero.Item | null {
    if (typeof Zotero === "undefined" || !itemKey) return null;
    const libs: number[] = [];
    if (typeof preferredLibID === "number") libs.push(preferredLibID);
    const userLib = Zotero.Libraries.userLibraryID;
    if (!libs.includes(userLib)) libs.push(userLib);
    try {
      for (const g of Zotero.Groups?.getAll?.() ?? []) {
        if (!libs.includes(g.libraryID)) libs.push(g.libraryID);
      }
    } catch {
      // Ignore
    }
    for (const lid of libs) {
      try {
        const raw = Zotero.Items.getByLibraryAndKey(lid, itemKey);
        if (!raw || raw.deleted || isInternalPrismItem(raw)) continue;
        if (raw.isRegularItem?.()) return raw;
        if (raw.parentItem && !raw.parentItem.deleted && raw.parentItem.isRegularItem?.()) {
          return raw.parentItem;
        }
      } catch {
        // Try next
      }
    }
    return null;
  }

  private resolveTargetItems(
    win: Window,
    params: {
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      sourceLabel?: string;
      maxItems: number;
      allowSingleOpenPaperFallback: boolean;
    },
  ): { items: Zotero.Item[]; scopeLabel: string; libraryID: number; resolvedCollectionKey?: string } {
    const userLib = typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1;
    const ctx = detectReadingContext(win, { includeViewportPassage: false });
    const baseLib = params.libraryID ?? ctx.libraryID ?? userLib;

    // 1. Explicit itemKeys
    if (params.itemKeys && params.itemKeys.length > 0) {
      const seen = new Set<string>();
      const items: Zotero.Item[] = [];
      for (const k of params.itemKeys) {
        if (items.length >= params.maxItems) break;
        if (!k || seen.has(k)) continue;
        const it = this.resolveItemByKey(k, baseLib);
        if (it && !seen.has(it.key)) {
          seen.add(it.key);
          items.push(it);
        }
      }
      return {
        items,
        scopeLabel: params.sourceLabel || `${items.length} Selected Paper${items.length === 1 ? "" : "s"}`,
        libraryID: items[0]?.libraryID ?? baseLib,
      };
    }

    // 2. Explicit collectionKey
    if (params.collectionKey) {
      const { items, collectionName, resolvedLibraryID } = collectCollectionRegularItems(
        baseLib,
        params.collectionKey,
        params.maxItems,
      );
      return {
        items,
        scopeLabel: params.sourceLabel || `Collection: ${collectionName}`,
        libraryID: resolvedLibraryID,
        resolvedCollectionKey: params.collectionKey,
      };
    }

    // 3. Fallback: Zotero Library Pane selection
    try {
      const zp = (win as Window & { ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] } })
        .ZoteroPane;
      const sel = (zp?.getSelectedItems?.() ?? [])
        .map((it) => (it.isRegularItem?.() ? it : it.parentItem))
        .filter((it): it is Zotero.Item =>
          Boolean(it && !it.deleted && it.isRegularItem?.() && !isInternalPrismItem(it)),
        );
      const deduped: Zotero.Item[] = [];
      const seen = new Set<string>();
      for (const it of sel) {
        if (deduped.length >= params.maxItems) break;
        if (seen.has(it.key)) continue;
        seen.add(it.key);
        deduped.push(it);
      }
      if (deduped.length >= (params.allowSingleOpenPaperFallback ? 1 : 2)) {
        return {
          items: deduped,
          scopeLabel:
            params.sourceLabel ||
            `${deduped.length} Selected Paper${deduped.length === 1 ? "" : "s"}`,
          libraryID: deduped[0]?.libraryID ?? baseLib,
        };
      }
    } catch {
      // Ignore
    }

    // 4. Fallback: Active Zotero Collection
    if (ctx.collectionKey) {
      const { items, collectionName, resolvedLibraryID } = collectCollectionRegularItems(
        baseLib,
        ctx.collectionKey,
        params.maxItems,
      );
      if (items.length > 0) {
        return {
          items,
          scopeLabel: params.sourceLabel || `Collection: ${collectionName}`,
          libraryID: resolvedLibraryID,
          resolvedCollectionKey: ctx.collectionKey,
        };
      }
    }

    // 5. Optional fallback: currently open paper (for /upgrade-preprints)
    if (params.allowSingleOpenPaperFallback && ctx.itemKey) {
      const single = this.resolveItemByKey(ctx.itemKey, baseLib);
      if (single) {
        return {
          items: [single],
          scopeLabel: params.sourceLabel || getSafeField(single, "title") || "Current Paper",
          libraryID: single.libraryID,
        };
      }
    }

    return { items: [], scopeLabel: params.sourceLabel || "Library", libraryID: baseLib };
  }

  private async isItemPrivacyProtected(
    item: Zotero.Item,
    touchedCollectionKey?: string,
  ): Promise<boolean> {
    try {
      const priv = await evaluatePrivacyForZoteroTargets({
        profile: SYNTHETIC_CLOUD_PROFILE,
        items: [item],
        itemKeys: [item.key],
        touchedCollectionKeys: touchedCollectionKey ? [touchedCollectionKey] : undefined,
        libraryID: item.libraryID,
      });
      return !priv.decision.allowed;
    } catch {
      // Fail-closed on any privacy evaluation error (FR-40.3)
      return true;
    }
  }

  /**
   * Fast O(N) lightweight library metadata scan for duplicate detection — defers attachment and
   * annotation counting strictly to matched duplicate items so 10,000+ item libraries stay instant.
   */
  private async collectLibrarySnapshotsForDuplicateCheck(
    libraryID: number,
  ): Promise<{ snapshots: HygieneItemSnapshot[]; itemByKey: Map<string, Zotero.Item> }> {
    const itemByKey = new Map<string, Zotero.Item>();
    if (typeof Zotero === "undefined") return { snapshots: [], itemByKey };
    try {
      const allItems = (await Zotero.Items.getAll(libraryID, true, false)) ?? [];
      const snapshots: HygieneItemSnapshot[] = [];
      for (const it of allItems) {
        if (!it || it.deleted || !it.isRegularItem?.() || isInternalPrismItem(it)) continue;
        const venue = extractVenueString(it);
        const doi = getSafeField(it, "DOI") || undefined;
        if (!venue && !doi) continue;
        itemByKey.set(it.key, it);
        snapshots.push({
          itemKey: it.key,
          libraryID: it.libraryID,
          itemType: String(it.itemType ?? "journalArticle"),
          title: getSafeField(it, "title") || "Untitled",
          authors: [],
          authorsYear: "",
          year: extractYearString(it),
          doi,
          url: getSafeField(it, "url") || undefined,
          venue,
          archive: getSafeField(it, "archive") || getSafeField(it, "repository") || undefined,
          extra: getSafeField(it, "extra") || undefined,
          attachmentCount: 0,
          annotationCount: 0,
        });
      }
      return { snapshots, itemByKey };
    } catch {
      return { snapshots: [], itemByKey };
    }
  }

  // ── Part A: Preprint -> Published Venue Upgrade Detector (/upgrade-preprints) ──

  public async runPreprintUpgradeScan(params: {
    win: Window;
    requestId: string;
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    sourceLabel?: string;
    onProgress?: (
      phase: PreprintUpgradeProgressPhase,
      completed?: number,
      total?: number,
      detail?: string,
    ) => void;
  }): Promise<{ ok: boolean; payload?: PreprintUpgradePayload; aborted?: boolean; error?: string }> {
    const { win, requestId, onProgress } = params;
    const ctrl = new AbortController();
    this.activeControllers.set(requestId, ctrl);

    try {
      onProgress?.("resolving", 0, 1);
      const { items, scopeLabel, libraryID, resolvedCollectionKey } = this.resolveTargetItems(win, {
        itemKeys: params.itemKeys,
        collectionKey: params.collectionKey,
        libraryID: params.libraryID,
        sourceLabel: params.sourceLabel,
        maxItems: MAX_PREPRINT_UPGRADE_ITEMS,
        allowSingleOpenPaperFallback: true,
      });

      if (items.length === 0) {
        return {
          ok: false,
          error:
            "Select 1–50 papers or choose a Zotero collection to check for published venue upgrades.",
        };
      }

      // ── Step 1: Fail-Closed Privacy Guardrail & Unpublished Draft Filter (FR-40.3) ──
      onProgress?.("privacy_filter", 0, items.length, scopeLabel);
      const eligibleQueue: Array<{
        snapshot: HygieneItemSnapshot;
        arxivId?: string;
        preprintServer?: ReturnType<typeof detectPreprintInfo>["server"];
        preprintBadge?: string;
      }> = [];
      const resultsByKey = new Map<string, PreprintUpgradeItemResult>();

      for (let i = 0; i < items.length; i++) {
        if (ctrl.signal.aborted) return { ok: false, aborted: true };
        const it = items[i]!;
        const isProtected = await this.isItemPrivacyProtected(it, resolvedCollectionKey);
        const { snapshot } = buildItemSnapshot(it, isProtected);
        const gate = classifyPreprintLookupEligibility(snapshot);

        if (!gate.eligible) {
          resultsByKey.set(snapshot.itemKey, {
            itemKey: snapshot.itemKey,
            attachmentKey: snapshot.attachmentKey,
            libraryID: snapshot.libraryID,
            title: snapshot.title,
            authorsYear: snapshot.authorsYear,
            currentItemType: snapshot.itemType,
            preprintServer: gate.info.server,
            preprintBadge: gate.info.badge,
            preprintYear: snapshot.year,
            arxivId: gate.info.arxivId,
            currentDoi: snapshot.doi,
            status: gate.status,
            fieldDiffs: [],
            exclusionReason: gate.reason,
          });
        } else {
          eligibleQueue.push({
            snapshot,
            arxivId: gate.info.arxivId,
            preprintServer: gate.info.server,
            preprintBadge: gate.info.badge,
          });
        }
      }

      // ── Step 2: Query Zero-Key Public Registries for Eligible Preprints Only ──
      let completed = 0;
      const totalEligible = eligibleQueue.length;
      const matchesByKey = new Map<
        string,
        {
          entry: (typeof eligibleQueue)[number];
          match: ReturnType<typeof pickBestPublishedCandidate>;
        }
      >();

      if (totalEligible > 0) {
        onProgress?.("querying", 0, totalEligible, `${totalEligible} preprints`);
        let cursor = 0;
        const worker = async () => {
          while (cursor < eligibleQueue.length && !ctrl.signal.aborted) {
            const idx = cursor++;
            const entry = eligibleQueue[idx]!;
            const candidates = await queryRegistriesForPreprint(
              entry.snapshot,
              entry.arxivId,
              ctrl.signal,
            );
            const best = pickBestPublishedCandidate(entry.snapshot, candidates);
            matchesByKey.set(entry.snapshot.itemKey, { entry, match: best });
            completed += 1;
            onProgress?.("querying", completed, totalEligible, entry.snapshot.title.slice(0, 64));
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(MAX_CONCURRENT_LOOKUPS, totalEligible) }, () => worker()),
        );
      }

      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      // ── Step 3: Build Non-Destructive Diffs & Fast Local Duplicate Detection ──
      onProgress?.("verifying", totalEligible, Math.max(1, totalEligible), "Checking local duplicates…");
      const anyMatchFound = Array.from(matchesByKey.values()).some((m) => Boolean(m.match));
      const dupLookup = anyMatchFound
        ? await this.collectLibrarySnapshotsForDuplicateCheck(libraryID)
        : { snapshots: [], itemByKey: new Map<string, Zotero.Item>() };

      for (const { entry, match } of matchesByKey.values()) {
        const snap = entry.snapshot;
        if (!match) {
          resultsByKey.set(snap.itemKey, {
            itemKey: snap.itemKey,
            attachmentKey: snap.attachmentKey,
            libraryID: snap.libraryID,
            title: snap.title,
            authorsYear: snap.authorsYear,
            currentItemType: snap.itemType,
            preprintServer: entry.preprintServer,
            preprintBadge: entry.preprintBadge,
            preprintYear: snap.year,
            arxivId: entry.arxivId,
            currentDoi: snap.doi,
            status: "still_preprint",
            fieldDiffs: [],
          });
          continue;
        }

        const diff = buildPreprintUpgradeDiff(snap, match, entry.arxivId);
        let duplicate = findDuplicatePublishedLibraryItem(snap.itemKey, match, dupLookup.snapshots);
        if (duplicate) {
          const dupItem = dupLookup.itemByKey.get(duplicate.itemKey);
          if (dupItem) {
            const counts = inspectItemAttachments(dupItem);
            duplicate = {
              ...duplicate,
              attachmentCount: counts.attachmentCount,
              annotationCount: counts.annotationCount,
            };
          }
        }

        resultsByKey.set(snap.itemKey, {
          itemKey: snap.itemKey,
          attachmentKey: snap.attachmentKey,
          libraryID: snap.libraryID,
          title: snap.title,
          authorsYear: snap.authorsYear,
          currentItemType: snap.itemType,
          preprintServer: entry.preprintServer,
          preprintBadge: entry.preprintBadge,
          preprintYear: snap.year,
          arxivId: entry.arxivId,
          currentDoi: snap.doi,
          status: duplicate ? "duplicate_published" : "upgrade_found",
          matchedTitle: match.candidate.title,
          matchedVenue: match.candidate.venue,
          matchedItemType: diff.itemType,
          matchedYear: match.candidate.year,
          matchedDoi: match.candidate.doi,
          matchedPages: match.candidate.pages,
          matchedVolume: match.candidate.volume,
          matchedIssue: match.candidate.issue,
          matchedPublisher: match.candidate.publisher,
          matchedUrl: match.candidate.url,
          oaPdfUrl: match.candidate.oaPdfUrl,
          matchSource: match.candidate.source,
          titleSimilarity: match.titleSimilarity,
          authorOverlap: match.authorOverlap,
          fieldDiffs: diff.fieldDiffs,
          proposedFields: diff.proposedFields,
          duplicatePublishedItem: duplicate,
        });
      }

      const statusOrder: Record<PreprintUpgradeItemResult["status"], number> = {
        upgrade_found: 0,
        duplicate_published: 1,
        still_preprint: 2,
        already_published: 3,
        excluded_protected: 4,
        excluded_unpublished_draft: 5,
      };
      const orderedResults = Array.from(resultsByKey.values()).sort(
        (a, b) => statusOrder[a.status] - statusOrder[b.status],
      );

      const now = Date.now();
      const payload: PreprintUpgradePayload = {
        id: `preprint-up-${createUuid().slice(0, 12)}`,
        title: `Preprint Venue Upgrades — ${scopeLabel}`,
        scopeLabel,
        libraryID,
        scannedCount: orderedResults.length,
        preprintCount: orderedResults.filter(
          (r) =>
            r.status === "upgrade_found" ||
            r.status === "duplicate_published" ||
            r.status === "still_preprint",
        ).length,
        upgradeFoundCount: orderedResults.filter((r) => r.status === "upgrade_found").length,
        duplicateCount: orderedResults.filter((r) => r.status === "duplicate_published").length,
        stillPreprintCount: orderedResults.filter((r) => r.status === "still_preprint").length,
        alreadyPublishedCount: orderedResults.filter((r) => r.status === "already_published").length,
        excludedProtectedCount: orderedResults.filter((r) => r.status === "excluded_protected").length,
        excludedDraftCount: orderedResults.filter((r) => r.status === "excluded_unpublished_draft").length,
        items: orderedResults,
        createdAt: now,
        updatedAt: now,
      };

      return { ok: true, payload };
    } catch (err) {
      if (ctrl.signal.aborted) return { ok: false, aborted: true };
      const msg = formatZoteroError(err);
      logger.error(`Preprint upgrade scan error: ${msg}`);
      return { ok: false, error: msg };
    } finally {
      this.activeControllers.delete(requestId);
    }
  }

  /**
   * Builds ONE atomic `Preview -> Approve -> Commit` + Undo Approval Card for all selected
   * preprint venue upgrades, preserving every PDF attachment, highlight, note, tag, and BBT key.
   */
  public async proposePreprintUpgrades(params: {
    libraryID?: number;
    selectedItems: Array<{
      itemKey: string;
      itemType?: string;
      fields: Record<string, string>;
    }>;
  }): Promise<{ ok: boolean; proposal?: ApprovalProposal; error?: string }> {
    if (!params.selectedItems || params.selectedItems.length === 0) {
      return { ok: false, error: "Select at least one preprint upgrade to apply." };
    }
    const res = await libraryMutationManager.proposeUpdateMetadata({
      summary: `Upgrade ${params.selectedItems.length} preprint${params.selectedItems.length === 1 ? "" : "s"} to published venue metadata (preserving all attachments, highlights & notes)`,
      libraryID: params.libraryID,
      updates: params.selectedItems.map((it) => ({
        itemKey: it.itemKey,
        itemType: it.itemType,
        fields: it.fields,
        overwriteExisting: true,
      })),
    });
    if (!res.proposal || res.error) {
      return {
        ok: false,
        error: res.error || "No metadata changes were required for the selected preprints.",
      };
    }
    return { ok: true, proposal: res.proposal };
  }

  // ── Part B: Smart Reading Queue ("What Should I Read Next?" — /reading-queue) ──

  private async fetchOpenAlexCitationsAndGraphByDoi(
    dois: string[],
    signal: AbortSignal,
  ): Promise<{
    citationCountByDoi: Map<string, number>;
    openAlexIdByDoi: Map<string, string>;
    referencedWorkIdsByDoi: Map<string, string[]>;
  }> {
    const citationCountByDoi = new Map<string, number>();
    const openAlexIdByDoi = new Map<string, string>();
    const referencedWorkIdsByDoi = new Map<string, string[]>();
    const unique = Array.from(new Set(dois.map((d) => normalizeDoi(d)).filter(Boolean)));
    if (unique.length === 0) {
      return { citationCountByDoi, openAlexIdByDoi, referencedWorkIdsByDoi };
    }

    for (let i = 0; i < unique.length && !signal.aborted; i += 25) {
      const batch = unique.slice(i, i + 25);
      const filterExpr = batch.map((d) => `https://doi.org/${d}`).join("|");
      const url = `https://api.openalex.org/works?filter=doi:${encodeURIComponent(filterExpr)}&per-page=50&select=id,doi,cited_by_count,referenced_works&mailto=${encodeURIComponent(POLITE_MAILTO)}`;
      const res = (await fetchJsonWithTimeout(url, signal, 7_000)) as {
        results?: Array<{
          id?: string;
          doi?: string;
          cited_by_count?: number;
          referenced_works?: string[];
        }>;
      } | null;
      for (const w of res?.results ?? []) {
        const d = normalizeDoi(w.doi);
        if (!d) continue;
        if (typeof w.cited_by_count === "number") {
          citationCountByDoi.set(d, w.cited_by_count);
        }
        if (typeof w.id === "string" && w.id) {
          openAlexIdByDoi.set(d, w.id);
        }
        if (Array.isArray(w.referenced_works)) {
          referencedWorkIdsByDoi.set(
            d,
            w.referenced_works.filter((x): x is string => typeof x === "string"),
          );
        }
      }
    }
    return { citationCountByDoi, openAlexIdByDoi, referencedWorkIdsByDoi };
  }

  public async runSmartReadingQueue(params: {
    win: Window;
    requestId: string;
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    sourceLabel?: string;
    onProgress?: (
      phase: ReadingQueueProgressPhase,
      completed?: number,
      total?: number,
      detail?: string,
    ) => void;
  }): Promise<{ ok: boolean; payload?: ReadingQueuePayload; aborted?: boolean; error?: string }> {
    const { win, requestId, onProgress } = params;
    const ctrl = new AbortController();
    this.activeControllers.set(requestId, ctrl);

    try {
      onProgress?.("resolving", 0, 1);
      const { items, scopeLabel, libraryID, resolvedCollectionKey } = this.resolveTargetItems(win, {
        itemKeys: params.itemKeys,
        collectionKey: params.collectionKey,
        libraryID: params.libraryID,
        sourceLabel: params.sourceLabel,
        maxItems: MAX_READING_QUEUE_ITEMS,
        allowSingleOpenPaperFallback: false,
      });

      if (items.length === 0) {
        return {
          ok: false,
          error:
            "Select a Zotero collection (or 2+ papers in your library) to prioritize your Smart Reading Queue.",
        };
      }

      // ── Step 1: Load Local Tier 1 Semantic Vectors + Local Privacy Status ──
      onProgress?.("scoring_local", 0, items.length, scopeLabel);
      const itemKeys = items.map((it) => it.key);
      const tier1Res = await semanticIndexManager
        .getTier1VectorsByItemKeys(itemKeys)
        .catch(() => ({ hasIndex: false, vectors: new Map<string, number[]>() }));
      const vectorMap = tier1Res.vectors ?? new Map<string, number[]>();

      // ── Step 2: Gather Local PDF Reading Time, Annotations, Cached Briefs, Privacy ──
      onProgress?.("reading_times", 0, items.length, scopeLabel);
      const candidateDrafts: Array<{
        item: Zotero.Item;
        snapshot: HygieneItemSnapshot;
        candidate: ReadingQueueCandidateInput;
      }> = [];
      const publicDoisToEnrich: string[] = [];

      for (let i = 0; i < items.length; i++) {
        if (ctrl.signal.aborted) return { ok: false, aborted: true };
        const it = items[i]!;
        const isProtected = await this.isItemPrivacyProtected(it, resolvedCollectionKey);
        const { snapshot, pdfAttachment } = buildItemSnapshot(it, isProtected);
        const stats = await readLocalPdfReadingStats(it, pdfAttachment);

        let hasBrief = false;
        let briefOneLiner: string | undefined;
        try {
          const cachedBrief = await paperBriefManager.loadCachedBrief(it);
          if (cachedBrief.brief) {
            hasBrief = true;
            briefOneLiner = [cachedBrief.brief.problem, cachedBrief.brief.method]
              .filter(Boolean)
              .join(" — ")
              .slice(0, 280);
          }
        } catch {
          // Non-fatal
        }

        // Only enrich citation velocity via OpenAlex for NON-protected items with a public DOI or arXiv ID (FR-40.3!)
        let lookupDoi: string | undefined;
        if (!isProtected) {
          const cleanDoi = normalizeDoi(snapshot.doi);
          if (cleanDoi) {
            lookupDoi = cleanDoi;
          } else {
            const arxId = extractArxivId({
              url: snapshot.url,
              extra: snapshot.extra,
              archiveLocation: snapshot.archiveLocation,
              publicationTitle: snapshot.venue,
            });
            if (arxId) lookupDoi = `10.48550/arxiv.${arxId.toLowerCase()}`;
          }
          if (lookupDoi) publicDoisToEnrich.push(lookupDoi);
        }

        candidateDrafts.push({
          item: it,
          snapshot: lookupDoi ? { ...snapshot, doi: snapshot.doi || lookupDoi } : snapshot,
          candidate: {
            itemKey: snapshot.itemKey,
            attachmentKey: snapshot.attachmentKey,
            libraryID: snapshot.libraryID,
            title: snapshot.title,
            authors: snapshot.authors,
            authorsYear: snapshot.authorsYear,
            year: snapshot.year,
            venue: snapshot.venue,
            abstractNote: snapshot.abstractNote,
            tags: snapshot.tags,
            annotationCount: snapshot.annotationCount ?? 0,
            hasPdf: Boolean(pdfAttachment),
            pageCount: stats.pageCount,
            extractedWordCount: stats.extractedWordCount,
            tier1Vector: vectorMap.get(snapshot.itemKey),
            hasBrief,
            briefOneLiner,
            isPrivacyProtected: isProtected,
          },
        });
        if ((i + 1) % 5 === 0 || i === items.length - 1) {
          onProgress?.("reading_times", i + 1, items.length, snapshot.title.slice(0, 56));
        }
      }

      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      // ── Step 3: Optional Zero-Key OpenAlex Citation Velocity & In-Collection Centrality (Strictly Non-Protected Public IDs) ──
      if (publicDoisToEnrich.length > 0) {
        onProgress?.(
          "enriching",
          0,
          publicDoisToEnrich.length,
          `Checking citation velocity & collection links (${publicDoisToEnrich.length} public IDs)…`,
        );
        const oaRes = await this.fetchOpenAlexCitationsAndGraphByDoi(publicDoisToEnrich, ctrl.signal);
        // Count how many other papers in this collection cite each work (true in-collection centrality!)
        const inCollectionOaIdSet = new Set<string>(oaRes.openAlexIdByDoi.values());
        const citedInCollectionCount = new Map<string, number>();
        for (const [srcDoi, refIds] of oaRes.referencedWorkIdsByDoi) {
          const srcOaId = oaRes.openAlexIdByDoi.get(srcDoi);
          for (const refId of new Set(refIds)) {
            if (refId === srcOaId || !inCollectionOaIdSet.has(refId)) continue;
            citedInCollectionCount.set(refId, (citedInCollectionCount.get(refId) ?? 0) + 1);
          }
        }
        for (const entry of candidateDrafts) {
          if (entry.snapshot.isPrivacyProtected || !entry.snapshot.doi) continue;
          const normDoi = normalizeDoi(entry.snapshot.doi);
          const cnt = oaRes.citationCountByDoi.get(normDoi);
          if (typeof cnt === "number") {
            entry.candidate.citationCount = cnt;
          }
          const oaId = oaRes.openAlexIdByDoi.get(normDoi);
          const inColCited = oaId ? citedInCollectionCount.get(oaId) ?? 0 : 0;
          const outColRefs = Array.from(
            new Set(oaRes.referencedWorkIdsByDoi.get(normDoi) ?? []),
          ).filter((refId) => refId !== oaId && inCollectionOaIdSet.has(refId)).length;
          if (inColCited + outColRefs > 0) {
            entry.candidate.inCollectionCitationLinks = inColCited + outColRefs;
          }
        }
      }

      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      const payload = rankSmartReadingQueue({
        id: `rq-${createUuid().slice(0, 12)}`,
        scopeLabel,
        libraryID,
        candidates: candidateDrafts.map((d) => d.candidate),
      });

      return { ok: true, payload };
    } catch (err) {
      if (ctrl.signal.aborted) return { ok: false, aborted: true };
      const msg = formatZoteroError(err);
      logger.error(`Smart Reading Queue error: ${msg}`);
      return { ok: false, error: msg };
    } finally {
      this.activeControllers.delete(requestId);
    }
  }

  public async generateBriefForQueueItem(params: {
    win: Window;
    itemKey: string;
    libraryID?: number;
    runtime: ProviderRuntime;
  }): Promise<{ ok: boolean; briefOneLiner?: string; error?: string }> {
    const item = this.resolveItemByKey(params.itemKey, params.libraryID);
    if (!item) return { ok: false, error: "Could not find this paper in Zotero." };
    const res = await paperBriefManager.generateBrief(params.win, item, {
      runtime: params.runtime,
    });
    if (!res.ok || !res.brief) {
      return {
        ok: false,
        error:
          res.privacyBlocked
            ? "Blocked by Local-Only Privacy Guardrail. Configure a local model in Prism Settings to generate briefs for protected papers."
            : res.error || "Could not generate Prism Brief.",
      };
    }
    const summaryLine = [res.brief.problem, res.brief.method]
      .filter(Boolean)
      .join(" — ")
      .slice(0, 280);
    return { ok: true, briefOneLiner: summaryLine || res.brief.keyResults[0] || "Prism Brief ready." };
  }
}

export const libraryHygieneManager = new LibraryHygieneManager();
