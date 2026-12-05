/**
 * Locked 960×540 (16:9) True WYSIWYG Editorial Slide Stage Canvas Renderer.
 *
 * Uses a `ResizeObserver` proportional scaler (`960×540` virtual coordinate system, matching
 * PowerPoint's 13.333" × 7.5" / 960pt × 540pt stage 1:1!) so every Filmstrip thumbnail, Grid
 * Sorter card, Editor stage (at any zoom or pane width), Next-Slide preview, and Fullscreen
 * Presenter view renders with pixel-identical typography, line wrapping, and whitespace.
 *
 * Supports all 12 academic layouts (including native offline SVG `chart`), all 6 editorial themes
 * + custom accent harmonization, direct-on-canvas inline text editing, and clickable `[p. N]` PDF jumps.
 */

import type { JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { resolveEffectiveSlideTheme } from "../../core/slideDesignSkill";
import type {
  CitationAnchor,
  PrismSlideDeck,
  SlideFigureCandidate,
  SlideItem,
} from "../../core/types";
import { ImageIcon } from "../components/Icons";
import { useI18n } from "../i18nContext";
import { SlideChartSvg } from "./SlideChartSvg";
import {
  buildThemeCssVars,
  renderLatexHtml,
  renderRichSlideText,
} from "./slideCanvasUtils";

export const VIRTUAL_STAGE_W = 960;
export const VIRTUAL_STAGE_H = 540;

export interface SlideCanvasProps {
  slide: SlideItem;
  deck: PrismSlideDeck;
  slideIndex: number;
  totalSlides: number;
  mini?: boolean;
  editable?: boolean;
  onPatchSlide?: (patch: Partial<SlideItem>) => void;
  onCitationClick?: (citation: CitationAnchor) => void;
  onPickFigure?: () => void;
}

type InlineFieldId = "eyebrow" | "title" | "subtitle" | "takeaway" | `bullet-${number}`;

export function SlideCanvas(props: SlideCanvasProps): JSX.Element {
  const {
    slide,
    deck,
    slideIndex,
    totalSlides,
    mini,
    editable = false,
    onPatchSlide,
    onCitationClick,
    onPickFigure,
  } = props;
  const { t } = useI18n();
  const [editingField, setEditingField] = useState<InlineFieldId | null>(null);
  const [draftVal, setDraftVal] = useState("");
  const scalerRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState<number>(mini ? 0.22 : 0.82);

  useLayoutEffect(() => {
    const el = scalerRef.current;
    if (!el) return;
    const updateScale = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 4 && rect.height > 4) {
        const nextScale = Math.min(rect.width / VIRTUAL_STAGE_W, rect.height / VIRTUAL_STAGE_H);
        setScale((prev) => (Math.abs(prev - nextScale) > 0.002 ? nextScale : prev));
      }
    };
    updateScale();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(updateScale);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", updateScale);
    return () => window.removeEventListener("resize", updateScale);
  }, []);

  const canEdit = Boolean(editable && !mini && onPatchSlide);
  const themeSpec = resolveEffectiveSlideTheme(deck.theme, deck.customAccentHex);
  const themeVars = buildThemeCssVars(deck.theme, deck.customAccentHex);
  const figMap = new Map<string, SlideFigureCandidate>();
  for (const f of deck.figures) figMap.set(f.id, f);
  const assignedFig = slide.figureRefId ? figMap.get(slide.figureRefId) : undefined;

  const isCover = slide.layout === "title" && slideIndex === 0;
  const isSection = slide.layout === "section";
  const isDarkHero = (isCover || isSection) && themeSpec.darkHeroSlides;

  const startInlineEdit = (field: InlineFieldId, initial: string) => {
    if (!canEdit) return;
    setEditingField(field);
    setDraftVal(initial);
  };

  const commitInlineEdit = () => {
    if (!editingField || !onPatchSlide) {
      setEditingField(null);
      return;
    }
    const trimmed = draftVal.trim();
    if (editingField === "title") {
      if (trimmed) onPatchSlide({ title: trimmed });
    } else if (editingField === "eyebrow") {
      onPatchSlide({ eyebrow: trimmed || undefined });
    } else if (editingField === "subtitle") {
      onPatchSlide({ subtitle: trimmed || undefined });
    } else if (editingField === "takeaway") {
      onPatchSlide({ takeawayCallout: trimmed || undefined });
    } else if (editingField.startsWith("bullet-")) {
      const idx = Number(editingField.slice(7));
      const next = [...(slide.bullets ?? [])];
      if (Number.isFinite(idx) && idx >= 0 && idx < next.length) {
        if (trimmed) {
          next[idx] = trimmed;
        } else {
          next.splice(idx, 1);
        }
        onPatchSlide({ bullets: next.length > 0 ? next : undefined });
      }
    }
    setEditingField(null);
  };

  const handleInlineKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setEditingField(null);
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      commitInlineEdit();
    }
  };

  const renderFooter = () => (
    <div class="prism-slide-footer">
      <div class="prism-slide-footer-cites">
        {slide.citations.length > 0 ? (
          slide.citations.slice(0, 4).map((cit, i) => (
            <button
              key={`${cit.itemKey}-${cit.pageNumber}-${i}`}
              type="button"
              class="prism-slide-cite-chip"
              disabled={mini}
              title={cit.quoteSnippet ? `"${cit.quoteSnippet}"` : undefined}
              onClick={(e) => {
                e.stopPropagation();
                if (!mini) onCitationClick?.(cit);
              }}
            >
              {cit.authorYear ? `${cit.authorYear}, ` : ""}p. {cit.pageNumber}
            </button>
          ))
        ) : (
          <span class="prism-slide-footer-deck">{deck.title}</span>
        )}
      </div>
      <span class="prism-slide-footer-num">
        {slideIndex + 1} / {totalSlides}
      </span>
    </div>
  );

  const renderEditableBulletList = (bullets: string[], listClass = "prism-slide-bullets") => (
    <ul class={listClass}>
      {bullets.map((b, i) => {
        const fid: InlineFieldId = `bullet-${i}`;
        return (
          <li key={i}>
            {editingField === fid ? (
              <textarea
                class="prism-slide-inline-edit is-bullet"
                rows={2}
                value={draftVal}
                autoFocus
                onInput={(e) => setDraftVal((e.target as HTMLTextAreaElement).value)}
                onBlur={commitInlineEdit}
                onKeyDown={handleInlineKeyDown}
              />
            ) : (
              <span
                class={canEdit ? "prism-slide-inline-span is-editable" : undefined}
                title={canEdit ? t("slides.inlineEditHint") : undefined}
                onClick={() => startInlineEdit(fid, b)}
              >
                {renderRichSlideText(b)}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );

  const innerSlide = isCover ? (
    <div
      class={`prism-slide-stage is-wysiwyg is-cover${isDarkHero ? " is-dark-hero" : ""}${mini ? " is-mini" : ""}`}
      style={themeVars}
    >
      <div class="prism-slide-accent-bar" />
      <div class="prism-slide-hero-orb" aria-hidden="true" />
      <div class="prism-slide-cover-rule" aria-hidden="true" />
      <div class="prism-slide-cover-inner">
        {deck.venueYear && <div class="prism-slide-cover-venue">{deck.venueYear}</div>}
        {editingField === "title" ? (
          <textarea
            class="prism-slide-inline-edit is-cover-title"
            rows={2}
            value={draftVal}
            autoFocus
            onInput={(e) => setDraftVal((e.target as HTMLTextAreaElement).value)}
            onBlur={commitInlineEdit}
            onKeyDown={handleInlineKeyDown}
          />
        ) : (
          <h1
            class={`prism-slide-cover-title${canEdit ? " is-editable" : ""}`}
            title={canEdit ? t("slides.inlineEditHint") : undefined}
            onClick={() => startInlineEdit("title", slide.title || deck.title)}
          >
            {renderRichSlideText(slide.title || deck.title)}
          </h1>
        )}
        {(slide.subtitle || deck.subtitle || editingField === "subtitle") &&
          (editingField === "subtitle" ? (
            <textarea
              class="prism-slide-inline-edit is-cover-sub"
              rows={2}
              value={draftVal}
              autoFocus
              onInput={(e) => setDraftVal((e.target as HTMLTextAreaElement).value)}
              onBlur={commitInlineEdit}
              onKeyDown={handleInlineKeyDown}
            />
          ) : (
            <p
              class={`prism-slide-cover-sub${canEdit ? " is-editable" : ""}`}
              title={canEdit ? t("slides.inlineEditHint") : undefined}
              onClick={() => startInlineEdit("subtitle", slide.subtitle || deck.subtitle || "")}
            >
              {renderRichSlideText(slide.subtitle || deck.subtitle || "")}
            </p>
          ))}
        {deck.authorsLine && <div class="prism-slide-cover-authors">{deck.authorsLine}</div>}
      </div>
      {renderFooter()}
    </div>
  ) : isSection ? (
    <div
      class={`prism-slide-stage is-wysiwyg is-section${isDarkHero ? " is-dark-hero" : ""}${mini ? " is-mini" : ""}`}
      style={themeVars}
    >
      <div class="prism-slide-accent-bar" />
      <div class="prism-slide-hero-orb" aria-hidden="true" />
      <div class="prism-slide-section-rule" />
      <div class="prism-slide-section-inner">
        {(slide.eyebrow || editingField === "eyebrow") &&
          (editingField === "eyebrow" ? (
            <input
              type="text"
              class="prism-slide-inline-edit is-eyebrow"
              value={draftVal}
              autoFocus
              onInput={(e) => setDraftVal((e.target as HTMLInputElement).value)}
              onBlur={commitInlineEdit}
              onKeyDown={handleInlineKeyDown}
            />
          ) : (
            <div
              class={`prism-slide-eyebrow is-section-eyebrow${canEdit ? " is-editable" : ""}`}
              onClick={() => startInlineEdit("eyebrow", slide.eyebrow || "")}
            >
              {slide.eyebrow}
            </div>
          ))}
        {editingField === "title" ? (
          <textarea
            class="prism-slide-inline-edit is-section-title"
            rows={2}
            value={draftVal}
            autoFocus
            onInput={(e) => setDraftVal((e.target as HTMLTextAreaElement).value)}
            onBlur={commitInlineEdit}
            onKeyDown={handleInlineKeyDown}
          />
        ) : (
          <h1
            class={`prism-slide-section-title${canEdit ? " is-editable" : ""}`}
            title={canEdit ? t("slides.inlineEditHint") : undefined}
            onClick={() => startInlineEdit("title", slide.title)}
          >
            {renderRichSlideText(slide.title)}
          </h1>
        )}
        {(slide.subtitle || editingField === "subtitle") &&
          (editingField === "subtitle" ? (
            <textarea
              class="prism-slide-inline-edit is-cover-sub"
              rows={2}
              value={draftVal}
              autoFocus
              onInput={(e) => setDraftVal((e.target as HTMLTextAreaElement).value)}
              onBlur={commitInlineEdit}
              onKeyDown={handleInlineKeyDown}
            />
          ) : (
            <p
              class={`prism-slide-section-sub${canEdit ? " is-editable" : ""}`}
              onClick={() => startInlineEdit("subtitle", slide.subtitle || "")}
            >
              {renderRichSlideText(slide.subtitle || "")}
            </p>
          ))}
      </div>
      {renderFooter()}
    </div>
  ) : (
    <div
      class={`prism-slide-stage is-wysiwyg layout-${slide.layout}${mini ? " is-mini" : ""}`}
      style={themeVars}
    >
      <div class="prism-slide-accent-bar" />
      <div class="prism-slide-head">
        {editingField === "eyebrow" ? (
          <input
            type="text"
            class="prism-slide-inline-edit is-eyebrow"
            value={draftVal}
            autoFocus
            onInput={(e) => setDraftVal((e.target as HTMLInputElement).value)}
            onBlur={commitInlineEdit}
            onKeyDown={handleInlineKeyDown}
          />
        ) : slide.eyebrow ? (
          <div
            class={`prism-slide-eyebrow${canEdit ? " is-editable" : ""}`}
            onClick={() => startInlineEdit("eyebrow", slide.eyebrow || "")}
          >
            {slide.eyebrow}
          </div>
        ) : null}

        {editingField === "title" ? (
          <textarea
            class="prism-slide-inline-edit is-headline"
            rows={2}
            value={draftVal}
            autoFocus
            onInput={(e) => setDraftVal((e.target as HTMLTextAreaElement).value)}
            onBlur={commitInlineEdit}
            onKeyDown={handleInlineKeyDown}
          />
        ) : (
          <h2
            class={`prism-slide-headline${canEdit ? " is-editable" : ""}`}
            title={canEdit ? t("slides.inlineEditHint") : undefined}
            onClick={() => startInlineEdit("title", slide.title)}
          >
            {renderRichSlideText(slide.title)}
          </h2>
        )}
      </div>

      {slide.layout !== "metrics" && slide.metrics && slide.metrics.length > 0 && (
        <div class="prism-slide-metrics-row">
          {slide.metrics.slice(0, 3).map((m, i) => (
            <div key={i} class={`prism-slide-metric-card is-${m.emphasis ?? "accent"}`}>
              <div class="prism-slide-metric-val">{m.value}</div>
              <div class="prism-slide-metric-lbl">{m.label}</div>
            </div>
          ))}
        </div>
      )}

      <div class="prism-slide-body">
        {slide.layout === "chart" &&
        slide.chartData &&
        slide.chartData.categories.length > 0 &&
        slide.chartData.series.length > 0 ? (
          slide.bullets && slide.bullets.length > 0 ? (
            <div class="prism-slide-chart-split">
              <SlideChartSvg data={slide.chartData} compact />
              <div class="prism-slide-bullets-card">
                {renderEditableBulletList(slide.bullets.slice(0, 4))}
              </div>
            </div>
          ) : (
            <div class="prism-slide-chart-full">
              <SlideChartSvg data={slide.chartData} />
            </div>
          )
        ) : slide.layout === "figure-full" ? (
          <div class="prism-slide-figure-full-wrap">
            {assignedFig && assignedFig.dataUrl ? (
              <>
                <img
                  src={assignedFig.dataUrl}
                  alt={assignedFig.label}
                  class="prism-slide-figure-img is-full"
                />
                <div class="prism-slide-figure-cap is-centered">
                  {slide.figureCaptionOverride ||
                    `${assignedFig.label} (p. ${assignedFig.pageNumber}): ${assignedFig.caption}`}
                </div>
              </>
            ) : (
              <div class="prism-slide-figure-empty">
                <ImageIcon size={24} />
                <div>{t("slides.noFigureAssignedHint")}</div>
                {!mini && onPickFigure && (
                  <button type="button" class="prism-preview-btn is-sm" onClick={onPickFigure}>
                    {t("slides.pickFigureBtn")}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : slide.layout === "timeline" ? (
          <div class="prism-slide-timeline-layout">
            <div class="prism-slide-timeline-track">
              {(slide.timelineSteps ?? []).slice(0, 5).map((step, sIdx, arr) => (
                <div
                  key={sIdx}
                  class={`prism-slide-timeline-card${sIdx === arr.length - 1 ? " is-final" : ""}`}
                >
                  <div class="prism-slide-timeline-badge">
                    {step.stepLabel || `0${sIdx + 1}`}
                  </div>
                  <div class="prism-slide-timeline-title">{renderRichSlideText(step.title)}</div>
                  {step.detail && (
                    <div class="prism-slide-timeline-detail">
                      {renderRichSlideText(step.detail)}
                    </div>
                  )}
                </div>
              ))}
            </div>
            {slide.bullets && slide.bullets.length > 0 && (
              <div class="prism-slide-timeline-bullets">
                {renderEditableBulletList(
                  slide.bullets.slice(0, 3),
                  "prism-slide-bullets is-compact",
                )}
              </div>
            )}
          </div>
        ) : slide.layout === "metrics" ? (
          <div class="prism-slide-hero-metrics-layout">
            <div
              class={`prism-slide-hero-metrics-grid cols-${Math.min(4, Math.max(1, slide.metrics?.length ?? 1))}`}
            >
              {(slide.metrics ?? []).slice(0, 4).map((m, i) => (
                <div key={i} class={`prism-slide-hero-metric-card is-${m.emphasis ?? "accent"}`}>
                  <div class="prism-slide-hero-metric-val">{m.value}</div>
                  <div class="prism-slide-hero-metric-lbl">{m.label}</div>
                </div>
              ))}
            </div>
            {slide.bullets && slide.bullets.length > 0 && (
              <div class="prism-slide-hero-metrics-bullets">
                {renderEditableBulletList(
                  slide.bullets.slice(0, 3),
                  "prism-slide-bullets is-compact",
                )}
              </div>
            )}
          </div>
        ) : slide.layout === "split-figure" ? (
          <div class="prism-slide-split-grid">
            <div class="prism-slide-figure-card">
              {assignedFig && assignedFig.dataUrl ? (
                <>
                  <img
                    src={assignedFig.dataUrl}
                    alt={assignedFig.label}
                    class="prism-slide-figure-img"
                  />
                  <div class="prism-slide-figure-cap">
                    {slide.figureCaptionOverride ||
                      `${assignedFig.label} (p. ${assignedFig.pageNumber}): ${assignedFig.caption}`}
                  </div>
                </>
              ) : (
                <div class="prism-slide-figure-empty">
                  <ImageIcon size={22} />
                  <div>{t("slides.noFigureAssignedHint")}</div>
                  {!mini && onPickFigure && (
                    <button type="button" class="prism-preview-btn is-sm" onClick={onPickFigure}>
                      {t("slides.pickFigureBtn")}
                    </button>
                  )}
                </div>
              )}
            </div>
            <div class="prism-slide-bullets-card">
              {renderEditableBulletList(slide.bullets ?? [])}
            </div>
          </div>
        ) : slide.layout === "two-column" ? (
          <div class="prism-slide-two-col">
            <div class="prism-slide-col-card">
              {slide.leftColumnTitle && (
                <div class="prism-slide-col-title">{slide.leftColumnTitle}</div>
              )}
              <ul class="prism-slide-bullets">
                {(slide.leftColumnBullets ?? []).map((b, i) => (
                  <li key={i}>{renderRichSlideText(b)}</li>
                ))}
              </ul>
            </div>
            <div class="prism-slide-col-card is-right">
              {slide.rightColumnTitle && (
                <div class="prism-slide-col-title">{slide.rightColumnTitle}</div>
              )}
              <ul class="prism-slide-bullets">
                {(slide.rightColumnBullets ?? []).map((b, i) => (
                  <li key={i}>{renderRichSlideText(b)}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : slide.layout === "table" && slide.tableData && slide.tableData.headers.length > 0 ? (
          <div class="prism-slide-table-wrap">
            <table class="prism-slide-table">
              <thead>
                <tr>
                  {slide.tableData.headers.map((h, i) => (
                    <th key={i}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {slide.tableData.rows.map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    class={slide.tableData?.highlightRowIndex === rIdx ? "is-highlight" : undefined}
                  >
                    {slide.tableData!.headers.map((_, cIdx) => (
                      <td key={cIdx}>{renderRichSlideText(row[cIdx] ?? "—")}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {slide.tableData.caption && (
              <div class="prism-slide-table-cap">{slide.tableData.caption}</div>
            )}
          </div>
        ) : slide.layout === "equation" && slide.equationLatex ? (
          <div class="prism-slide-equation-layout">
            <div class="prism-slide-equation-card">
              <div
                dangerouslySetInnerHTML={{ __html: renderLatexHtml(slide.equationLatex, true) }}
              />
              {slide.equationCaption && (
                <div class="prism-slide-equation-cap">{slide.equationCaption}</div>
              )}
            </div>
            {slide.bullets && slide.bullets.length > 0 && renderEditableBulletList(slide.bullets)}
          </div>
        ) : (
          <div
            class={`prism-slide-bullets-card${slide.layout === "summary" ? " is-summary" : ""}`}
          >
            {renderEditableBulletList(slide.bullets ?? [])}
          </div>
        )}

        {editingField === "takeaway" ? (
          <input
            type="text"
            class="prism-slide-inline-edit is-takeaway"
            value={draftVal}
            autoFocus
            onInput={(e) => setDraftVal((e.target as HTMLInputElement).value)}
            onBlur={commitInlineEdit}
            onKeyDown={handleInlineKeyDown}
          />
        ) : slide.takeawayCallout ? (
          <div
            class={`prism-slide-takeaway${canEdit ? " is-editable" : ""}`}
            title={canEdit ? t("slides.inlineEditHint") : undefined}
            onClick={() => startInlineEdit("takeaway", slide.takeawayCallout || "")}
          >
            <strong>{t("slides.takeawayLabel")}</strong>{" "}
            {renderRichSlideText(slide.takeawayCallout)}
          </div>
        ) : null}
      </div>

      {renderFooter()}
    </div>
  );

  return (
    <div ref={scalerRef} class={`prism-slide-scaler${mini ? " is-mini" : ""}`}>
      <div
        class="prism-slide-scaler-inner"
        style={{
          width: `${VIRTUAL_STAGE_W}px`,
          height: `${VIRTUAL_STAGE_H}px`,
          transform: `scale(${scale})`,
        }}
      >
        {innerSlide}
      </div>
    </div>
  );
}
