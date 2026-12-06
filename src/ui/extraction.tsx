import { render } from "preact";
import { ExtractionApp } from "./ExtractionApp";
import { installUiErrorTrap, PrismErrorBoundary } from "./installUiErrorTrap";
import "./styles.css";

installUiErrorTrap("extraction");

// Always bust Gecko SharedSubResourceCache on bundle load so hot-reloaded CSS applies immediately
const stylesheetLink = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
if (stylesheetLink) {
  const baseHref = stylesheetLink.getAttribute("href")?.split("?")[0];
  if (baseHref) {
    stylesheetLink.href = `${baseHref}?v=${Date.now()}`;
  }
}

const container = document.getElementById("prism-extraction-root");
if (container) {
  render(
    <PrismErrorBoundary surface="extraction">
      <ExtractionApp />
    </PrismErrorBoundary>,
    container,
  );
}
