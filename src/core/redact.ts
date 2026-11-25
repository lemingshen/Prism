const SECRET_PATTERNS: RegExp[] = [
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  /(Basic\s+)[A-Za-z0-9+/=]{8,}/gi,
  /(sk-[A-Za-z0-9_-]{8,})/g,
  /(AIza[0-9A-Za-z_-]{16,})/g,
  /(gsk_[A-Za-z0-9_-]{12,})/g,
  /(hf_[A-Za-z0-9_-]{12,})/g,
  /(tvly-[A-Za-z0-9_-]{8,})/g,
  /(BSA[A-Za-z0-9_-]{12,})/g,
  /(gh[po]_[A-Za-z0-9]{12,})/g,
  /(github_pat_[A-Za-z0-9_]{16,})/g,
  /(xox[baprs]-[A-Za-z0-9-]{8,})/g,
  /(x-api-key["']?\s*[:=]\s*["']?)([^\s"',}]+)/gi,
  /(x-goog-api-key["']?\s*[:=]\s*["']?)([^\s"',}]+)/gi,
  /(x-subscription-token["']?\s*[:=]\s*["']?)([^\s"',}]+)/gi,
  /(x-auth-token["']?\s*[:=]\s*["']?)([^\s"',}]+)/gi,
  /(x-access-token["']?\s*[:=]\s*["']?)([^\s"',}]+)/gi,
  /(x-secret["']?\s*[:=]\s*["']?)([^\s"',}]+)/gi,
  /(proxy-authorization["']?\s*[:=]\s*["']?)(?!\[REDACTED\])([^\s"',}]+(?:\s+[^\s"',}]+)?)/gi,
  /(authorization["']?\s*[:=]\s*["']?)(?!\[REDACTED\])([^\s"',}]+(?:\s+[^\s"',}]+)?)/gi,
  /((?:set-)?cookie["']?\s*[:=]\s*["']?)([^\r\n"']+)/gi,
  /(api[_-]?key["']?\s*[:=]\s*["']?)([^\s"',}]+)/gi,
  /([?&](?:key|api[_-]?key|token|access_token|auth)=)([^&\s"'<>]+)/gi,
  /(https?:\/\/[^/\s:@"'<>]+:)([^@\s"'<>]+)(@)/gi,
];

const PREFIX_KEEP_REGEX =
  /^(?:Bearer\s+|Basic\s+|x-api-key|x-goog-api-key|x-subscription-token|x-auth-token|x-access-token|x-secret|proxy-authorization|authorization|(?:set-)?cookie|api[_-]?key|[?&](?:key|api[_-]?key|token|access_token|auth)=)/i;

/**
 * Strips embedded HTTP basic-auth credentials (`user:pass@`) and secret-looking query
 * parameters (`?key=...`, `?api_key=...`, `?token=...`) from a URL before persistence or export (`NFR-6`).
 */
export function stripUrlSecrets(rawUrl: string): string {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!trimmed) return trimmed;
  try {
    const u = new URL(trimmed);
    u.username = "";
    u.password = "";
    const secretParamKeys: string[] = [];
    u.searchParams.forEach((_val, key) => {
      if (/^(key|api[_-]?key|token|access_token|auth|secret)$/i.test(key)) {
        secretParamKeys.push(key);
      }
    });
    for (const k of secretParamKeys) {
      u.searchParams.delete(k);
    }
    return u.toString().replace(/\/+$/, "");
  } catch {
    return redactSecrets(trimmed);
  }
}

/**
 * Redacts API keys, bearer/basic tokens, auth headers, cookies, and URL query secrets
 * before any string is written to logs or error banners (`FR-1.2` & `NFR-6`).
 */
export function redactSecrets(input: string): string {
  let output = input;
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, (_match, g1?: string, _g2?: string, g3?: string) => {
      if (g1 && g3 === "@") {
        return `${g1}[REDACTED]@`;
      }
      if (g1 && PREFIX_KEEP_REGEX.test(g1)) {
        return `${g1}[REDACTED]`;
      }
      return "[REDACTED]";
    });
  }
  return output;
}
