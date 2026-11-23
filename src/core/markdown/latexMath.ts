/**
 * Pure TypeScript LaTeX-to-MathML AST compiler for native Gecko (Zotero 7–10) math rendering (FR-3.7).
 * Renders structured MathML VDOM nodes directly (no raw HTML injection -> zero XSS surface)
 * with zero external font files or network dependencies.
 */

export type MathMlNode =
  | { tag: "mi"; text: string; variant?: "normal" | "bold" | "italic" | "double-struck" | "script" | "monospace" }
  | { tag: "mn"; text: string }
  | { tag: "mo"; text: string; stretchy?: boolean; fence?: boolean; lspace?: string; rspace?: string }
  | { tag: "mtext"; text: string }
  | { tag: "mspace"; width: string }
  | { tag: "mrow"; children: MathMlNode[] }
  | { tag: "mfrac"; num: MathMlNode; den: MathMlNode; linethickness?: string }
  | { tag: "msqrt"; child: MathMlNode }
  | { tag: "mroot"; base: MathMlNode; index: MathMlNode }
  | { tag: "msup"; base: MathMlNode; sup: MathMlNode }
  | { tag: "msub"; base: MathMlNode; sub: MathMlNode }
  | { tag: "msubsup"; base: MathMlNode; sub: MathMlNode; sup: MathMlNode }
  | { tag: "mover"; base: MathMlNode; over: MathMlNode; accent?: boolean }
  | { tag: "munder"; base: MathMlNode; under: MathMlNode }
  | { tag: "munderover"; base: MathMlNode; under: MathMlNode; over: MathMlNode }
  | { tag: "mtable"; rows: MathMlNode[][] };

const GREEK_AND_SYMBOLS: Record<string, { ch: string; kind: "mi" | "mo" }> = {
  // Lowercase Greek
  alpha: { ch: "α", kind: "mi" },
  beta: { ch: "β", kind: "mi" },
  gamma: { ch: "γ", kind: "mi" },
  delta: { ch: "δ", kind: "mi" },
  epsilon: { ch: "ϵ", kind: "mi" },
  varepsilon: { ch: "ε", kind: "mi" },
  zeta: { ch: "ζ", kind: "mi" },
  eta: { ch: "η", kind: "mi" },
  theta: { ch: "θ", kind: "mi" },
  vartheta: { ch: "ϑ", kind: "mi" },
  iota: { ch: "ι", kind: "mi" },
  kappa: { ch: "κ", kind: "mi" },
  lambda: { ch: "λ", kind: "mi" },
  mu: { ch: "μ", kind: "mi" },
  nu: { ch: "ν", kind: "mi" },
  xi: { ch: "ξ", kind: "mi" },
  pi: { ch: "π", kind: "mi" },
  varpi: { ch: "ϖ", kind: "mi" },
  rho: { ch: "ρ", kind: "mi" },
  varrho: { ch: "ϱ", kind: "mi" },
  sigma: { ch: "σ", kind: "mi" },
  varsigma: { ch: "ς", kind: "mi" },
  tau: { ch: "τ", kind: "mi" },
  upsilon: { ch: "υ", kind: "mi" },
  phi: { ch: "ϕ", kind: "mi" },
  varphi: { ch: "φ", kind: "mi" },
  chi: { ch: "χ", kind: "mi" },
  psi: { ch: "ψ", kind: "mi" },
  omega: { ch: "ω", kind: "mi" },
  // Uppercase Greek
  Gamma: { ch: "Γ", kind: "mi" },
  Delta: { ch: "Δ", kind: "mi" },
  Theta: { ch: "Θ", kind: "mi" },
  Lambda: { ch: "Λ", kind: "mi" },
  Xi: { ch: "Ξ", kind: "mi" },
  Pi: { ch: "Π", kind: "mi" },
  Sigma: { ch: "Σ", kind: "mi" },
  Upsilon: { ch: "Υ", kind: "mi" },
  Phi: { ch: "Φ", kind: "mi" },
  Psi: { ch: "Ψ", kind: "mi" },
  Omega: { ch: "Ω", kind: "mi" },
  // Constants & special letters
  infty: { ch: "∞", kind: "mi" },
  partial: { ch: "∂", kind: "mo" },
  nabla: { ch: "∇", kind: "mo" },
  ell: { ch: "ℓ", kind: "mi" },
  hbar: { ch: "ℏ", kind: "mi" },
  emptyset: { ch: "∅", kind: "mi" },
  varnothing: { ch: "∅", kind: "mi" },
  Re: { ch: "ℜ", kind: "mi" },
  Im: { ch: "ℑ", kind: "mi" },
  // Big operators
  sum: { ch: "∑", kind: "mo" },
  prod: { ch: "∏", kind: "mo" },
  coprod: { ch: "∐", kind: "mo" },
  int: { ch: "∫", kind: "mo" },
  iint: { ch: "∬", kind: "mo" },
  iiint: { ch: "∭", kind: "mo" },
  oint: { ch: "∮", kind: "mo" },
  bigcup: { ch: "⋃", kind: "mo" },
  bigcap: { ch: "⋂", kind: "mo" },
  bigoplus: { ch: "⨁", kind: "mo" },
  bigotimes: { ch: "⨂", kind: "mo" },
  // Binary & relational operators
  pm: { ch: "±", kind: "mo" },
  mp: { ch: "∓", kind: "mo" },
  times: { ch: "×", kind: "mo" },
  cdot: { ch: "⋅", kind: "mo" },
  div: { ch: "÷", kind: "mo" },
  ast: { ch: "∗", kind: "mo" },
  star: { ch: "⋆", kind: "mo" },
  circ: { ch: "∘", kind: "mo" },
  bullet: { ch: "•", kind: "mo" },
  oplus: { ch: "⊕", kind: "mo" },
  ominus: { ch: "⊖", kind: "mo" },
  otimes: { ch: "⊗", kind: "mo" },
  odot: { ch: "⊙", kind: "mo" },
  leq: { ch: "≤", kind: "mo" },
  le: { ch: "≤", kind: "mo" },
  geq: { ch: "≥", kind: "mo" },
  ge: { ch: "≥", kind: "mo" },
  neq: { ch: "≠", kind: "mo" },
  ne: { ch: "≠", kind: "mo" },
  approx: { ch: "≈", kind: "mo" },
  equiv: { ch: "≡", kind: "mo" },
  sim: { ch: "∼", kind: "mo" },
  simeq: { ch: "≃", kind: "mo" },
  cong: { ch: "≅", kind: "mo" },
  propto: { ch: "∝", kind: "mo" },
  ll: { ch: "≪", kind: "mo" },
  gg: { ch: "≫", kind: "mo" },
  in: { ch: "∈", kind: "mo" },
  notin: { ch: "∉", kind: "mo" },
  ni: { ch: "∋", kind: "mo" },
  subset: { ch: "⊂", kind: "mo" },
  subseteq: { ch: "⊆", kind: "mo" },
  supset: { ch: "⊃", kind: "mo" },
  supseteq: { ch: "⊇", kind: "mo" },
  cup: { ch: "∪", kind: "mo" },
  cap: { ch: "∩", kind: "mo" },
  setminus: { ch: "∖", kind: "mo" },
  forall: { ch: "∀", kind: "mo" },
  exists: { ch: "∃", kind: "mo" },
  neg: { ch: "¬", kind: "mo" },
  land: { ch: "∧", kind: "mo" },
  lor: { ch: "∨", kind: "mo" },
  wedge: { ch: "∧", kind: "mo" },
  vee: { ch: "∨", kind: "mo" },
  perp: { ch: "⊥", kind: "mo" },
  parallel: { ch: "∥", kind: "mo" },
  mid: { ch: "∣", kind: "mo" },
  top: { ch: "⊤", kind: "mi" },
  bot: { ch: "⊥", kind: "mi" },
  // Arrows
  to: { ch: "→", kind: "mo" },
  rightarrow: { ch: "→", kind: "mo" },
  leftarrow: { ch: "←", kind: "mo" },
  leftrightarrow: { ch: "↔", kind: "mo" },
  Rightarrow: { ch: "⇒", kind: "mo" },
  Leftarrow: { ch: "⇐", kind: "mo" },
  Leftrightarrow: { ch: "⇔", kind: "mo" },
  implies: { ch: "⟹", kind: "mo" },
  iff: { ch: "⟺", kind: "mo" },
  mapsto: { ch: "↦", kind: "mo" },
  uparrow: { ch: "↑", kind: "mo" },
  downarrow: { ch: "↓", kind: "mo" },
  // Dots & delimiters
  dots: { ch: "…", kind: "mo" },
  ldots: { ch: "…", kind: "mo" },
  cdots: { ch: "⋯", kind: "mo" },
  vdots: { ch: "⋮", kind: "mo" },
  ddots: { ch: "⋱", kind: "mo" },
  langle: { ch: "⟨", kind: "mo" },
  rangle: { ch: "⟩", kind: "mo" },
  lceil: { ch: "⌈", kind: "mo" },
  rceil: { ch: "⌉", kind: "mo" },
  lfloor: { ch: "⌊", kind: "mo" },
  rfloor: { ch: "⌋", kind: "mo" },
  Vert: { ch: "‖", kind: "mo" },
  "|": { ch: "‖", kind: "mo" },
  "{": { ch: "{", kind: "mo" },
  "}": { ch: "}", kind: "mo" },
  "%": { ch: "%", kind: "mo" },
  _: { ch: "_", kind: "mo" },
  "&": { ch: "&", kind: "mo" },
  "#": { ch: "#", kind: "mo" },
};

const NAMED_FUNCTIONS = new Set([
  "sin",
  "cos",
  "tan",
  "cot",
  "sec",
  "csc",
  "arcsin",
  "arccos",
  "arctan",
  "sinh",
  "cosh",
  "tanh",
  "log",
  "ln",
  "exp",
  "lim",
  "limsup",
  "liminf",
  "max",
  "min",
  "sup",
  "inf",
  "arg",
  "argmax",
  "argmin",
  "det",
  "dim",
  "gcd",
  "hom",
  "ker",
  "Pr",
  "deg",
  "softmax",
  "ReLU",
  "tr",
]);

const UNDEROVER_OPERATORS = new Set([
  "∑",
  "∏",
  "∐",
  "⋃",
  "⋂",
  "⨁",
  "⨂",
  "lim",
  "max",
  "min",
  "sup",
  "inf",
  "argmax",
  "argmin",
]);

const ACCENT_MAP: Record<string, string> = {
  hat: "^",
  widehat: "^",
  bar: "¯",
  overline: "¯",
  tilde: "~",
  widetilde: "~",
  vec: "→",
  dot: "˙",
  ddot: "¨",
  check: "ˇ",
  breve: "˘",
};

const DOUBLE_STRUCK: Record<string, string> = {
  A: "𝔸",
  B: "𝔹",
  C: "ℂ",
  D: "𝔻",
  E: "𝔼",
  F: "𝔽",
  G: "𝔾",
  H: "ℍ",
  I: "𝕀",
  J: "𝕁",
  K: "𝕂",
  L: "𝕃",
  M: "𝕄",
  N: "ℕ",
  O: "𝕆",
  P: "ℙ",
  Q: "ℚ",
  R: "ℝ",
  S: "𝕊",
  T: "𝕋",
  U: "𝕌",
  V: "𝕍",
  W: "𝕎",
  X: "𝕏",
  Y: "𝕐",
  Z: "ℤ",
  "1": "𝟙",
};

const CALLIGRAPHIC: Record<string, string> = {
  A: "𝒜",
  B: "ℬ",
  C: "𝒞",
  D: "𝒟",
  E: "ℰ",
  F: "ℱ",
  G: "𝒢",
  H: "ℋ",
  I: "ℐ",
  J: "𝒥",
  K: "𝒦",
  L: "ℒ",
  M: "ℳ",
  N: "𝒩",
  O: "𝒪",
  P: "𝒫",
  Q: "𝒬",
  R: "ℛ",
  S: "𝒮",
  T: "𝒯",
  U: "𝒰",
  V: "𝒱",
  W: "𝒲",
  X: "𝒳",
  Y: "𝒴",
  Z: "𝒵",
};

class LatexParser {
  private pos = 0;

  constructor(private readonly src: string) {}

  private peek(): string {
    return this.src[this.pos] ?? "";
  }

  private eof(): boolean {
    return this.pos >= this.src.length;
  }

  private skipSpaces(): void {
    while (!this.eof() && /\s/.test(this.src[this.pos]!)) {
      this.pos += 1;
    }
  }

  public parseExpression(stopTokens: Set<string> = new Set()): MathMlNode[] {
    const out: MathMlNode[] = [];
    while (!this.eof()) {
      this.skipSpaces();
      if (this.eof()) break;

      const ch = this.peek();
      if (stopTokens.has(ch)) {
        break;
      }
      if (ch === "\\" && stopTokens.has("\\\\") && this.src.startsWith("\\\\", this.pos)) {
        break;
      }
      if (ch === "\\" && stopTokens.has("\\end") && this.src.startsWith("\\end", this.pos)) {
        break;
      }
      if (ch === "\\" && stopTokens.has("\\right") && this.src.startsWith("\\right", this.pos)) {
        break;
      }

      const atom = this.parseAtomWithScripts();
      if (atom) {
        out.push(atom);
      }
    }
    return out;
  }

  private parseAtomWithScripts(): MathMlNode | null {
    const base = this.parseAtom();
    if (!base) return null;

    let sub: MathMlNode | null = null;
    let sup: MathMlNode | null = null;

    // Handle prime shorthand `x'`, `x''`
    let primes = "";
    while (!this.eof() && this.peek() === "'") {
      primes += "′";
      this.pos += 1;
    }
    if (primes) {
      sup = { tag: "mo", text: primes };
    }

    while (!this.eof()) {
      this.skipSpaces();
      const ch = this.peek();
      if (ch === "_" && !sub) {
        this.pos += 1;
        sub = this.parseRequiredArg();
      } else if (ch === "^" && !sup) {
        this.pos += 1;
        sup = this.parseRequiredArg();
      } else {
        break;
      }
    }

    if (!sub && !sup) {
      return base;
    }

    const useUnderOver =
      (base.tag === "mo" || base.tag === "mi") && UNDEROVER_OPERATORS.has(base.text);

    if (sub && sup) {
      return useUnderOver
        ? { tag: "munderover", base, under: sub, over: sup }
        : { tag: "msubsup", base, sub, sup };
    }
    if (sub) {
      return useUnderOver
        ? { tag: "munder", base, under: sub }
        : { tag: "msub", base, sub };
    }
    return useUnderOver
      ? { tag: "mover", base, over: sup! }
      : { tag: "msup", base, sup: sup! };
  }

  private parseRequiredArg(): MathMlNode {
    this.skipSpaces();
    if (this.eof()) {
      return { tag: "mrow", children: [] };
    }
    if (this.peek() === "{") {
      this.pos += 1;
      const children = this.parseExpression(new Set(["}"]));
      if (this.peek() === "}") {
        this.pos += 1;
      }
      return children.length === 1 ? children[0]! : { tag: "mrow", children };
    }
    return this.parseAtom() ?? { tag: "mrow", children: [] };
  }

  private parseOptionalBracketArg(): MathMlNode | null {
    this.skipSpaces();
    if (this.peek() !== "[") return null;
    this.pos += 1;
    const children = this.parseExpression(new Set(["]"]));
    if (this.peek() === "]") {
      this.pos += 1;
    }
    return children.length === 1 ? children[0]! : { tag: "mrow", children };
  }

  private parseRawBraceString(): string {
    this.skipSpaces();
    if (this.peek() !== "{") return "";
    this.pos += 1;
    let depth = 1;
    const start = this.pos;
    while (!this.eof() && depth > 0) {
      const ch = this.src[this.pos]!;
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
      if (depth > 0) this.pos += 1;
    }
    const text = this.src.slice(start, this.pos);
    if (this.peek() === "}") this.pos += 1;
    return text;
  }

  private readDelimiter(): string {
    this.skipSpaces();
    const ch = this.peek();
    if (ch === ".") {
      this.pos += 1;
      return "";
    }
    if (ch === "\\") {
      this.pos += 1;
      const cmd = this.readCommandName();
      return GREEK_AND_SYMBOLS[cmd]?.ch ?? cmd;
    }
    this.pos += 1;
    return ch;
  }

  private readCommandName(): string {
    if (this.eof()) return "";
    const first = this.src[this.pos]!;
    if (!/[a-zA-Z]/.test(first)) {
      this.pos += 1;
      return first;
    }
    const start = this.pos;
    while (!this.eof() && /[a-zA-Z]/.test(this.src[this.pos]!)) {
      this.pos += 1;
    }
    return this.src.slice(start, this.pos);
  }

  private parseAtom(): MathMlNode | null {
    this.skipSpaces();
    if (this.eof()) return null;

    const ch = this.peek();

    if (ch === "{") {
      this.pos += 1;
      const children = this.parseExpression(new Set(["}"]));
      if (this.peek() === "}") this.pos += 1;
      return children.length === 1 ? children[0]! : { tag: "mrow", children };
    }

    if (ch === "}") {
      this.pos += 1;
      return null;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      const start = this.pos;
      while (!this.eof() && /[0-9.]/.test(this.src[this.pos]!)) {
        this.pos += 1;
      }
      return { tag: "mn", text: this.src.slice(start, this.pos) };
    }

    // Single Latin variable
    if (/[a-zA-Z]/.test(ch)) {
      this.pos += 1;
      return { tag: "mi", text: ch };
    }

    // Backslash commands
    if (ch === "\\") {
      this.pos += 1;
      const cmd = this.readCommandName();
      return this.handleCommand(cmd);
    }

    // Ordinary operator / punctuation
    this.pos += 1;
    if (ch === "-") {
      return { tag: "mo", text: "−" };
    }
    return { tag: "mo", text: ch };
  }

  private handleCommand(cmd: string): MathMlNode | null {
    if (!cmd) return null;

    // Spacing commands
    if (cmd === "," || cmd === ":") return { tag: "mspace", width: "0.18em" };
    if (cmd === ";") return { tag: "mspace", width: "0.28em" };
    if (cmd === "!") return { tag: "mspace", width: "-0.12em" };
    if (cmd === " ") return { tag: "mspace", width: "0.25em" };
    if (cmd === "quad") return { tag: "mspace", width: "1em" };
    if (cmd === "qquad") return { tag: "mspace", width: "2em" };
    if (cmd === "displaystyle" || cmd === "textstyle" || cmd === "limits" || cmd === "nolimits") {
      return null;
    }

    if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
      const num = this.parseRequiredArg();
      const den = this.parseRequiredArg();
      return { tag: "mfrac", num, den };
    }

    if (cmd === "binom" || cmd === "dbinom" || cmd === "tbinom") {
      const num = this.parseRequiredArg();
      const den = this.parseRequiredArg();
      return {
        tag: "mrow",
        children: [
          { tag: "mo", text: "(", stretchy: true, fence: true },
          { tag: "mfrac", num, den, linethickness: "0" },
          { tag: "mo", text: ")", stretchy: true, fence: true },
        ],
      };
    }

    if (cmd === "sqrt") {
      const index = this.parseOptionalBracketArg();
      const base = this.parseRequiredArg();
      return index ? { tag: "mroot", base, index } : { tag: "msqrt", child: base };
    }

    if (cmd in ACCENT_MAP) {
      const base = this.parseRequiredArg();
      return {
        tag: "mover",
        base,
        over: { tag: "mo", text: ACCENT_MAP[cmd]!, stretchy: true },
        accent: true,
      };
    }

    if (cmd === "underline") {
      const base = this.parseRequiredArg();
      return {
        tag: "munder",
        base,
        under: { tag: "mo", text: "_", stretchy: true },
      };
    }

    if (cmd === "overset") {
      const over = this.parseRequiredArg();
      const base = this.parseRequiredArg();
      return { tag: "mover", base, over };
    }

    if (cmd === "underset") {
      const under = this.parseRequiredArg();
      const base = this.parseRequiredArg();
      return { tag: "munder", base, under };
    }

    if (cmd === "text" || cmd === "textrm" || cmd === "mbox" || cmd === "operatorname") {
      const raw = this.parseRawBraceString();
      return cmd === "operatorname"
        ? { tag: "mi", text: raw, variant: "normal" }
        : { tag: "mtext", text: raw };
    }

    if (cmd === "mathrm" || cmd === "rm") {
      const raw = this.parseRawBraceString();
      return { tag: "mi", text: raw, variant: "normal" };
    }

    if (cmd === "mathbf" || cmd === "boldsymbol" || cmd === "bm") {
      const raw = this.parseRawBraceString();
      if (raw) {
        return { tag: "mi", text: raw, variant: "bold" };
      }
      return this.parseRequiredArg();
    }

    if (cmd === "mathtt" || cmd === "texttt") {
      const raw = this.parseRawBraceString();
      return { tag: "mi", text: raw, variant: "monospace" };
    }

    if (cmd === "mathbb") {
      const raw = this.parseRawBraceString();
      const mapped = Array.from(raw)
        .map((c) => DOUBLE_STRUCK[c] ?? c)
        .join("");
      return { tag: "mi", text: mapped, variant: "normal" };
    }

    if (cmd === "mathcal") {
      const raw = this.parseRawBraceString();
      const mapped = Array.from(raw)
        .map((c) => CALLIGRAPHIC[c] ?? c)
        .join("");
      return { tag: "mi", text: mapped, variant: "normal" };
    }

    if (cmd === "left") {
      const openDelim = this.readDelimiter();
      const inner = this.parseExpression(new Set(["\\right"]));
      let closeDelim = "";
      if (this.src.startsWith("\\right", this.pos)) {
        this.pos += "\\right".length;
        closeDelim = this.readDelimiter();
      }
      const children: MathMlNode[] = [];
      if (openDelim) {
        children.push({ tag: "mo", text: openDelim, stretchy: true, fence: true });
      }
      children.push(...inner);
      if (closeDelim) {
        children.push({ tag: "mo", text: closeDelim, stretchy: true, fence: true });
      }
      return { tag: "mrow", children };
    }

    if (cmd === "begin") {
      return this.parseEnvironment();
    }

    if (NAMED_FUNCTIONS.has(cmd)) {
      return { tag: "mi", text: cmd, variant: "normal" };
    }

    const sym = GREEK_AND_SYMBOLS[cmd];
    if (sym) {
      return sym.kind === "mi" ? { tag: "mi", text: sym.ch } : { tag: "mo", text: sym.ch };
    }

    return { tag: "mtext", text: cmd };
  }

  private parseEnvironment(): MathMlNode {
    const envName = this.parseRawBraceString().trim();
    const rows: MathMlNode[][] = [];
    let currentRow: MathMlNode[] = [];

    while (!this.eof()) {
      const cell = this.parseExpression(new Set(["&", "\\\\", "\\end"]));
      currentRow.push(cell.length === 1 ? cell[0]! : { tag: "mrow", children: cell });

      this.skipSpaces();
      if (this.peek() === "&") {
        this.pos += 1;
        continue;
      }
      if (this.src.startsWith("\\\\", this.pos)) {
        this.pos += 2;
        // Skip optional line spacing `[4pt]`
        this.parseOptionalBracketArg();
        rows.push(currentRow);
        currentRow = [];
        continue;
      }
      if (this.src.startsWith("\\end", this.pos)) {
        this.pos += "\\end".length;
        this.parseRawBraceString();
        break;
      }
      break;
    }

    if (currentRow.length > 0) {
      rows.push(currentRow);
    }

    const table: MathMlNode = { tag: "mtable", rows };

    const fencePairs: Record<string, [string, string]> = {
      pmatrix: ["(", ")"],
      bmatrix: ["[", "]"],
      Bmatrix: ["{", "}"],
      vmatrix: ["|", "|"],
      Vmatrix: ["‖", "‖"],
      cases: ["{", ""],
    };

    const fences = fencePairs[envName];
    if (!fences) {
      return table;
    }
    const children: MathMlNode[] = [];
    if (fences[0]) {
      children.push({ tag: "mo", text: fences[0], stretchy: true, fence: true });
    }
    children.push(table);
    if (fences[1]) {
      children.push({ tag: "mo", text: fences[1], stretchy: true, fence: true });
    }
    return { tag: "mrow", children };
  }
}

/**
 * Compiles a LaTeX math string into a pure MathML VDOM tree ready for native Gecko rendering.
 */
export function parseLatexToMathMl(latex: string): MathMlNode[] {
  const parser = new LatexParser(latex.trim());
  return parser.parseExpression();
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function serializeMathMlNode(node: MathMlNode): string {
  switch (node.tag) {
    case "mi": {
      const attr = node.variant ? ` mathvariant="${node.variant}"` : "";
      return `<mi${attr}>${escapeXml(node.text)}</mi>`;
    }
    case "mn":
      return `<mn>${escapeXml(node.text)}</mn>`;
    case "mo": {
      const attrs = [
        node.stretchy ? 'stretchy="true"' : "",
        node.fence ? 'fence="true"' : "",
        node.lspace ? `lspace="${escapeXml(node.lspace)}"` : "",
        node.rspace ? `rspace="${escapeXml(node.rspace)}"` : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `<mo${attrs ? ` ${attrs}` : ""}>${escapeXml(node.text)}</mo>`;
    }
    case "mtext":
      return `<mtext>${escapeXml(node.text)}</mtext>`;
    case "mspace":
      return `<mspace width="${escapeXml(node.width)}" />`;
    case "mrow":
      return `<mrow>${node.children.map(serializeMathMlNode).join("")}</mrow>`;
    case "mfrac": {
      const attr = node.linethickness ? ` linethickness="${escapeXml(node.linethickness)}"` : "";
      return `<mfrac${attr}>${serializeMathMlNode(node.num)}${serializeMathMlNode(node.den)}</mfrac>`;
    }
    case "msqrt":
      return `<msqrt>${serializeMathMlNode(node.child)}</msqrt>`;
    case "mroot":
      return `<mroot>${serializeMathMlNode(node.base)}${serializeMathMlNode(node.index)}</mroot>`;
    case "msup":
      return `<msup>${serializeMathMlNode(node.base)}${serializeMathMlNode(node.sup)}</msup>`;
    case "msub":
      return `<msub>${serializeMathMlNode(node.base)}${serializeMathMlNode(node.sub)}</msub>`;
    case "msubsup":
      return `<msubsup>${serializeMathMlNode(node.base)}${serializeMathMlNode(node.sub)}${serializeMathMlNode(node.sup)}</msubsup>`;
    case "mover": {
      const attr = node.accent ? ' accent="true"' : "";
      return `<mover${attr}>${serializeMathMlNode(node.base)}${serializeMathMlNode(node.over)}</mover>`;
    }
    case "munder":
      return `<munder>${serializeMathMlNode(node.base)}${serializeMathMlNode(node.under)}</munder>`;
    case "munderover":
      return `<munderover>${serializeMathMlNode(node.base)}${serializeMathMlNode(node.under)}${serializeMathMlNode(node.over)}</munderover>`;
    case "mtable":
      return `<mtable>${node.rows
        .map((row) => `<mtr>${row.map((cell) => `<mtd>${serializeMathMlNode(cell)}</mtd>`).join("")}</mtr>`)
        .join("")}</mtable>`;
  }
}

/**
 * Compiles LaTeX directly into strictly escaped native `<math>` MathML markup for Gecko.
 */
export function renderLatexToMathMlHtml(latex: string, display: "inline" | "block"): string {
  const trimmed = latex.trim();
  if (!trimmed) {
    return `<code class="prism-inline-code">\\;</code>`;
  }
  try {
    const nodes = parseLatexToMathMl(trimmed);
    const inner = nodes.map(serializeMathMlNode).join("");
    return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display}"><mrow>${inner}</mrow></math>`;
  } catch {
    return `<code>${escapeXml(trimmed)}</code>`;
  }
}
