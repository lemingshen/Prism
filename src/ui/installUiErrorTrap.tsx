/**
 * Global client-side error trap and Preact Error Boundary shared across all Prism UI
 * windows (`sidebar`, `settings`, `history`, `extraction`, `graph`, `slides`, `benchmark`,
 * `field-pulse`, `canvas`).
 *
 * Captures uncaught runtime exceptions, unhandled promise rejections, and Preact render
 * crashes and forwards them over the Zotero bridge (`ui:reportError`) to `errorReporterHost`,
 * where all secrets and PII are scrubbed before optional delivery.
 */

import { Component, type ComponentChildren, type JSX } from "preact";
import { BRIDGE_CHANNEL, type AutoErrorReportInput } from "../core/types";

const LOCAL_DEDUP_WINDOW_MS = 5_000;
const recentReportTimestamps = new Map<string, number>();
let installedSurface: string | null = null;

function getHostTargetWindow(): Window | null {
  try {
    if (typeof window === "undefined") return null;
    if (window.parent && window.parent !== window) return window.parent;
    if (window.opener && !window.opener.closed) return window.opener as Window;
  } catch {
    // Ignore cross-compartment access error
  }
  return null;
}

export function reportUiError(report: AutoErrorReportInput): void {
  try {
    const key = `${report.source}|${report.uiSurface ?? ""}|${report.name ?? ""}|${report.message.slice(0, 120)}`;
    const now = Date.now();
    const prev = recentReportTimestamps.get(key);
    if (typeof prev === "number" && now - prev < LOCAL_DEDUP_WINDOW_MS) {
      return;
    }
    recentReportTimestamps.set(key, now);
    if (recentReportTimestamps.size > 40) {
      for (const [k, ts] of recentReportTimestamps.entries()) {
        if (now - ts >= LOCAL_DEDUP_WINDOW_MS) {
          recentReportTimestamps.delete(k);
        }
      }
    }

    const hostWin = getHostTargetWindow();
    if (!hostWin) return;
    hostWin.postMessage(
      {
        channel: BRIDGE_CHANNEL,
        type: "ui:reportError",
        report: {
          ...report,
          occurredAt: report.occurredAt ?? now,
        },
      },
      "*",
    );
  } catch {
    // Never throw from the error reporter itself
  }
}

export function installUiErrorTrap(surface: string): void {
  if (typeof window === "undefined" || installedSurface === surface) return;
  installedSurface = surface;

  window.addEventListener("error", (event: ErrorEvent) => {
    const errObj = event.error instanceof Error ? event.error : null;
    const message = errObj?.message || event.message || "Unhandled UI error";
    const loc = event.filename
      ? `${event.filename}:${event.lineno ?? 0}:${event.colno ?? 0}`
      : undefined;
    reportUiError({
      source: "ui-error",
      uiSurface: surface,
      name: errObj?.name || "Error",
      message,
      stack: errObj?.stack || loc,
      context: `Unhandled error in ${surface} window`,
    });
  });

  window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    const errObj = reason instanceof Error ? reason : null;
    const message =
      errObj?.message ||
      (typeof reason === "string" ? reason : String(reason ?? "Unhandled promise rejection"));
    reportUiError({
      source: "ui-rejection",
      uiSurface: surface,
      name: errObj?.name || "UnhandledRejection",
      message,
      stack: errObj?.stack,
      context: `Unhandled promise rejection in ${surface} window`,
    });
  });
}

interface PrismErrorBoundaryProps {
  surface: string;
  children: ComponentChildren;
}

interface PrismErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class PrismErrorBoundary extends Component<
  PrismErrorBoundaryProps,
  PrismErrorBoundaryState
> {
  public override state: PrismErrorBoundaryState = {
    hasError: false,
    errorMessage: "",
  };

  public static override getDerivedStateFromError(error: unknown): PrismErrorBoundaryState {
    const message =
      error instanceof Error && error.message
        ? error.message
        : typeof error === "string"
          ? error
          : "Unexpected interface error";
    return { hasError: true, errorMessage: message };
  }

  public override componentDidCatch(
    error: unknown,
    info?: { componentStack?: string },
  ): void {
    const errObj = error instanceof Error ? error : null;
    const stackParts = [errObj?.stack, info?.componentStack].filter(
      (part): part is string => typeof part === "string" && part.trim().length > 0,
    );
    reportUiError({
      source: "ui-render",
      uiSurface: this.props.surface,
      name: errObj?.name || "RenderError",
      message: errObj?.message || String(error ?? "Unexpected UI render error"),
      stack: stackParts.length > 0 ? stackParts.join("\n") : undefined,
      context: `Preact render crash in ${this.props.surface}`,
    });
  }

  public override render(): JSX.Element | ComponentChildren {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div class="prism-error-boundary-fallback" role="alert">
        <div class="prism-error-boundary-card">
          <div class="prism-error-boundary-title">Prism encountered an unexpected UI error</div>
          <div class="prism-error-boundary-desc">
            {this.state.errorMessage || "An unexpected rendering error occurred."}
          </div>
          <div class="prism-error-boundary-actions">
            <button
              type="button"
              class="prism-btn-primary"
              onClick={() => {
                this.setState({ hasError: false, errorMessage: "" });
              }}
            >
              Try Again
            </button>
            <button
              type="button"
              class="prism-btn-secondary"
              onClick={() => {
                try {
                  window.location.reload();
                } catch {
                  this.setState({ hasError: false, errorMessage: "" });
                }
              }}
            >
              Reload View
            </button>
          </div>
        </div>
      </div>
    );
  }
}
