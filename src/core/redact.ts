const SECRET_PATTERNS: RegExp[] = [
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  /(sk-[A-Za-z0-9_-]{8,})/g,
  /(AIza[0-9A-Za-z_-]{16,})/g,
  /(gsk_[A-Za-z0-9_-]{12,})/g,
  /(hf_[A-Za-z0-9_-]{12,})/g,
  /(tvly-[A-Za-z0-9_-]{8,})/g,
  /(BSA[A-Za-z0-9_-]{12,})/g,
  /(x-api-key["']?\s*[:=]\s*["']?)([^\s"',}]+)/gi,
  /(x-goog-api-key["']?\s*[:=]\s*["']?)([^\s"',}]+)/gi,
  /(x-subscription-token["']?\s*[:=]\s*["']?)([^\s"',}]+)/gi,
  /(authorization["']?\s*[:=]\s*["']?)(?!\[REDACTED\])([^\s"',}]+(?:\s+[^\s"',}]+)?)/gi,
  /(api[_-]?key["']?\s*[:=]\s*["']?)([^\s"',}]+)/gi,
];

/**
 * Redacts API keys and bearer tokens before any string is written to logs.
 * Satisfies FR-1.2: never write API keys into plaintext debug logs.
 */
export function redactSecrets(input: string): string {
  let output = input;
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, (_match, prefix?: string) => {
      if (
        prefix &&
        /^(Bearer\s+|x-api-key|x-goog-api-key|x-subscription-token|authorization|api[_-]?key)/i.test(
          prefix,
        )
      ) {
        return `${prefix}[REDACTED]`;
      }
      return "[REDACTED]";
    });
  }
  return output;
}
