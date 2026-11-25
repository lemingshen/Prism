import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ZOTERO_ANNOTATION_COLORS } from "../../core/annotations";
import type { I18nKey } from "../../core/i18n";
import type {
  AnnotationKind,
  AnnotationSearchQuery,
  AnnotationSearchResult,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  CloseIcon,
  EyeIcon,
  FilterIcon,
  HighlighterIcon,
  QuoteIcon,
  SearchIcon,
  TagIcon,
} from "./Icons";
import { PrismSelect } from "./PrismSelect";

interface AnnotationSearchDrawerProps {
  results: AnnotationSearchResult[];
  collections: Array<{ key: string; name: string }>;
  tags: string[];
  loading: boolean;
  activeItemKey: string | null;
  activePaperTitle: string | null;
  onSearch: (query: AnnotationSearchQuery) => void;
  onJump: (ann: AnnotationSearchResult) => void;
  onAttachQuote: (ann: AnnotationSearchResult) => void;
  onClose: () => void;
}

const ANNOTATION_TYPE_OPTIONS: Array<{ value: "all" | AnnotationKind; labelKey: I18nKey }> = [
  { value: "all", labelKey: "common.all" },
  { value: "highlight", labelKey: "annSearch.typeHighlight" },
  { value: "underline", labelKey: "annSearch.typeUnderline" },
  { value: "image", labelKey: "annSearch.typeImage" },
  { value: "note", labelKey: "annSearch.typeNote" },
];

function formatShortDate(iso: string): string {
  if (!iso) return "";
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? iso.slice(0, 10);
}

export function AnnotationSearchDrawer({
  results,
  collections,
  tags,
  loading,
  activeItemKey,
  activePaperTitle,
  onSearch,
  onJump,
  onAttachQuote,
  onClose,
}: AnnotationSearchDrawerProps): JSX.Element {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [comment, setComment] = useState("");
  const [tag, setTag] = useState("");
  const [color, setColor] = useState("");
  const [annotationType, setAnnotationType] = useState<"all" | AnnotationKind>("all");
  const [author, setAuthor] = useState("");
  const [collectionKey, setCollectionKey] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [onlyCurrentPaper, setOnlyCurrentPaper] = useState(false);
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const query = useMemo<AnnotationSearchQuery>(
    () => ({
      text: text.trim() || undefined,
      comment: comment.trim() || undefined,
      tag: tag.trim() || undefined,
      color: color || undefined,
      annotationType,
      author: author.trim() || undefined,
      collectionKey: collectionKey || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      itemKey: onlyCurrentPaper && activeItemKey ? activeItemKey : undefined,
      limit: 60,
    }),
    [
      text,
      comment,
      tag,
      color,
      annotationType,
      author,
      collectionKey,
      dateFrom,
      dateTo,
      onlyCurrentPaper,
      activeItemKey,
    ],
  );

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (comment.trim()) count += 1;
    if (tag.trim()) count += 1;
    if (author.trim()) count += 1;
    if (collectionKey) count += 1;
    if (dateFrom || dateTo) count += 1;
    if (onlyCurrentPaper && activeItemKey) count += 1;
    return count;
  }, [comment, tag, author, collectionKey, dateFrom, dateTo, onlyCurrentPaper, activeItemKey]);

  const hasAnyFilter =
    Boolean(text.trim() || color || annotationType !== "all") || activeFilterCount > 0;

  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      onSearch(query);
    }, 180);
    return () => clearTimeout(timer);
  }, [query, onSearch]);

  const handleResetFilters = () => {
    setText("");
    setComment("");
    setTag("");
    setColor("");
    setAnnotationType("all");
    setAuthor("");
    setCollectionKey("");
    setDateFrom("");
    setDateTo("");
    setOnlyCurrentPaper(false);
  };

  return (
    <section class="prism-ann-drawer" aria-label={t("annSearch.aria")}>
      <div class="prism-ann-head">
        <span class="prism-ann-head-title">
          <HighlighterIcon size={13} />
          <span>{t("annSearch.title")}</span>
          <span class="prism-ann-count">
            {loading ? "…" : `${results.length}`}
          </span>
        </span>
        <div class="prism-ann-head-actions">
          {hasAnyFilter && (
            <button type="button" class="prism-link-btn" onClick={handleResetFilters}>
              {t("common.reset")}
            </button>
          )}
          <button
            type="button"
            class="prism-icon-btn prism-ann-close"
            title={t("annSearch.closeTooltip")}
            onClick={onClose}
          >
            <CloseIcon size={13} />
          </button>
        </div>
      </div>

      <div class="prism-ann-search-row">
        <div class="prism-ann-search-box">
          <SearchIcon size={13} class="prism-ann-search-icon" />
          <input
            ref={searchInputRef}
            type="text"
            class="prism-ann-search-input"
            placeholder={t("annSearch.placeholder")}
            value={text}
            onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "Enter") {
                e.preventDefault();
                onSearch(query);
              }
            }}
          />
          {text && (
            <button
              type="button"
              class="prism-ann-clear-btn"
              title={t("annSearch.clearSearch")}
              onClick={() => setText("")}
            >
              <CloseIcon size={11} />
            </button>
          )}
        </div>
        <button
          type="button"
          class={`prism-ann-filter-toggle ${showMoreFilters || activeFilterCount > 0 ? "is-active" : ""}`}
          title={t("annSearch.filtersTooltip")}
          onClick={() => setShowMoreFilters((v) => !v)}
        >
          <FilterIcon size={12} />
          <span>{t("annSearch.filtersBtn")}</span>
          {activeFilterCount > 0 && (
            <span class="prism-ann-filter-badge">{activeFilterCount}</span>
          )}
        </button>
      </div>

      <div class="prism-ann-quick-filters">
        <div class="prism-ann-color-row" role="group" aria-label={t("annSearch.colorGroupAria")}>
          <button
            type="button"
            class={`prism-ann-color-all ${color === "" ? "is-active" : ""}`}
            title={t("annSearch.allColors")}
            onClick={() => setColor("")}
          >
            {t("common.all")}
          </button>
          {ZOTERO_ANNOTATION_COLORS.map((c) => (
            <button
              key={c.hex}
              type="button"
              class={`prism-ann-color-dot ${color === c.hex ? "is-active" : ""}`}
              style={{ backgroundColor: c.hex }}
              title={c.name}
              aria-label={t("annSearch.filterByColor", { color: c.name })}
              aria-pressed={color === c.hex}
              onClick={() => setColor((prev) => (prev === c.hex ? "" : c.hex))}
            />
          ))}
        </div>

        <div class="prism-ann-type-row" role="group" aria-label={t("annSearch.typeGroupAria")}>
          {ANNOTATION_TYPE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              class={`prism-ann-type-chip ${annotationType === opt.value ? "is-active" : ""}`}
              onClick={() => setAnnotationType(opt.value)}
            >
              {t(opt.labelKey)}
            </button>
          ))}
        </div>
      </div>

      {showMoreFilters && (
        <div class="prism-ann-more-filters">
          <div class="prism-ann-filters-grid">
            <label class="prism-ann-field">
              <span>{t("annSearch.commentLabel")}</span>
              <input
                type="text"
                class="prism-ann-input"
                placeholder={t("annSearch.commentPh")}
                value={comment}
                onInput={(e) => setComment((e.currentTarget as HTMLInputElement).value)}
              />
            </label>
            <label class="prism-ann-field">
              <span>{t("annSearch.tagLabel")}</span>
              <input
                type="text"
                class="prism-ann-input"
                list="prism-ann-tag-list"
                placeholder={t("annSearch.tagPh")}
                value={tag}
                onInput={(e) => setTag((e.currentTarget as HTMLInputElement).value)}
              />
              <datalist id="prism-ann-tag-list">
                {tags.map((tg) => (
                  <option key={tg} value={tg} />
                ))}
              </datalist>
            </label>
            <label class="prism-ann-field">
              <span>{t("annSearch.authorLabel")}</span>
              <input
                type="text"
                class="prism-ann-input"
                placeholder={t("annSearch.authorPh")}
                value={author}
                onInput={(e) => setAuthor((e.currentTarget as HTMLInputElement).value)}
              />
            </label>
            <div class="prism-ann-field">
              <span>{t("annSearch.collectionLabel")}</span>
              <PrismSelect
                size="sm"
                value={collectionKey}
                ariaLabel={t("annSearch.collectionAria")}
                options={[
                  { value: "", label: t("annSearch.allCollections") },
                  ...collections.map((col) => ({
                    value: col.key,
                    label: col.name,
                  })),
                ]}
                onChange={(val) => setCollectionKey(val)}
              />
            </div>
            <label class="prism-ann-field">
              <span>{t("annSearch.fromDate")}</span>
              <input
                type="date"
                class="prism-ann-input"
                value={dateFrom}
                onInput={(e) => setDateFrom((e.currentTarget as HTMLInputElement).value)}
              />
            </label>
            <label class="prism-ann-field">
              <span>{t("annSearch.toDate")}</span>
              <input
                type="date"
                class="prism-ann-input"
                value={dateTo}
                onInput={(e) => setDateTo((e.currentTarget as HTMLInputElement).value)}
              />
            </label>
          </div>

          {activeItemKey && (
            <label class="prism-ann-scope-check">
              <input
                type="checkbox"
                checked={onlyCurrentPaper}
                onChange={(e) =>
                  setOnlyCurrentPaper((e.currentTarget as HTMLInputElement).checked)
                }
              />
              <span>
                {t("annSearch.onlyCurrentPaper")}
                {activePaperTitle ? ` (“${activePaperTitle.slice(0, 30)}${activePaperTitle.length > 30 ? "…" : ""}”)` : ""}
              </span>
            </label>
          )}
        </div>
      )}

      <div class="prism-ann-results">
        {loading && results.length === 0 ? (
          <div class="prism-ann-empty">{t("annSearch.searching")}</div>
        ) : results.length === 0 ? (
          <div class="prism-ann-empty">{t("annSearch.empty")}</div>
        ) : (
          results.map((ann) => (
            <article
              key={ann.annotationKey}
              class="prism-ann-card"
              style={{ borderLeftColor: ann.color }}
              draggable
              title={t("annSearch.dragTooltip")}
              onDragStart={(e) => {
                const quote = [ann.text, ann.comment ? `[Note: ${ann.comment}]` : ""]
                  .filter(Boolean)
                  .join(" ");
                const isImage = ann.annotationType === "image";
                e.dataTransfer?.setData(
                  "application/x-prism-annotation",
                  JSON.stringify({
                    kind: isImage ? "image_crop" : "text",
                    annotationKey: ann.annotationKey,
                    attachmentKey: ann.attachmentKey,
                    text: quote,
                    comment: ann.comment || undefined,
                    pageNumber: ann.pageNumber,
                    paperTitle: ann.paperTitle,
                    itemKey: ann.itemKey,
                  }),
                );
                e.dataTransfer?.setData("text/plain", quote || `${ann.paperTitle} (p. ${ann.pageNumber})`);
                if (e.dataTransfer) {
                  e.dataTransfer.effectAllowed = "copyMove";
                }
              }}
            >
              <div class="prism-ann-card-head">
                <span class="prism-ann-card-title" title={ann.paperTitle}>
                  {ann.paperTitle}
                </span>
                <span class="prism-ann-card-page">p. {ann.pageNumber}</span>
              </div>

              <div class="prism-ann-card-meta">
                <span
                  class="prism-color-swatch"
                  style={{ backgroundColor: ann.color }}
                  title={ann.colorName}
                />
                <span>
                  {ann.annotationType === "underline"
                    ? t("annSearch.typeUnderline")
                    : ann.annotationType === "image"
                      ? t("annSearch.typeImage")
                      : ann.annotationType === "note"
                        ? t("annSearch.typeNote")
                        : t("annSearch.typeHighlight")}
                </span>
                {ann.authorsSummary && (
                  <span class="prism-ann-card-author" title={ann.authorsSummary}>
                    · {ann.authorsSummary}
                  </span>
                )}
                {ann.dateModified && (
                  <span class="prism-ann-card-date">· {formatShortDate(ann.dateModified)}</span>
                )}
              </div>

              {ann.text && <div class="prism-ann-card-quote">“{ann.text}”</div>}

              {ann.comment && (
                <div class="prism-ann-card-comment">
                  <span class="prism-approval-comment-label">{t("annSearch.noteLabel")}</span>{" "}
                  {ann.comment}
                </div>
              )}

              {ann.tags.length > 0 && (
                <div class="prism-approval-tags">
                  {ann.tags.map((tg) => (
                    <span key={tg} class="prism-approval-tag">
                      <TagIcon size={9} />
                      <span>{tg}</span>
                    </span>
                  ))}
                </div>
              )}

              <div class="prism-ann-card-actions">
                <button
                  type="button"
                  class="prism-ann-action-btn"
                  title={t("annSearch.jumpTooltip", { page: ann.pageNumber })}
                  onClick={() => onJump(ann)}
                >
                  <EyeIcon size={11} />
                  <span>{t("annSearch.jumpToPdf")}</span>
                </button>
                <button
                  type="button"
                  class="prism-ann-action-btn"
                  title={t("annSearch.addToChatTooltip")}
                  onClick={() => onAttachQuote(ann)}
                >
                  <QuoteIcon size={11} />
                  <span>{t("annSearch.addToChat")}</span>
                </button>
              </div>
            </article>
          ))
        )}
      </div>
    </section>
  );
}
