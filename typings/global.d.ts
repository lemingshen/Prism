import type { Addon } from "../src/addon";

declare global {
  const __env__: "development" | "production";
  const __feedbackWeb3FormsKey__: string;
  const __feedbackEndpointUrl__: string;

  namespace Zotero {
    var Prism: Addon | undefined;
  }
}

export {};
