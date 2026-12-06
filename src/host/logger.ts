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
      if (arg && typeof arg === "object") {
        const obj = arg as { message?: unknown; errors?: Array<{ message?: unknown }> };
        if (typeof obj.message === "string" && obj.message.trim()) {
          return redactSecrets(obj.message);
        }
        if (Array.isArray(obj.errors) && obj.errors.length > 0) {
          const inner = obj.errors
            .map((e) => (typeof e?.message === "string" ? e.message : ""))
            .filter(Boolean)
            .join("; ");
          if (inner) return redactSecrets(inner);
        }
      }
      try {
        const serialized = JSON.stringify(arg);
        if (serialized && serialized !== "{}") {
          return redactSecrets(serialized);
        }
      } catch {
        // Fallback to String()
      }
      return redactSecrets(String(arg));
    })
    .join(" ");
}

type LoggerErrorListener = (error: unknown, context?: string) => void;
let loggerErrorListener: LoggerErrorListener | null = null;

export function setLoggerErrorListener(listener: LoggerErrorListener | null): void {
  loggerErrorListener = listener;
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
    if (loggerErrorListener) {
      try {
        loggerErrorListener(error, context);
      } catch {
        // Never break host logging if the error listener throws
      }
    }
  },
};
