import { render } from "preact";
import { FieldPulseApp } from "./FieldPulseApp";
import "./styles.css";
import "./fieldPulse.css";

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
  render(<FieldPulseApp />, container);
}
