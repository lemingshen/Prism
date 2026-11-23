import type { Addon } from "../src/addon";

declare global {
  const __env__: "development" | "production";

  namespace Zotero {
    var Prism: Addon | undefined;
  }
}

export {};
