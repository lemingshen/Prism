import type { JSX } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import type {
  CitationAnchor,
  XRayAnalysisPayload,
  XRayCalloutPin,
  XRaySymbolDefinition,
} from "../../core/types";
import {
  buildXRayPythonSimulationPrompt,
  exportXRayPayloadToMarkdown,
} from "../../core/xrayLens";
import { useI18n } from "../i18nContext";
import {
  CanvasIcon,
  CheckIcon,
  CodeIcon,
  CopyIcon,
  ExternalWindowIcon,
  EyeIcon,
  EyeOffIcon,
  FlaskNotebookIcon,
  GitBranchIcon,
  ImageIcon,
  RouteIcon,
  ShieldCheckIcon,
  XRayLensIcon,
} from "./Icons";
import { MathFormula } from "./MarkdownRenderer";

interface XRayLensCardProps {
  payload: XRayAnalysisPayload;
  /** Hydrated `data:image/...` URL for the cropped equation/figure image (if any) */
  imageSrc?: string;
  onJumpToCitation?: (citation: CitationAnchor) => void;
  onCopyText?: (text: string) => void;
  onExpand?: (payload: XRayAnalysisPayload, imageSrc?: string) => void;
  onSimulateInPython?: (prompt: string) => void;
  onLaunchToyRepro?: (payload: XRayAnalysisPayload) => void;
  onLaunchCodeBridge?: (payload: XRayAnalysisPayload) => void;
  onLaunchReadingPath?: (payload: XRayAnalysisPayload) => void;
  onSendToCanvas?: (payload: XRayAnalysisPayload, imageSrc?: string) => void;
}

function copyTextFallback(text: string): void {
  try {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  } catch {
    // Ignore copy fallback errors
  }
}

export function XRayLensCard({
  payload,
  imageSrc,
  onJumpToCitation,
  onCopyText,
  onExpand,
  onSimulateInPython,
  onLaunchToyRepro,
  onLaunchCodeBridge,
  onLaunchReadingPath,
  onSendToCanvas,
}: XRayLensCardProps): JSX.Element {
  const { t } = useI18n();
  const [selectedSymbolId, setSelectedSymbolId] = useState<string | null>(
    payload.symbols[0]?.id ?? null,
  );
  const [showAllSymbols, setShowAllSymbols] = useState(false);
  const [activePinId, setActivePinId] = useState<string | null>(payload.callouts[0]?.id ?? null);
  const [showPins, setShowPins] = useState(true);
  const [showSourceCrop, setShowSourceCrop] = useState(payload.kind === "figure");
  const [copiedLatex, setCopiedLatex] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);

  useEffect(() => {
    setSelectedSymbolId(payload.symbols[0]?.id ?? null);
    setActivePinId(payload.callouts[0]?.id ?? null);
    setShowSourceCrop(payload.kind === "figure");
  }, [payload.id, payload.kind, payload.symbols, payload.callouts]);

  const activeSymbol: XRaySymbolDefinition | null = useMemo(() => {
    if (payload.symbols.length === 0) return null;
    return payload.symbols.find((s) => s.id === selectedSymbolId) ?? payload.symbols[0] ?? null;
  }, [payload.symbols, selectedSymbolId]);

  const activeCallout: XRayCalloutPin | null = useMemo(() => {
    if (payload.callouts.length === 0) return null;
    return payload.callouts.find((c) => c.id === activePinId) ?? payload.callouts[0] ?? null;
  }, [payload.callouts, activePinId]);

  const verifiedCount = useMemo(() => {
    const symVerified = payload.symbols.filter((s) => s.verified).length;
    const pinVerified = payload.callouts.filter((c) => c.verified).length;
    return symVerified + pinVerified;
  }, [payload.symbols, payload.callouts]);

  const handleCopyLatex = () => {
    if (!payload.latex) return;
    if (onCopyText) {
      onCopyText(payload.latex);
    } else {
      copyTextFallback(payload.latex);
    }
    setCopiedLatex(true);
    window.setTimeout(() => setCopiedLatex(false), 1600);
  };

  const handleCopyMarkdown = () => {
    const md = exportXRayPayloadToMarkdown(payload);
    if (onCopyText) {
      onCopyText(md);
    } else {
      copyTextFallback(md);
    }
    setCopiedMd(true);
    window.setTimeout(() => setCopiedMd(false), 1600);
  };

  const handleJump = (citation?: CitationAnchor, pageNumber?: number, quoteSnippet?: string) => {
    if (!onJumpToCitation) return;
    if (citation) {
      onJumpToCitation(citation);
      return;
    }
    if (pageNumber && payload.itemKey) {
      onJumpToCitation({
        id: `p${pageNumber}`,
        itemKey: payload.itemKey,
        attachmentKey: payload.attachmentKey,
        paperTitle: payload.paperTitle || payload.title,
        authorYear: payload.authorYear,
        pageNumber,
        pageIndex: Math.max(0, pageNumber - 1),
        quoteSnippet: quoteSnippet ?? "",
      });
    }
  };

  const canJump = Boolean(onJumpToCitation && payload.itemKey);

  return (
    <div class={`prism-xray-card is-kind-${payload.kind}`} data-xray-id={payload.id}>
      {/* Header */}
      <div class="prism-xray-header">
        <div class="prism-xray-header-main">
          <span class="prism-xray-mode-badge">
            <XRayLensIcon size={12} />
            <span>
              {payload.kind === "equation" ? t("xray.equationBadge") : t("xray.figureBadge")}
            </span>
          </span>
          {payload.sourcePageNumber && (
            <button
              type="button"
              class="prism-xray-page-pill"
              disabled={!canJump}
              title={t("xray.jumpToSourcePage", { page: payload.sourcePageNumber })}
              onClick={() => handleJump(undefined, payload.sourcePageNumber)}
            >
              p. {payload.sourcePageNumber}
            </button>
          )}
          {payload.mode === "text-fallback" && (
            <span class="prism-xray-fallback-badge" title={t("xray.textFallbackTooltip")}>
              {t("xray.textFallbackBadge")}
            </span>
          )}
        </div>

        <div class="prism-xray-header-actions">
          {payload.latex && (
            <button
              type="button"
              class={`prism-btn-mini prism-btn-inline-icon ${copiedLatex ? "is-copied" : ""}`}
              title={t("xray.copyLatex")}
              onClick={handleCopyLatex}
            >
              {copiedLatex ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
              <span>{copiedLatex ? t("common.copied") : t("xray.copyLatex")}</span>
            </button>
          )}
          <button
            type="button"
            class={`prism-btn-mini prism-btn-inline-icon ${copiedMd ? "is-copied" : ""}`}
            title={t("xray.copyMarkdown")}
            onClick={handleCopyMarkdown}
          >
            {copiedMd ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            <span>{copiedMd ? t("common.copied") : "MD"}</span>
          </button>
          {onExpand && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              title={t("xray.expandWindow")}
              onClick={() => onExpand(payload, imageSrc)}
            >
              <ExternalWindowIcon size={11} />
              <span>{t("xray.expand")}</span>
            </button>
          )}
        </div>
      </div>

      <div class="prism-xray-title">{payload.title}</div>

      {/* Equation Mode: Crisp KaTeX Display Block */}
      {payload.latex && (
        <div class="prism-xray-equation-box">
          <div class="prism-xray-equation-math">
            <MathFormula latex={payload.latex} display="block" />
          </div>
          {imageSrc && payload.kind === "equation" && (
            <div class="prism-xray-crop-toggle-row">
              <button
                type="button"
                class="prism-xray-subtle-toggle"
                onClick={() => setShowSourceCrop((v) => !v)}
              >
                <ImageIcon size={11} />
                <span>{showSourceCrop ? t("xray.hideSourceCrop") : t("xray.showSourceCrop")}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Figure Mode (or toggled source crop in Equation Mode): Interactive Pin Overlay Stage */}
      {imageSrc && (payload.kind === "figure" || showSourceCrop) && (
        <div class="prism-xray-stage-wrap">
          {payload.callouts.length > 0 && (
            <div class="prism-xray-stage-toolbar">
              <span class="prism-xray-stage-hint">
                {t("xray.pinClickHint", { count: payload.callouts.length })}
              </span>
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                onClick={() => setShowPins((v) => !v)}
              >
                {showPins ? <EyeOffIcon size={11} /> : <EyeIcon size={11} />}
                <span>{showPins ? t("xray.hidePins") : t("xray.showPins")}</span>
              </button>
            </div>
          )}

          <div class="prism-xray-stage-viewport">
            <div class="prism-xray-stage-inner">
              <img
                src={imageSrc}
                alt={payload.title}
                class="prism-xray-figure-img"
                draggable={false}
              />
              {showPins && payload.callouts.length > 0 && (
                <>
                  <svg
                    class="prism-xray-pin-svg"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    {activeCallout && (
                      <circle
                        cx={activeCallout.x * 100}
                        cy={activeCallout.y * 100}
                        r="4.2"
                        class="prism-xray-pin-halo"
                      />
                    )}
                  </svg>
                  <div class="prism-xray-pin-layer">
                    {payload.callouts.map((pin) => {
                      const isActive = activeCallout?.id === pin.id;
                      return (
                        <button
                          key={pin.id}
                          type="button"
                          class={`prism-xray-pin ${isActive ? "is-active" : ""}`}
                          style={{
                            left: `${pin.x * 100}%`,
                            top: `${pin.y * 100}%`,
                          }}
                          title={`${pin.number}. ${pin.label}`}
                          aria-label={`${pin.number}. ${pin.label}`}
                          aria-pressed={isActive}
                          onClick={(e) => {
                            e.stopPropagation();
                            setActivePinId(pin.id);
                          }}
                          onMouseEnter={() => setActivePinId(pin.id)}
                        >
                          {pin.number}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Executive Summary */}
      {payload.summary && <p class="prism-xray-summary">{payload.summary}</p>}

      {/* Interactive Symbol Chips + Grounded Symbol Inspector */}
      {payload.symbols.length > 0 && (
        <section class="prism-xray-section">
          <div class="prism-xray-section-head">
            <span class="prism-xray-section-label">
              {t("xray.symbolsSection", { count: payload.symbols.length })}
            </span>
            <button
              type="button"
              class="prism-xray-subtle-toggle"
              onClick={() => setShowAllSymbols((v) => !v)}
            >
              {showAllSymbols ? t("xray.inspectorView") : t("xray.showAllSymbols")}
            </button>
          </div>

          {!showAllSymbols ? (
            <>
              <div class="prism-xray-symbol-strip" role="tablist" aria-label={t("xray.symbolsAria")}>
                {payload.symbols.map((sym) => {
                  const isSelected = activeSymbol?.id === sym.id;
                  return (
                    <button
                      key={sym.id}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      class={`prism-xray-symbol-chip ${isSelected ? "is-active" : ""} ${
                        sym.verified ? "is-verified" : ""
                      }`}
                      title={`${sym.name}${sym.pageNumber ? ` (p. ${sym.pageNumber})` : ""}`}
                      onClick={() => setSelectedSymbolId(sym.id)}
                      onMouseEnter={() => setSelectedSymbolId(sym.id)}
                    >
                      <span class="prism-xray-symbol-token">
                        <MathFormula latex={sym.displayLatex || sym.symbol} display="inline" />
                      </span>
                      {sym.pageNumber && (
                        <span class="prism-xray-chip-page">p.{sym.pageNumber}</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {activeSymbol && (
                <div class="prism-xray-symbol-inspector" role="tabpanel">
                  <div class="prism-xray-inspector-top">
                    <span class="prism-xray-inspector-math">
                      <MathFormula
                        latex={activeSymbol.displayLatex || activeSymbol.symbol}
                        display="inline"
                      />
                    </span>
                    <span class="prism-xray-inspector-name">{activeSymbol.name}</span>
                    {activeSymbol.mathType && (
                      <span class="prism-xray-type-badge">{activeSymbol.mathType}</span>
                    )}
                    {activeSymbol.pageNumber && (
                      <button
                        type="button"
                        class={`prism-xray-jump-btn ${activeSymbol.verified ? "is-verified" : ""}`}
                        disabled={!canJump}
                        title={
                          activeSymbol.verified
                            ? t("xray.jumpVerifiedTooltip", { page: activeSymbol.pageNumber })
                            : t("xray.jumpToSourcePage", { page: activeSymbol.pageNumber })
                        }
                        onClick={() =>
                          handleJump(
                            activeSymbol.citation,
                            activeSymbol.pageNumber,
                            activeSymbol.quoteSnippet,
                          )
                        }
                      >
                        {activeSymbol.verified && <ShieldCheckIcon size={10} />}
                        <span>[p. {activeSymbol.pageNumber}]</span>
                      </button>
                    )}
                  </div>
                  <p class="prism-xray-inspector-role">{activeSymbol.role}</p>
                  {activeSymbol.quoteSnippet && (
                    <blockquote class="prism-xray-quote">“{activeSymbol.quoteSnippet}”</blockquote>
                  )}
                </div>
              )}
            </>
          ) : (
            <div class="prism-xray-symbol-list">
              {payload.symbols.map((sym) => (
                <div key={sym.id} class="prism-xray-symbol-row">
                  <div class="prism-xray-inspector-top">
                    <span class="prism-xray-inspector-math">
                      <MathFormula latex={sym.displayLatex || sym.symbol} display="inline" />
                    </span>
                    <span class="prism-xray-inspector-name">{sym.name}</span>
                    {sym.mathType && <span class="prism-xray-type-badge">{sym.mathType}</span>}
                    {sym.pageNumber && (
                      <button
                        type="button"
                        class={`prism-xray-jump-btn ${sym.verified ? "is-verified" : ""}`}
                        disabled={!canJump}
                        onClick={() => handleJump(sym.citation, sym.pageNumber, sym.quoteSnippet)}
                      >
                        {sym.verified && <ShieldCheckIcon size={10} />}
                        <span>[p. {sym.pageNumber}]</span>
                      </button>
                    )}
                  </div>
                  <p class="prism-xray-inspector-role">{sym.role}</p>
                  {sym.quoteSnippet && (
                    <blockquote class="prism-xray-quote">“{sym.quoteSnippet}”</blockquote>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Figure Callout List */}
      {payload.callouts.length > 0 && (
        <section class="prism-xray-section">
          <div class="prism-xray-section-head">
            <span class="prism-xray-section-label">
              {t("xray.calloutsSection", { count: payload.callouts.length })}
            </span>
          </div>
          <div class="prism-xray-callout-list">
            {payload.callouts.map((pin) => {
              const isActive = activeCallout?.id === pin.id;
              return (
                <div
                  key={pin.id}
                  class={`prism-xray-callout-item ${isActive ? "is-active" : ""}`}
                  onClick={() => setActivePinId(pin.id)}
                  onMouseEnter={() => setActivePinId(pin.id)}
                >
                  <div class="prism-xray-callout-head">
                    <span class={`prism-xray-callout-num ${isActive ? "is-active" : ""}`}>
                      {pin.number}
                    </span>
                    <span class="prism-xray-callout-label">{pin.label}</span>
                    {pin.pageNumber && (
                      <button
                        type="button"
                        class={`prism-xray-jump-btn ${pin.verified ? "is-verified" : ""}`}
                        disabled={!canJump}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleJump(pin.citation, pin.pageNumber, pin.quoteSnippet);
                        }}
                      >
                        {pin.verified && <ShieldCheckIcon size={10} />}
                        <span>[p. {pin.pageNumber}]</span>
                      </button>
                    )}
                  </div>
                  <p class="prism-xray-callout-desc">{pin.explanation}</p>
                  {pin.quoteSnippet && (
                    <blockquote class="prism-xray-quote">“{pin.quoteSnippet}”</blockquote>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Step-by-Step Derivation Walkthrough */}
      {payload.derivationSteps && payload.derivationSteps.length > 0 && (
        <section class="prism-xray-section">
          <div class="prism-xray-section-head">
            <span class="prism-xray-section-label">{t("xray.derivationSection")}</span>
          </div>
          <ol class="prism-xray-steps">
            {payload.derivationSteps.map((step) => (
              <li key={step.step} class="prism-xray-step-item">
                <div class="prism-xray-step-head">
                  <span class="prism-xray-step-num">{step.step}</span>
                  <span class="prism-xray-step-title">{step.title}</span>
                </div>
                <p class="prism-xray-step-desc">{step.explanation}</p>
                {step.latex && (
                  <div class="prism-xray-step-math">
                    <MathFormula latex={step.latex} display="block" />
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Intuition & "What breaks if removed" */}
      {(payload.intuition || payload.whatBreaksIfRemoved) && (
        <div class="prism-xray-intuition-box">
          {payload.intuition && (
            <div class="prism-xray-intuition-block">
              <div class="prism-xray-intuition-title">{t("xray.whyExistsTitle")}</div>
              <p class="prism-xray-intuition-text">{payload.intuition}</p>
            </div>
          )}
          {payload.whatBreaksIfRemoved && (
            <div class="prism-xray-intuition-block is-ablation">
              <div class="prism-xray-intuition-title">{t("xray.whatBreaksTitle")}</div>
              <p class="prism-xray-intuition-text">{payload.whatBreaksIfRemoved}</p>
            </div>
          )}
        </div>
      )}

      {/* Footer: Simulate in Python + Grounding Telemetry */}
      <div class="prism-xray-footer">
        <div class="prism-xray-footer-meta">
          {verifiedCount > 0 && (
            <span class="prism-xray-verified-stat">
              <ShieldCheckIcon size={11} />
              <span>{t("xray.verifiedAnchorsCount", { count: verifiedCount })}</span>
            </span>
          )}
          {payload.model && (
            <span class="prism-xray-model-meta">
              {payload.providerName ? `${payload.providerName} · ${payload.model}` : payload.model}
            </span>
          )}
        </div>

        <div class="prism-audit-footer-actions">
          {payload.canSimulateInPython !== false && onSimulateInPython && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon prism-xray-simulate-btn"
              title={t("xray.simulatePythonTooltip")}
              onClick={() => onSimulateInPython(buildXRayPythonSimulationPrompt(payload))}
            >
              <CodeIcon size={12} />
              <span>{t("xray.simulatePythonBtn")}</span>
            </button>
          )}
          {onSendToCanvas && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              title={t("canvas.sendToCanvas")}
              onClick={() => onSendToCanvas(payload, imageSrc)}
            >
              <CanvasIcon size={12} />
              <span>{t("canvas.sendToCanvas")}</span>
            </button>
          )}
          {onLaunchCodeBridge && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              title={t("codeBridge.fromXRayTooltip")}
              onClick={() => onLaunchCodeBridge(payload)}
            >
              <GitBranchIcon size={12} />
              <span>{t("codeBridge.fromXRayBtn")}</span>
            </button>
          )}
          {onLaunchReadingPath && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              title={t("readingPath.fromXRayTooltip")}
              onClick={() => onLaunchReadingPath(payload)}
            >
              <RouteIcon size={12} />
              <span>{t("readingPath.fromXRayBtn")}</span>
            </button>
          )}
          {onLaunchToyRepro && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon prism-audit-handoff-btn"
              title={t("toyRepro.fromXRayTooltip")}
              onClick={() => onLaunchToyRepro(payload)}
            >
              <FlaskNotebookIcon size={12} />
              <span>{t("toyRepro.fromXRayBtn")}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
