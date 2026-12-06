import { render } from "preact";
import { BenchmarkApp } from "./BenchmarkApp";
import { installUiErrorTrap, PrismErrorBoundary } from "./installUiErrorTrap";
import "./styles.css";
import "./benchmark.css";

installUiErrorTrap("benchmark");

// Always bust Gecko SharedSubResourceCache on bundle load so hot-reloaded CSS applies immediately
const stylesheetLink = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
if (stylesheetLink) {
  const baseHref = stylesheetLink.getAttribute("href")?.split("?")[0];
  if (baseHref) {
    stylesheetLink.href = `${baseHref}?v=${Date.now()}`;
  }
}

const container = document.getElementById("prism-benchmark-root");
if (container) {
  render(
    <PrismErrorBoundary surface="benchmark">
      <BenchmarkApp />
    </PrismErrorBoundary>,
    container,
  );
}
