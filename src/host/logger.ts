import { PLUGIN_NAME } from "../core/config";
import { redactSecrets } from "../core/redact";

function formatArgs(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === "string") {
        return redactSecrets(arg);
      }
      if (arg instanceof Error) {
        return redactSecrets(arg.stack ?? arg.message);
      }
      try {
        return redactSecrets(JSON.stringify(arg));
      } catch {
        return redactSecrets(String(arg));
      }
    })
    .join(" ");
}

export const logger = {
  debug(...args: unknown[]): void {
    const message = `[${PLUGIN_NAME}] ${formatArgs(args)}`;
    if (typeof Zotero !== "undefined" && typeof Zotero.debug === "function") {
      Zotero.debug(message);
    } else if (typeof console !== "undefined") {
      console.debug(message);
    }
  },

  error(error: unknown, context?: string): void {
    const prefix = context ? `[${PLUGIN_NAME}] ${redactSecrets(context)}: ` : `[${PLUGIN_NAME}] `;
    const details = formatArgs([error]);
    if (typeof Zotero !== "undefined" && typeof Zotero.logError === "function") {
      Zotero.logError(new Error(`${prefix}${details}`));
    } else if (typeof console !== "undefined") {
      console.error(`${prefix}${details}`);
    }
  },
};
