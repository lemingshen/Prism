import "katex/dist/katex.min.css";
import { render } from "preact";
import { App } from "./App";
import { installUiErrorTrap, PrismErrorBoundary } from "./installUiErrorTrap";
import { UpdatePromptApp } from "./UpdatePromptApp";
import { VisualPreviewApp } from "./VisualPreviewApp";
import "./styles.css";
import "./mathAuditLab.css";
import "./codeBridge.css";
import "./paperDiff.css";
import "./researchGaps.css";
import "./libraryHygiene.css";
import "./guidedRead.css";
import "./readingPath.css";
import "./collectionMemory.css";
import "./deepResearch.css";
import "./bilingualReader.css";
import "./fieldPulseSidebar.css";
import "./sidebarLayout.css";
import "./sideQuestionHistory.css";
import "./epic50.css";

// Always bust Gecko SharedSubResourceCache on bundle load so hot-reloaded CSS applies immediately
const stylesheetLink = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
if (stylesheetLink) {
  const baseHref = stylesheetLink.getAttribute("href")?.split("?")[0];
  if (baseHref) {
    stylesheetLink.href = `${baseHref}?v=${Date.now()}`;
  }
}

const updatePromptContainer = document.getElementById("prism-update-prompt-root");
const previewContainer = document.getElementById("prism-preview-root");
if (updatePromptContainer) {
  installUiErrorTrap("update-prompt");
  render(
    <PrismErrorBoundary surface="update-prompt">
      <UpdatePromptApp />
    </PrismErrorBoundary>,
    updatePromptContainer,
  );
} else if (previewContainer) {
  installUiErrorTrap("visual-preview");
  render(
    <PrismErrorBoundary surface="visual-preview">
      <VisualPreviewApp />
    </PrismErrorBoundary>,
    previewContainer,
  );
} else {
  const container = document.getElementById("prism-root");
  if (container) {
    installUiErrorTrap("sidebar");
    render(
      <PrismErrorBoundary surface="sidebar">
        <App />
      </PrismErrorBoundary>,
      container,
    );
  }
}
