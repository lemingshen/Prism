/**
 * Zero-dependency syntax highlighter tokenizer for fenced code blocks (FR-3.7).
 * Emits typed token spans so Preact renders safely with zero raw HTML string injection.
 */

export type SyntaxTokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "type"
  | "fn"
  | "operator";

export interface SyntaxToken {
  kind: SyntaxTokenKind;
  value: string;
}

const COMMON_KEYWORDS = new Set([
  "if",
  "else",
  "elif",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "break",
  "continue",
  "return",
  "try",
  "catch",
  "except",
  "finally",
  "throw",
  "raise",
  "import",
  "from",
  "export",
  "default",
  "as",
  "def",
  "class",
  "struct",
  "enum",
  "interface",
  "type",
  "function",
  "const",
  "let",
  "var",
  "async",
  "await",
  "yield",
  "new",
  "this",
  "self",
  "super",
  "in",
  "of",
  "and",
  "or",
  "not",
  "is",
  "with",
  "lambda",
  "pass",
  "true",
  "false",
  "null",
  "None",
  "True",
  "False",
  "undefined",
  "public",
  "private",
  "protected",
  "readonly",
  "static",
  "fn",
  "pub",
  "mut",
  "impl",
  "match",
  "use",
  "SELECT",
  "FROM",
  "WHERE",
  "JOIN",
  "GROUP",
  "ORDER",
  "BY",
  "LIMIT",
  "INSERT",
  "UPDATE",
  "DELETE",
  "CREATE",
  "TABLE",
]);

const BUILTIN_TYPES = new Set([
  "int",
  "float",
  "str",
  "bool",
  "list",
  "dict",
  "tuple",
  "set",
  "bytes",
  "string",
  "number",
  "boolean",
  "void",
  "any",
  "unknown",
  "never",
  "Promise",
  "Array",
  "Record",
  "Map",
  "Set",
  "Tensor",
  "nn",
  "torch",
  "np",
  "numpy",
  "Vec",
  "Option",
  "Result",
  "String",
  "usize",
  "i32",
  "f32",
  "f64",
]);

function normalizeLang(lang: string): string {
  const lower = lang.trim().toLowerCase();
  if (lower === "py") return "python";
  if (lower === "js" || lower === "jsx" || lower === "ts" || lower === "tsx") return "js";
  if (lower === "sh" || lower === "zsh" || lower === "shell") return "bash";
  if (lower === "tex") return "latex";
  return lower;
}

export function tokenizeCodeLine(line: string, rawLang = ""): SyntaxToken[] {
  const lang = normalizeLang(rawLang);
  const tokens: SyntaxToken[] = [];
  let i = 0;

  const push = (kind: SyntaxTokenKind, value: string) => {
    if (!value) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) {
      prev.value += value;
    } else {
      tokens.push({ kind, value });
    }
  };

  while (i < line.length) {
    const ch = line[i]!;
    const rest = line.slice(i);

    // Line comments
    if (
      (lang === "python" || lang === "bash" || lang === "yaml") &&
      ch === "#"
    ) {
      push("comment", rest);
      break;
    }
    if (lang === "latex" && ch === "%") {
      push("comment", rest);
      break;
    }
    if (rest.startsWith("//") || (lang === "sql" && rest.startsWith("--"))) {
      push("comment", rest);
      break;
    }
    if (rest.startsWith("/*")) {
      const end = rest.indexOf("*/", 2);
      const slice = end === -1 ? rest : rest.slice(0, end + 2);
      push("comment", slice);
      i += slice.length;
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\" && j + 1 < line.length) {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      push("string", line.slice(i, j));
      i = j;
      continue;
    }

    // LaTeX commands
    if (lang === "latex" && ch === "\\") {
      const match = rest.match(/^\\[a-zA-Z]+/);
      if (match) {
        push("keyword", match[0]);
        i += match[0].length;
        continue;
      }
    }

    // Decorators / annotations
    if (ch === "@" && /[a-zA-Z_]/.test(line[i + 1] ?? "")) {
      const match = rest.match(/^@[a-zA-Z0-9_.]+/);
      if (match) {
        push("fn", match[0]);
        i += match[0].length;
        continue;
      }
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_$]/.test(line[i - 1]!))) {
      const match = rest.match(/^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/);
      if (match) {
        push("number", match[0]);
        i += match[0].length;
        continue;
      }
    }

    // Identifiers, keywords, types, function calls
    if (/[a-zA-Z_$]/.test(ch)) {
      const match = rest.match(/^[a-zA-Z_$][a-zA-Z0-9_$]*/);
      if (match) {
        const word = match[0];
        const nextChar = line[i + word.length];
        if (COMMON_KEYWORDS.has(word) || (lang === "sql" && COMMON_KEYWORDS.has(word.toUpperCase()))) {
          push("keyword", word);
        } else if (BUILTIN_TYPES.has(word)) {
          push("type", word);
        } else if (nextChar === "(") {
          push("fn", word);
        } else {
          push("plain", word);
        }
        i += word.length;
        continue;
      }
    }

    // Operators
    if (/[=<>!+\-*/%&|^~?:]/.test(ch)) {
      push("operator", ch);
      i += 1;
      continue;
    }

    push("plain", ch);
    i += 1;
  }

  return tokens;
}
