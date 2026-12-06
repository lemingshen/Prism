import { render } from "preact";
import { FieldPulseApp } from "./FieldPulseApp";
import { installUiErrorTrap, PrismErrorBoundary } from "./installUiErrorTrap";
import "./styles.css";
import "./fieldPulse.css";

installUiErrorTrap("field-pulse");

// Always bust Gecko SharedSubResourceCache on bundle load so hot-reloaded CSS applies immediately
const stylesheetLink = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
if (stylesheetLink) {
  const baseHref = stylesheetLink.getAttribute("href")?.split("?")[0];
  if (baseHref) {
    stylesheetLink.href = `${baseHref}?v=${Date.now()}`;
  }
}

const container = document.getElementById("prism-field-pulse-root");
if (container) {
  render(
    <PrismErrorBoundary surface="field-pulse">
      <FieldPulseApp />
    </PrismErrorBoundary>,
    container,
  );
}
