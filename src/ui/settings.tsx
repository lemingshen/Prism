import { render } from "preact";
import { installUiErrorTrap, PrismErrorBoundary } from "./installUiErrorTrap";
import { SettingsApp } from "./SettingsApp";
import "./styles.css";
import "./fieldPulseSidebar.css";
import "./epic50.css";
import "./inboundMcp.css";

installUiErrorTrap("settings");

// Always bust Gecko SharedSubResourceCache on bundle load so hot-reloaded CSS applies immediately
const stylesheetLink = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
if (stylesheetLink) {
  const baseHref = stylesheetLink.getAttribute("href")?.split("?")[0];
  if (baseHref) {
    stylesheetLink.href = `${baseHref}?v=${Date.now()}`;
  }
}

const container = document.getElementById("prism-settings-root");
if (container) {
  render(
    <PrismErrorBoundary surface="settings">
      <SettingsApp />
    </PrismErrorBoundary>,
    container,
  );
}
