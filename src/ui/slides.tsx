import "katex/dist/katex.min.css";
import { render } from "preact";
import { SlidesApp } from "./SlidesApp";
import "./styles.css";
import "./slides.css";

// Always bust Gecko SharedSubResourceCache on bundle load so hot-reloaded CSS applies immediately
const stylesheetLink = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
if (stylesheetLink) {
  const baseHref = stylesheetLink.getAttribute("href")?.split("?")[0];
  if (baseHref) {
    stylesheetLink.href = `${baseHref}?v=${Date.now()}`;
  }
}

const container = document.getElementById("prism-slides-root");
if (container) {
  render(<SlidesApp />, container);
}
