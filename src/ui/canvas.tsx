import "katex/dist/katex.min.css";
import { render } from "preact";
import { CanvasApp } from "./CanvasApp";
import { installUiErrorTrap, PrismErrorBoundary } from "./installUiErrorTrap";
import "./styles.css";
import "./canvas.css";

installUiErrorTrap("canvas");

// Always bust Gecko SharedSubResourceCache on bundle load so hot-reloaded CSS applies immediately
const stylesheetLink = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
if (stylesheetLink) {
  const baseHref = stylesheetLink.getAttribute("href")?.split("?")[0];
  if (baseHref) {
    stylesheetLink.href = `${baseHref}?v=${Date.now()}`;
  }
}

const container = document.getElementById("prism-canvas-root");
if (container) {
  render(
    <PrismErrorBoundary surface="canvas">
      <CanvasApp />
    </PrismErrorBoundary>,
    container,
  );
}
