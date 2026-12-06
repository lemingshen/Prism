import { render } from "preact";
import { HistoryApp } from "./HistoryApp";
import { installUiErrorTrap, PrismErrorBoundary } from "./installUiErrorTrap";
import "./styles.css";

installUiErrorTrap("history");

// Always bust Gecko SharedSubResourceCache on bundle load so hot-reloaded CSS applies immediately
const stylesheetLink = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
if (stylesheetLink) {
  const baseHref = stylesheetLink.getAttribute("href")?.split("?")[0];
  if (baseHref) {
    stylesheetLink.href = `${baseHref}?v=${Date.now()}`;
  }
}

const container = document.getElementById("prism-history-root");
if (container) {
  render(
    <PrismErrorBoundary surface="history">
      <HistoryApp />
    </PrismErrorBoundary>,
    container,
  );
}
