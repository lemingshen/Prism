import "katex/dist/katex.min.css";
import { render } from "preact";
import { App } from "./App";
import { UpdatePromptApp } from "./UpdatePromptApp";
import { VisualPreviewApp } from "./VisualPreviewApp";
import "./styles.css";
import "./mathAuditLab.css";
import "./fieldPulseSidebar.css";
import "./sidebarLayout.css";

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
  render(<UpdatePromptApp />, updatePromptContainer);
} else if (previewContainer) {
  render(<VisualPreviewApp />, previewContainer);
} else {
  const container = document.getElementById("prism-root");
  if (container) {
    render(<App />, container);
  }
}
