/**
 * Kandl Script — 100% CSP-Safe, Zero-Eval, Zero-`new Function` JS-Subset Interpreter.
 *
 * Lexes, parses, and evaluates idiomatic Kandl Script / JavaScript indicator code
 * purely in TypeScript with:
 *   - Exact 1-based line tracking on all tokens, AST nodes, syntax & runtime errors
 *   - Lexically-scoped closures (`function` declarations/expressions + arrow functions)
 *     returning native JS callables so `Array.prototype.map/filter/reduce/sort` work seamlessly
 *   - Destructuring (object/array, defaults, nested, rest) & spread
 *   - Optional chaining (`?.`), nullish coalescing (`??`), short-circuiting `&&`/`||`
 *   - Runtime prototype-chain guard (`__proto__`, `constructor`, `prototype`)
 *   - Strict execution step counter (`MAX_STEPS = 250_000`) & recursion depth guard
 */

export const MAX_STEPS = 250_000;
const MAX_CALL_DEPTH = 200;
const MAX_ARRAY_ALLOC = 200_000;
/** Source-size cap: lexing/parsing is O(n) but unbounded input is a DoS vector. */
export const MAX_SOURCE_LENGTH = 100_000;
/** String cap: step budget alone does not bound `s += s` doubling or repeat(). */
export const MAX_STRING_LENGTH = 100_000;

const BLOCKED_PROPERTIES = new Set<string>([
  "__proto__",
  "constructor",
  "prototype",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

function assertStringWithinCap(value: unknown, line: number): void {
  if (typeof value === "string" && value.length > MAX_STRING_LENGTH) {
    throw new ScriptError(
      `String length limit exceeded (${MAX_STRING_LENGTH} chars)`,
      line,
      "runtime",
    );
  }
}

function assertArrayWithinCap(value: unknown, line: number): void {
  if (Array.isArray(value) && value.length > MAX_ARRAY_ALLOC) {
    throw new ScriptError(
      `Array length limit exceeded (${MAX_ARRAY_ALLOC} items)`,
      line,
      "runtime",
    );
  }
}

export class ScriptError extends Error {
  readonly line: number;
  readonly kind: "syntax" | "runtime";

  constructor(message: string, line: number, kind: "syntax" | "runtime") {
    super(message);
    this.name = "ScriptError";
    this.line = line;
    this.kind = kind;
  }
}

class ThrownValue {
  readonly value: unknown;
  readonly line: number;

  constructor(value: unknown, line: number) {
    this.value = value;
    this.line = line;
  }
}

// ── Lexer ────────────────────────────────────────────────────────────────────

type TokenKind =
  | "Number"
  | "String"
  | "TemplateNoSub"
  | "TemplateHead"
  | "TemplateMiddle"
  | "TemplateTail"
  | "Identifier"
  | "Keyword"
  | "Punct"
  | "EOF";

interface Token {
  readonly kind: TokenKind;
  readonly value: string;
  readonly line: number;
}

const KEYWORDS = new Set<string>([
  "const",
  "let",
  "var",
  "if",
  "else",
  "for",
  "while",
  "do",
  "break",
  "continue",
  "return",
  "function",
  "true",
  "false",
  "null",
  "typeof",
  "void",
  "new",
  "throw",
  "try",
  "catch",
  "finally",
  "in",
  "instanceof",
  "switch",
  "case",
  "default",
]);

const THREE_CHAR_PUNCTS = new Set<string>([
  "===",
  "!==",
  "...",
  "**=",
  "&&=",
  "||=",
  "??=",
  ">>>",
  "<<=",
  ">>=",
]);

const TWO_CHAR_PUNCTS = new Set<string>([
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "=>",
  "++",
  "--",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**",
  "?.",
  "<<",
  ">>",
]);

const ONE_CHAR_PUNCTS = new Set<string>([
  "+",
  "-",
  "*",
  "/",
  "%",
  "=",
  "<",
  ">",
  "!",
  "~",
  "&",
  "|",
  "^",
  "?",
  ":",
  ",",
  ";",
  ".",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
]);

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    ch === "_" ||
    ch === "$"
  );
}

function isIdentPart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return isIdentStart(ch) || (code >= 48 && code <= 57);
}

function isDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 48 && code <= 57;
}

function isHexDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

function lex(source: string): Token[] {
  const tokens: Token[] = [];
  const len = source.length;
  let i = 0;
  let line = 1;
  // Tracks brace depth inside `${ ... }` template interpolations.
  const templateBraceStack: number[] = [];

  const readEscape = (startLine: number): string => {
    if (i >= len) {
      throw new ScriptError("Unterminated escape sequence.", startLine, "syntax");
    }
    const esc = source[i++]!;
    switch (esc) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "v":
        return "\v";
      case "0":
        return "\0";
      case "\\":
        return "\\";
      case "'":
        return "'";
      case '"':
        return '"';
      case "`":
        return "`";
      case "$":
        return "$";
      case "\n":
        line++;
        return "";
      case "\r":
        if (i < len && source[i] === "\n") i++;
        line++;
        return "";
      case "x": {
        const hex = source.slice(i, i + 2);
        if (hex.length < 2 || !/^[0-9a-fA-F]{2}$/.test(hex)) {
          throw new ScriptError("Invalid hex escape sequence.", line, "syntax");
        }
        i += 2;
        return String.fromCharCode(parseInt(hex, 16));
      }
      case "u": {
        if (source[i] === "{") {
          i++;
          const start = i;
          while (i < len && source[i] !== "}") i++;
          if (i >= len) {
            throw new ScriptError("Unterminated unicode escape sequence.", line, "syntax");
          }
          const hex = source.slice(start, i);
          i++;
          if (!/^[0-9a-fA-F]+$/.test(hex)) {
            throw new ScriptError("Invalid unicode escape sequence.", line, "syntax");
          }
          const cp = parseInt(hex, 16);
          if (cp > 0x10ffff) {
            throw new ScriptError("Unicode code point out of range.", line, "syntax");
          }
          return String.fromCodePoint(cp);
        }
        const hex = source.slice(i, i + 4);
        if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) {
          throw new ScriptError("Invalid unicode escape sequence.", line, "syntax");
        }
        i += 4;
        return String.fromCharCode(parseInt(hex, 16));
      }
      default:
        return esc;
    }
  };

  const readTemplateChunk = (isStart: boolean, tokenLine: number): Token => {
    let out = "";
    while (i < len) {
      const ch = source[i]!;
      if (ch === "`") {
        i++;
        return {
          kind: isStart ? "TemplateNoSub" : "TemplateTail",
          value: out,
          line: tokenLine,
        };
      }
      if (ch === "$" && i + 1 < len && source[i + 1] === "{") {
        i += 2;
        templateBraceStack.push(0);
        return {
          kind: isStart ? "TemplateHead" : "TemplateMiddle",
          value: out,
          line: tokenLine,
        };
      }
      if (ch === "\\") {
        i++;
        out += readEscape(tokenLine);
        continue;
      }
      if (ch === "\r") {
        i++;
        if (i < len && source[i] === "\n") i++;
        line++;
        out += "\n";
        continue;
      }
      if (ch === "\n") {
        line++;
      }
      out += ch;
      i++;
    }
    throw new ScriptError("Unterminated template literal.", tokenLine, "syntax");
  };

  while (i < len) {
    const ch = source[i]!;

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\f" || ch === "\v" || ch === "\u00a0") {
      i++;
      continue;
    }
    if (ch === "\r") {
      i++;
      if (i < len && source[i] === "\n") i++;
      line++;
      continue;
    }
    if (ch === "\n") {
      i++;
      line++;
      continue;
    }

    // Comments
    if (ch === "/" && i + 1 < len && source[i + 1] === "/") {
      i += 2;
      while (i < len && source[i] !== "\n" && source[i] !== "\r") i++;
      continue;
    }
    if (ch === "/" && i + 1 < len && source[i + 1] === "*") {
      const commentLine = line;
      i += 2;
      let closed = false;
      while (i < len) {
        if (source[i] === "*" && i + 1 < len && source[i + 1] === "/") {
          i += 2;
          closed = true;
          break;
        }
        if (source[i] === "\n") {
          line++;
        } else if (source[i] === "\r") {
          if (i + 1 < len && source[i + 1] === "\n") i++;
          line++;
        }
        i++;
      }
      if (!closed) {
        throw new ScriptError("Unterminated block comment.", commentLine, "syntax");
      }
      continue;
    }

    const tokenLine = line;

    // Template literal start
    if (ch === "`") {
      i++;
      tokens.push(readTemplateChunk(true, tokenLine));
      continue;
    }

    // Track braces when inside a `${ ... }` template expression
    if (ch === "{" && templateBraceStack.length > 0) {
      const top = templateBraceStack.length - 1;
      templateBraceStack[top] = templateBraceStack[top]! + 1;
      tokens.push({ kind: "Punct", value: "{", line: tokenLine });
      i++;
      continue;
    }
    if (ch === "}" && templateBraceStack.length > 0) {
      const depth = templateBraceStack[templateBraceStack.length - 1]!;
      if (depth === 0) {
        templateBraceStack.pop();
        i++; // consume closing `}` of `${...}`
        tokens.push(readTemplateChunk(false, tokenLine));
        continue;
      }
      templateBraceStack[templateBraceStack.length - 1] = depth - 1;
      tokens.push({ kind: "Punct", value: "}", line: tokenLine });
      i++;
      continue;
    }

    // Strings
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      let out = "";
      let closed = false;
      while (i < len) {
        const c = source[i]!;
        if (c === quote) {
          i++;
          closed = true;
          break;
        }
        if (c === "\\") {
          i++;
          out += readEscape(tokenLine);
          continue;
        }
        if (c === "\n" || c === "\r") {
          throw new ScriptError("Unterminated string literal.", tokenLine, "syntax");
        }
        out += c;
        i++;
      }
      if (!closed) {
        throw new ScriptError("Unterminated string literal.", tokenLine, "syntax");
      }
      tokens.push({ kind: "String", value: out, line: tokenLine });
      continue;
    }

    // Numbers (int, float, leading dot `.5`, scientific `1e-5`, hex `0xff`, separators `250_000`)
    if (isDigit(ch) || (ch === "." && i + 1 < len && isDigit(source[i + 1]!))) {
      const start = i;
      if (ch === "0" && i + 1 < len && (source[i + 1] === "x" || source[i + 1] === "X")) {
        i += 2;
        const hexStart = i;
        while (i < len && (isHexDigit(source[i]!) || source[i] === "_")) i++;
        if (i === hexStart) {
          throw new ScriptError("Invalid hexadecimal literal.", tokenLine, "syntax");
        }
        const raw = source.slice(start, i).replace(/_/g, "");
        tokens.push({ kind: "Number", value: raw, line: tokenLine });
        continue;
      }

      while (i < len && (isDigit(source[i]!) || source[i] === "_")) i++;
      if (i < len && source[i] === ".") {
        i++;
        while (i < len && (isDigit(source[i]!) || source[i] === "_")) i++;
      }
      if (i < len && (source[i] === "e" || source[i] === "E")) {
        i++;
        if (i < len && (source[i] === "+" || source[i] === "-")) i++;
        const expStart = i;
        while (i < len && (isDigit(source[i]!) || source[i] === "_")) i++;
        if (i === expStart) {
          throw new ScriptError("Invalid exponent in number literal.", tokenLine, "syntax");
        }
      }
      const raw = source.slice(start, i).replace(/_/g, "");
      tokens.push({ kind: "Number", value: raw, line: tokenLine });
      continue;
    }

    // Identifiers & Keywords
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentPart(source[i]!)) i++;
      const word = source.slice(start, i);
      tokens.push({
        kind: KEYWORDS.has(word) ? "Keyword" : "Identifier",
        value: word,
        line: tokenLine,
      });
      continue;
    }

    // Punctuation & Operators (longest match first)
    const three = source.slice(i, i + 3);
    if (THREE_CHAR_PUNCTS.has(three)) {
      tokens.push({ kind: "Punct", value: three, line: tokenLine });
      i += 3;
      continue;
    }

    const two = source.slice(i, i + 2);
    if (TWO_CHAR_PUNCTS.has(two)) {
      // Special case: `?.` followed by a digit (e.g. `a ? .5 : 1`) is ternary `?` + `.5`!
      if (two === "?." && i + 2 < len && isDigit(source[i + 2]!)) {
        tokens.push({ kind: "Punct", value: "?", line: tokenLine });
        i += 1;
        continue;
      }
      tokens.push({ kind: "Punct", value: two, line: tokenLine });
      i += 2;
      continue;
    }

    if (ONE_CHAR_PUNCTS.has(ch)) {
      tokens.push({ kind: "Punct", value: ch, line: tokenLine });
      i += 1;
      continue;
    }

    throw new ScriptError(`Unexpected character "${ch}".`, tokenLine, "syntax");
  }

  tokens.push({ kind: "EOF", value: "", line });
  return tokens;
}

// ── AST Types ────────────────────────────────────────────────────────────────

type VarKind = "const" | "let" | "var";

type Pattern =
  | { readonly type: "IdentifierPattern"; readonly name: string; readonly line: number }
  | { readonly type: "AssignPattern"; readonly left: Pattern; readonly right: Expr; readonly line: number }
  | {
      readonly type: "ArrayPattern";
      readonly elements: readonly (Pattern | null)[];
      readonly rest: Pattern | null;
      readonly line: number;
    }
  | {
      readonly type: "ObjectPattern";
      readonly properties: readonly {
        readonly key: string;
        readonly computedKey?: Expr;
        readonly target: Pattern;
        readonly line: number;
      }[];
      readonly rest: Pattern | null;
      readonly line: number;
    };

interface ParamList {
  readonly params: readonly Pattern[];
  readonly rest: Pattern | null;
}

type Stmt =
  | { readonly type: "EmptyStmt"; readonly line: number }
  | { readonly type: "BlockStmt"; readonly body: readonly Stmt[]; readonly line: number }
  | {
      readonly type: "VarDecl";
      readonly kind: VarKind;
      readonly declarations: readonly {
        readonly pattern: Pattern;
        readonly init: Expr | null;
        readonly line: number;
      }[];
      readonly line: number;
    }
  | { readonly type: "ExprStmt"; readonly expression: Expr; readonly line: number }
  | {
      readonly type: "IfStmt";
      readonly test: Expr;
      readonly consequent: Stmt;
      readonly alternate: Stmt | null;
      readonly line: number;
    }
  | {
      readonly type: "ForStmt";
      readonly init: Stmt | Expr | null;
      readonly test: Expr | null;
      readonly update: Expr | null;
      readonly body: Stmt;
      readonly line: number;
    }
  | {
      readonly type: "ForIterStmt";
      readonly mode: "of" | "in";
      readonly varKind: VarKind | null;
      readonly target: Pattern;
      readonly right: Expr;
      readonly body: Stmt;
      readonly line: number;
    }
  | { readonly type: "WhileStmt"; readonly test: Expr; readonly body: Stmt; readonly line: number }
  | { readonly type: "DoWhileStmt"; readonly body: Stmt; readonly test: Expr; readonly line: number }
  | { readonly type: "BreakStmt"; readonly line: number }
  | { readonly type: "ContinueStmt"; readonly line: number }
  | { readonly type: "ReturnStmt"; readonly argument: Expr | null; readonly line: number }
  | { readonly type: "ThrowStmt"; readonly argument: Expr; readonly line: number }
  | {
      readonly type: "TryStmt";
      readonly block: readonly Stmt[];
      readonly catchParam: Pattern | null;
      readonly catchBody: readonly Stmt[] | null;
      readonly finalizer: readonly Stmt[] | null;
      readonly line: number;
    }
  | {
      readonly type: "SwitchStmt";
      readonly discriminant: Expr;
      readonly cases: readonly {
        readonly test: Expr | null;
        readonly consequent: readonly Stmt[];
        readonly line: number;
      }[];
      readonly line: number;
    }
  | {
      readonly type: "FunctionDecl";
      readonly name: string;
      readonly params: ParamList;
      readonly body: readonly Stmt[];
      readonly line: number;
    };

type ObjectPropNode =
  | {
      readonly kind: "prop";
      readonly key: string;
      readonly computedKey?: Expr;
      readonly value: Expr;
      readonly shorthand?: boolean;
      readonly line: number;
    }
  | { readonly kind: "spread"; readonly argument: Expr; readonly line: number };

type ArgNode =
  | { readonly kind: "expr"; readonly expr: Expr }
  | { readonly kind: "spread"; readonly expr: Expr; readonly line: number };

type Expr =
  | { readonly type: "Literal"; readonly value: number | string | boolean | null; readonly line: number }
  | { readonly type: "Identifier"; readonly name: string; readonly line: number }
  | {
      readonly type: "TemplateLiteral";
      readonly quasis: readonly string[];
      readonly expressions: readonly Expr[];
      readonly line: number;
    }
  | {
      readonly type: "ArrayLiteral";
      readonly elements: readonly (ArgNode | null)[];
      readonly line: number;
    }
  | {
      readonly type: "ObjectLiteral";
      readonly properties: readonly ObjectPropNode[];
      readonly line: number;
    }
  | {
      readonly type: "FunctionExpr";
      readonly name: string | null;
      readonly params: ParamList;
      readonly body: readonly Stmt[];
      readonly line: number;
    }
  | {
      readonly type: "ArrowExpr";
      readonly params: ParamList;
      readonly body: readonly Stmt[] | Expr;
      readonly isBlock: boolean;
      readonly line: number;
    }
  | { readonly type: "ChainExpr"; readonly expression: Expr; readonly line: number }
  | {
      readonly type: "MemberExpr";
      readonly object: Expr;
      readonly property: string;
      readonly computed: boolean;
      readonly computedExpr?: Expr;
      readonly optional: boolean;
      readonly line: number;
    }
  | {
      readonly type: "CallExpr";
      readonly callee: Expr;
      readonly args: readonly ArgNode[];
      readonly optional: boolean;
      readonly line: number;
    }
  | {
      readonly type: "NewExpr";
      readonly callee: Expr;
      readonly args: readonly ArgNode[];
      readonly line: number;
    }
  | {
      readonly type: "UnaryExpr";
      readonly operator: "-" | "+" | "!" | "~" | "typeof" | "void";
      readonly argument: Expr;
      readonly line: number;
    }
  | {
      readonly type: "UpdateExpr";
      readonly operator: "++" | "--";
      readonly argument: Expr;
      readonly prefix: boolean;
      readonly line: number;
    }
  | {
      readonly type: "BinaryExpr";
      readonly operator: string;
      readonly left: Expr;
      readonly right: Expr;
      readonly line: number;
    }
  | {
      readonly type: "LogicalExpr";
      readonly operator: "&&" | "||" | "??";
      readonly left: Expr;
      readonly right: Expr;
      readonly line: number;
    }
  | {
      readonly type: "ConditionalExpr";
      readonly test: Expr;
      readonly consequent: Expr;
      readonly alternate: Expr;
      readonly line: number;
    }
  | {
      readonly type: "AssignExpr";
      readonly operator: string;
      readonly left: Expr;
      readonly destructuringTarget?: Pattern;
      readonly right: Expr;
      readonly line: number;
    }
  | {
      readonly type: "SequenceExpr";
      readonly expressions: readonly Expr[];
      readonly line: number;
    };

// ── Parser ───────────────────────────────────────────────────────────────────

const ASSIGN_OPS = new Set<string>([
  "=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**=",
  "&&=",
  "||=",
  "??=",
  "<<=",
  ">>=",
]);

class Parser {
  private readonly tokens: readonly Token[];
  private pos = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): Token {
    const idx = this.pos + offset;
    if (idx >= this.tokens.length) return this.tokens[this.tokens.length - 1]!;
    return this.tokens[idx]!;
  }

  private prev(): Token {
    return this.tokens[Math.max(0, this.pos - 1)]!;
  }

  private advance(): Token {
    const tok = this.peek();
    if (tok.kind !== "EOF") this.pos++;
    return tok;
  }

  private check(kind: TokenKind, value?: string): boolean {
    const tok = this.peek();
    if (tok.kind !== kind) return false;
    return value === undefined || tok.value === value;
  }

  private match(kind: TokenKind, value?: string): boolean {
    if (this.check(kind, value)) {
      this.advance();
      return true;
    }
    return false;
  }

  private expect(kind: TokenKind, value?: string): Token {
    const tok = this.peek();
    if (tok.kind === kind && (value === undefined || tok.value === value)) {
      return this.advance();
    }
    const expected = value ? `"${value}"` : kind;
    const got = tok.kind === "EOF" ? "end of input" : `"${tok.value}"`;
    throw new ScriptError(`Expected ${expected}, got ${got}.`, tok.line, "syntax");
  }

  private isLineBreakBeforeNext(): boolean {
    if (this.pos === 0) return false;
    return this.peek().line > this.prev().line;
  }

  private consumeSemicolon(): void {
    if (this.match("Punct", ";")) return;
    const next = this.peek();
    if (next.kind === "EOF" || (next.kind === "Punct" && next.value === "}")) return;
    if (this.isLineBreakBeforeNext()) return;
    throw new ScriptError(
      `Unexpected token "${next.value}" (expected ";").`,
      next.line,
      "syntax",
    );
  }

  parseProgram(): Stmt[] {
    const body: Stmt[] = [];
    while (!this.check("EOF")) {
      body.push(this.parseStatement());
    }
    return body;
  }

  private parseStatement(): Stmt {
    const tok = this.peek();

    if (tok.kind === "Punct" && tok.value === ";") {
      this.advance();
      return { type: "EmptyStmt", line: tok.line };
    }

    if (tok.kind === "Punct" && tok.value === "{") {
      return this.parseBlockStatement();
    }

    if (tok.kind === "Keyword") {
      switch (tok.value) {
        case "const":
        case "let":
        case "var":
          return this.parseVarDeclaration(true);
        case "if":
          return this.parseIfStatement();
        case "for":
          return this.parseForStatement();
        case "while":
          return this.parseWhileStatement();
        case "do":
          return this.parseDoWhileStatement();
        case "break": {
          this.advance();
          this.consumeSemicolon();
          return { type: "BreakStmt", line: tok.line };
        }
        case "continue": {
          this.advance();
          this.consumeSemicolon();
          return { type: "ContinueStmt", line: tok.line };
        }
        case "return": {
          this.advance();
          let argument: Expr | null = null;
          const next = this.peek();
          if (
            !this.isLineBreakBeforeNext() &&
            next.kind !== "EOF" &&
            !(next.kind === "Punct" && (next.value === ";" || next.value === "}"))
          ) {
            argument = this.parseExpression();
          }
          this.consumeSemicolon();
          return { type: "ReturnStmt", argument, line: tok.line };
        }
        case "throw": {
          this.advance();
          if (this.isLineBreakBeforeNext()) {
            throw new ScriptError("Illegal newline after throw.", tok.line, "syntax");
          }
          const argument = this.parseExpression();
          this.consumeSemicolon();
          return { type: "ThrowStmt", argument, line: tok.line };
        }
        case "try":
          return this.parseTryStatement();
        case "switch":
          return this.parseSwitchStatement();
        case "function":
          return this.parseFunctionDeclaration();
        default:
          break;
      }
    }

    const expr = this.parseExpression();
    this.consumeSemicolon();
    return { type: "ExprStmt", expression: expr, line: tok.line };
  }

  private parseBlockStatement(): { readonly type: "BlockStmt"; readonly body: readonly Stmt[]; readonly line: number } {
    const open = this.expect("Punct", "{");
    const body: Stmt[] = [];
    while (!this.check("Punct", "}") && !this.check("EOF")) {
      body.push(this.parseStatement());
    }
    this.expect("Punct", "}");
    return { type: "BlockStmt", body, line: open.line };
  }

  private parseVarDeclaration(expectSemi: boolean): {
    readonly type: "VarDecl";
    readonly kind: VarKind;
    readonly declarations: readonly { readonly pattern: Pattern; readonly init: Expr | null; readonly line: number }[];
    readonly line: number;
  } {
    const kw = this.advance();
    const kind = kw.value as VarKind;
    const declarations: { pattern: Pattern; init: Expr | null; line: number }[] = [];

    do {
      const declLine = this.peek().line;
      const pattern = this.parsePattern(false);
      let init: Expr | null = null;
      if (this.match("Punct", "=")) {
        init = this.parseAssignmentExpression();
      } else if (kind === "const" && expectSemi) {
        throw new ScriptError("Missing initializer in const declaration.", declLine, "syntax");
      }
      declarations.push({ pattern, init, line: declLine });
    } while (this.match("Punct", ","));

    if (expectSemi) this.consumeSemicolon();
    return { type: "VarDecl", kind, declarations, line: kw.line };
  }

  private parseIfStatement(): Stmt {
    const kw = this.expect("Keyword", "if");
    this.expect("Punct", "(");
    const test = this.parseExpression();
    this.expect("Punct", ")");
    const consequent = this.parseStatement();
    let alternate: Stmt | null = null;
    if (this.match("Keyword", "else")) {
      alternate = this.parseStatement();
    }
    return { type: "IfStmt", test, consequent, alternate, line: kw.line };
  }

  private parseForStatement(): Stmt {
    const kw = this.expect("Keyword", "for");
    this.expect("Punct", "(");

    // Check for `for (const/let/var <pattern> of/in <expr>)`
    if (
      this.check("Keyword", "const") ||
      this.check("Keyword", "let") ||
      this.check("Keyword", "var")
    ) {
      const saved = this.pos;
      const kindTok = this.advance();
      const varKind = kindTok.value as VarKind;
      const pattern = this.parsePattern(false);
      if (this.check("Identifier", "of") || this.check("Keyword", "in")) {
        const mode = this.advance().value as "of" | "in";
        const right = this.parseExpression();
        this.expect("Punct", ")");
        const body = this.parseStatement();
        return { type: "ForIterStmt", mode, varKind, target: pattern, right, body, line: kw.line };
      }
      // Rewind and parse classic `for (varDecl; test; update)`
      this.pos = saved;
      const init = this.parseVarDeclaration(false);
      if (init.kind === "const") {
        for (const d of init.declarations) {
          if (d.init === null) {
            throw new ScriptError("Missing initializer in const declaration.", d.line, "syntax");
          }
        }
      }
      this.expect("Punct", ";");
      const test = this.check("Punct", ";") ? null : this.parseExpression();
      this.expect("Punct", ";");
      const update = this.check("Punct", ")") ? null : this.parseExpression();
      this.expect("Punct", ")");
      const body = this.parseStatement();
      return { type: "ForStmt", init, test, update, body, line: kw.line };
    }

    // Check for bare `for (x of/in iterable)` (without var/let/const)
    if (!this.check("Punct", ";")) {
      const saved = this.pos;
      try {
        const pattern = this.parsePattern(false);
        if (this.check("Identifier", "of") || this.check("Keyword", "in")) {
          const mode = this.advance().value as "of" | "in";
          const right = this.parseExpression();
          this.expect("Punct", ")");
          const body = this.parseStatement();
          return { type: "ForIterStmt", mode, varKind: null, target: pattern, right, body, line: kw.line };
        }
      } catch {
        // Fall through to standard C-style for loop
      }
      this.pos = saved;
    }

    const init = this.check("Punct", ";") ? null : this.parseExpression();
    this.expect("Punct", ";");
    const test = this.check("Punct", ";") ? null : this.parseExpression();
    this.expect("Punct", ";");
    const update = this.check("Punct", ")") ? null : this.parseExpression();
    this.expect("Punct", ")");
    const body = this.parseStatement();
    return { type: "ForStmt", init, test, update, body, line: kw.line };
  }

  private parseWhileStatement(): Stmt {
    const kw = this.expect("Keyword", "while");
    this.expect("Punct", "(");
    const test = this.parseExpression();
    this.expect("Punct", ")");
    const body = this.parseStatement();
    return { type: "WhileStmt", test, body, line: kw.line };
  }

  private parseDoWhileStatement(): Stmt {
    const kw = this.expect("Keyword", "do");
    const body = this.parseStatement();
    this.expect("Keyword", "while");
    this.expect("Punct", "(");
    const test = this.parseExpression();
    this.expect("Punct", ")");
    this.consumeSemicolon();
    return { type: "DoWhileStmt", body, test, line: kw.line };
  }

  private parseTryStatement(): Stmt {
    const kw = this.expect("Keyword", "try");
    const block = this.parseBlockStatement().body;
    let catchParam: Pattern | null = null;
    let catchBody: readonly Stmt[] | null = null;
    let finalizer: readonly Stmt[] | null = null;

    if (this.match("Keyword", "catch")) {
      if (this.match("Punct", "(")) {
        catchParam = this.parsePattern(false);
        this.expect("Punct", ")");
      }
      catchBody = this.parseBlockStatement().body;
    }
    if (this.match("Keyword", "finally")) {
      finalizer = this.parseBlockStatement().body;
    }
    if (!catchBody && !finalizer) {
      throw new ScriptError("Missing catch or finally after try.", kw.line, "syntax");
    }
    return { type: "TryStmt", block, catchParam, catchBody, finalizer, line: kw.line };
  }

  private parseSwitchStatement(): Stmt {
    const kw = this.expect("Keyword", "switch");
    this.expect("Punct", "(");
    const discriminant = this.parseExpression();
    this.expect("Punct", ")");
    this.expect("Punct", "{");
    const cases: { test: Expr | null; consequent: Stmt[]; line: number }[] = [];
    while (!this.check("Punct", "}") && !this.check("EOF")) {
      const caseTok = this.peek();
      let test: Expr | null = null;
      if (this.match("Keyword", "case")) {
        test = this.parseExpression();
        this.expect("Punct", ":");
      } else if (this.match("Keyword", "default")) {
        this.expect("Punct", ":");
      } else {
        throw new ScriptError(`Expected "case" or "default" in switch.`, caseTok.line, "syntax");
      }
      const consequent: Stmt[] = [];
      while (
        !this.check("Keyword", "case") &&
        !this.check("Keyword", "default") &&
        !this.check("Punct", "}") &&
        !this.check("EOF")
      ) {
        consequent.push(this.parseStatement());
      }
      cases.push({ test, consequent, line: caseTok.line });
    }
    this.expect("Punct", "}");
    return { type: "SwitchStmt", discriminant, cases, line: kw.line };
  }

  private parseFunctionDeclaration(): Stmt {
    const kw = this.expect("Keyword", "function");
    const nameTok = this.expect("Identifier");
    const params = this.parseParamList();
    const body = this.parseBlockStatement().body;
    return { type: "FunctionDecl", name: nameTok.value, params, body, line: kw.line };
  }

  private parseParamList(): ParamList {
    this.expect("Punct", "(");
    const params: Pattern[] = [];
    let rest: Pattern | null = null;
    while (!this.check("Punct", ")") && !this.check("EOF")) {
      if (this.match("Punct", "...")) {
        rest = this.parsePattern(false);
        this.match("Punct", ",");
        break;
      }
      params.push(this.parsePattern(true));
      if (!this.match("Punct", ",")) break;
    }
    this.expect("Punct", ")");
    return { params, rest };
  }

  private parsePattern(allowDefault: boolean): Pattern {
    const tok = this.peek();
    let base: Pattern;

    if (tok.kind === "Identifier") {
      this.advance();
      base = { type: "IdentifierPattern", name: tok.value, line: tok.line };
    } else if (tok.kind === "Punct" && tok.value === "[") {
      this.advance();
      const elements: (Pattern | null)[] = [];
      let rest: Pattern | null = null;
      while (!this.check("Punct", "]") && !this.check("EOF")) {
        if (this.check("Punct", ",")) {
          elements.push(null);
          this.advance();
          continue;
        }
        if (this.match("Punct", "...")) {
          rest = this.parsePattern(false);
          this.match("Punct", ",");
          break;
        }
        elements.push(this.parsePattern(true));
        if (!this.match("Punct", ",")) break;
      }
      this.expect("Punct", "]");
      base = { type: "ArrayPattern", elements, rest, line: tok.line };
    } else if (tok.kind === "Punct" && tok.value === "{") {
      this.advance();
      const properties: { key: string; computedKey?: Expr; target: Pattern; line: number }[] = [];
      let rest: Pattern | null = null;
      while (!this.check("Punct", "}") && !this.check("EOF")) {
        if (this.match("Punct", "...")) {
          rest = this.parsePattern(false);
          this.match("Punct", ",");
          break;
        }
        const propLine = this.peek().line;
        if (this.match("Punct", "[")) {
          const computedKey = this.parseAssignmentExpression();
          this.expect("Punct", "]");
          this.expect("Punct", ":");
          const target = this.parsePattern(true);
          properties.push({ key: "", computedKey, target, line: propLine });
        } else {
          const keyTok = this.parsePropertyName();
          if (this.match("Punct", ":")) {
            const target = this.parsePattern(true);
            properties.push({ key: keyTok.value, target, line: propLine });
          } else {
            if (keyTok.kind !== "Identifier") {
              throw new ScriptError(
                `Invalid shorthand destructuring key "${keyTok.value}".`,
                propLine,
                "syntax",
              );
            }
            let target: Pattern = { type: "IdentifierPattern", name: keyTok.value, line: propLine };
            if (this.match("Punct", "=")) {
              const right = this.parseAssignmentExpression();
              target = { type: "AssignPattern", left: target, right, line: propLine };
            }
            properties.push({ key: keyTok.value, target, line: propLine });
          }
        }
        if (!this.match("Punct", ",")) break;
      }
      this.expect("Punct", "}");
      base = { type: "ObjectPattern", properties, rest, line: tok.line };
    } else {
      throw new ScriptError(`Expected binding identifier or pattern, got "${tok.value}".`, tok.line, "syntax");
    }

    if (allowDefault && this.match("Punct", "=")) {
      const right = this.parseAssignmentExpression();
      return { type: "AssignPattern", left: base, right, line: tok.line };
    }
    return base;
  }

  private parsePropertyName(): Token {
    const tok = this.peek();
    if (
      tok.kind === "Identifier" ||
      tok.kind === "Keyword" ||
      tok.kind === "String" ||
      tok.kind === "Number"
    ) {
      return this.advance();
    }
    throw new ScriptError(`Expected property name, got "${tok.value}".`, tok.line, "syntax");
  }

  // ── Expression Parsing (Precedence Climbing) ───────────────────────────────

  private parseExpression(): Expr {
    const first = this.parseAssignmentExpression();
    if (!this.check("Punct", ",")) return first;
    const expressions: Expr[] = [first];
    while (this.match("Punct", ",")) {
      expressions.push(this.parseAssignmentExpression());
    }
    return { type: "SequenceExpr", expressions, line: first.line };
  }

  private isArrowFunctionStart(): boolean {
    const tok = this.peek();
    // Single-parameter arrow: `x => ...` (no newline before `=>`)
    if (tok.kind === "Identifier") {
      const next = this.peek(1);
      return next.kind === "Punct" && next.value === "=>" && next.line === tok.line;
    }
    // Parenthesized parameter list: `(...) => ...`
    if (tok.kind === "Punct" && tok.value === "(") {
      let depth = 0;
      let offset = 0;
      while (true) {
        const t = this.peek(offset);
        if (t.kind === "EOF") return false;
        if (t.kind === "Punct" && (t.value === "(" || t.value === "[" || t.value === "{")) {
          depth++;
        } else if (t.kind === "Punct" && (t.value === ")" || t.value === "]" || t.value === "}")) {
          depth--;
          if (depth === 0) {
            if (t.value !== ")") return false;
            const after = this.peek(offset + 1);
            return after.kind === "Punct" && after.value === "=>" && after.line === t.line;
          }
        }
        offset++;
      }
    }
    return false;
  }

  private parseArrowFunction(): Expr {
    const startLine = this.peek().line;
    let params: ParamList;
    if (this.check("Identifier")) {
      const id = this.advance();
      params = {
        params: [{ type: "IdentifierPattern", name: id.value, line: id.line }],
        rest: null,
      };
    } else {
      params = this.parseParamList();
    }
    this.expect("Punct", "=>");
    if (this.check("Punct", "{")) {
      const block = this.parseBlockStatement();
      return { type: "ArrowExpr", params, body: block.body, isBlock: true, line: startLine };
    }
    const bodyExpr = this.parseAssignmentExpression();
    return { type: "ArrowExpr", params, body: bodyExpr, isBlock: false, line: startLine };
  }

  private parseAssignmentExpression(): Expr {
    if (this.isArrowFunctionStart()) {
      return this.parseArrowFunction();
    }

    const left = this.parseConditionalExpression();
    const tok = this.peek();
    if (tok.kind === "Punct" && ASSIGN_OPS.has(tok.value)) {
      this.advance();
      const right = this.parseAssignmentExpression();
      if (
        tok.value === "=" &&
        (left.type === "ArrayLiteral" || left.type === "ObjectLiteral")
      ) {
        const destructuringTarget = this.exprToPattern(left);
        return {
          type: "AssignExpr",
          operator: "=",
          left,
          destructuringTarget,
          right,
          line: tok.line,
        };
      }
      if (left.type !== "Identifier" && left.type !== "MemberExpr") {
        throw new ScriptError("Invalid left-hand side in assignment.", left.line, "syntax");
      }
      return { type: "AssignExpr", operator: tok.value, left, right, line: tok.line };
    }
    return left;
  }

  private exprToPattern(expr: Expr): Pattern {
    switch (expr.type) {
      case "Identifier":
        return { type: "IdentifierPattern", name: expr.name, line: expr.line };
      case "AssignExpr":
        if (expr.operator !== "=") {
          throw new ScriptError("Invalid default value in destructuring assignment.", expr.line, "syntax");
        }
        return {
          type: "AssignPattern",
          left: this.exprToPattern(expr.left),
          right: expr.right,
          line: expr.line,
        };
      case "ArrayLiteral": {
        const elements: (Pattern | null)[] = [];
        let rest: Pattern | null = null;
        for (let idx = 0; idx < expr.elements.length; idx++) {
          const el = expr.elements[idx]!;
          if (el === null) {
            elements.push(null);
            continue;
          }
          if (el.kind === "spread") {
            if (idx !== expr.elements.length - 1) {
              throw new ScriptError("Rest element must be last in array destructuring.", el.line, "syntax");
            }
            rest = this.exprToPattern(el.expr);
          } else {
            elements.push(this.exprToPattern(el.expr));
          }
        }
        return { type: "ArrayPattern", elements, rest, line: expr.line };
      }
      case "ObjectLiteral": {
        const properties: { key: string; computedKey?: Expr; target: Pattern; line: number }[] = [];
        let rest: Pattern | null = null;
        for (let idx = 0; idx < expr.properties.length; idx++) {
          const prop = expr.properties[idx]!;
          if (prop.kind === "spread") {
            if (idx !== expr.properties.length - 1) {
              throw new ScriptError("Rest element must be last in object destructuring.", prop.line, "syntax");
            }
            rest = this.exprToPattern(prop.argument);
          } else {
            properties.push({
              key: prop.key,
              computedKey: prop.computedKey,
              target: this.exprToPattern(prop.value),
              line: prop.line,
            });
          }
        }
        return { type: "ObjectPattern", properties, rest, line: expr.line };
      }
      default:
        throw new ScriptError("Invalid destructuring assignment target.", expr.line, "syntax");
    }
  }

  private parseConditionalExpression(): Expr {
    const test = this.parseNullishOrLogical();
    if (this.match("Punct", "?")) {
      const consequent = this.parseAssignmentExpression();
      this.expect("Punct", ":");
      const alternate = this.parseAssignmentExpression();
      return { type: "ConditionalExpr", test, consequent, alternate, line: test.line };
    }
    return test;
  }

  private parseNullishOrLogical(): Expr {
    let left = this.parseLogicalOr();
    while (this.check("Punct", "??")) {
      const op = this.advance();
      const right = this.parseLogicalOr();
      left = { type: "LogicalExpr", operator: "??", left, right, line: op.line };
    }
    return left;
  }

  private parseLogicalOr(): Expr {
    let left = this.parseLogicalAnd();
    while (this.check("Punct", "||")) {
      const op = this.advance();
      const right = this.parseLogicalAnd();
      left = { type: "LogicalExpr", operator: "||", left, right, line: op.line };
    }
    return left;
  }

  private parseLogicalAnd(): Expr {
    let left = this.parseBitwiseOr();
    while (this.check("Punct", "&&")) {
      const op = this.advance();
      const right = this.parseBitwiseOr();
      left = { type: "LogicalExpr", operator: "&&", left, right, line: op.line };
    }
    return left;
  }

  private parseBitwiseOr(): Expr {
    let left = this.parseBitwiseXor();
    while (this.check("Punct", "|")) {
      const op = this.advance();
      const right = this.parseBitwiseXor();
      left = { type: "BinaryExpr", operator: "|", left, right, line: op.line };
    }
    return left;
  }

  private parseBitwiseXor(): Expr {
    let left = this.parseBitwiseAnd();
    while (this.check("Punct", "^")) {
      const op = this.advance();
      const right = this.parseBitwiseAnd();
      left = { type: "BinaryExpr", operator: "^", left, right, line: op.line };
    }
    return left;
  }

  private parseBitwiseAnd(): Expr {
    let left = this.parseEquality();
    while (this.check("Punct", "&")) {
      const op = this.advance();
      const right = this.parseEquality();
      left = { type: "BinaryExpr", operator: "&", left, right, line: op.line };
    }
    return left;
  }

  private parseEquality(): Expr {
    let left = this.parseRelational();
    while (
      this.check("Punct", "===") ||
      this.check("Punct", "!==") ||
      this.check("Punct", "==") ||
      this.check("Punct", "!=")
    ) {
      const op = this.advance();
      const right = this.parseRelational();
      left = { type: "BinaryExpr", operator: op.value, left, right, line: op.line };
    }
    return left;
  }

  private parseRelational(): Expr {
    let left = this.parseShift();
    while (
      this.check("Punct", "<") ||
      this.check("Punct", "<=") ||
      this.check("Punct", ">") ||
      this.check("Punct", ">=") ||
      this.check("Keyword", "in") ||
      this.check("Keyword", "instanceof")
    ) {
      const op = this.advance();
      const right = this.parseShift();
      left = { type: "BinaryExpr", operator: op.value, left, right, line: op.line };
    }
    return left;
  }

  private parseShift(): Expr {
    let left = this.parseAdditive();
    while (
      this.check("Punct", "<<") ||
      this.check("Punct", ">>") ||
      this.check("Punct", ">>>")
    ) {
      const op = this.advance();
      const right = this.parseAdditive();
      left = { type: "BinaryExpr", operator: op.value, left, right, line: op.line };
    }
    return left;
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative();
    while (this.check("Punct", "+") || this.check("Punct", "-")) {
      const op = this.advance();
      const right = this.parseMultiplicative();
      left = { type: "BinaryExpr", operator: op.value, left, right, line: op.line };
    }
    return left;
  }

  private parseMultiplicative(): Expr {
    let left = this.parseExponentiation();
    while (this.check("Punct", "*") || this.check("Punct", "/") || this.check("Punct", "%")) {
      const op = this.advance();
      const right = this.parseExponentiation();
      left = { type: "BinaryExpr", operator: op.value, left, right, line: op.line };
    }
    return left;
  }

  private parseExponentiation(): Expr {
    const left = this.parseUnary();
    if (this.check("Punct", "**")) {
      const op = this.advance();
      const right = this.parseExponentiation();
      return { type: "BinaryExpr", operator: "**", left, right, line: op.line };
    }
    return left;
  }

  private parseUnary(): Expr {
    const tok = this.peek();
    if (
      (tok.kind === "Punct" &&
        (tok.value === "-" || tok.value === "+" || tok.value === "!" || tok.value === "~")) ||
      (tok.kind === "Keyword" && (tok.value === "typeof" || tok.value === "void"))
    ) {
      this.advance();
      const argument = this.parseUnary();
      return {
        type: "UnaryExpr",
        operator: tok.value as "-" | "+" | "!" | "~" | "typeof" | "void",
        argument,
        line: tok.line,
      };
    }

    if (tok.kind === "Punct" && (tok.value === "++" || tok.value === "--")) {
      this.advance();
      const argument = this.parseUnary();
      if (argument.type !== "Identifier" && argument.type !== "MemberExpr") {
        throw new ScriptError("Invalid left-hand side expression in prefix operation.", tok.line, "syntax");
      }
      return {
        type: "UpdateExpr",
        operator: tok.value,
        argument,
        prefix: true,
        line: tok.line,
      };
    }

    return this.parsePostfix();
  }

  private parsePostfix(): Expr {
    let expr = this.parsePrimary();
    let hasOptional = false;

    while (true) {
      const tok = this.peek();

      // Optional chaining: `?.prop`, `?.[expr]`, `?.(args)`
      if (tok.kind === "Punct" && tok.value === "?.") {
        hasOptional = true;
        this.advance();
        if (this.match("Punct", "[")) {
          const computedExpr = this.parseExpression();
          this.expect("Punct", "]");
          expr = {
            type: "MemberExpr",
            object: expr,
            property: "",
            computed: true,
            computedExpr,
            optional: true,
            line: tok.line,
          };
          continue;
        }
        if (this.check("Punct", "(")) {
          const args = this.parseCallArgs();
          expr = { type: "CallExpr", callee: expr, args, optional: true, line: tok.line };
          continue;
        }
        const prop = this.parsePropertyName();
        expr = {
          type: "MemberExpr",
          object: expr,
          property: prop.value,
          computed: false,
          optional: true,
          line: tok.line,
        };
        continue;
      }

      // Property access `.prop`
      if (tok.kind === "Punct" && tok.value === ".") {
        this.advance();
        const prop = this.parsePropertyName();
        expr = {
          type: "MemberExpr",
          object: expr,
          property: prop.value,
          computed: false,
          optional: false,
          line: tok.line,
        };
        continue;
      }

      // Computed index `[expr]` (require same line if not already inside parens? Allow same line to prevent ASI ambiguity with `[a, b] = ...`)
      if (tok.kind === "Punct" && tok.value === "[" && !this.isLineBreakBeforeNext()) {
        this.advance();
        const computedExpr = this.parseExpression();
        this.expect("Punct", "]");
        expr = {
          type: "MemberExpr",
          object: expr,
          property: "",
          computed: true,
          computedExpr,
          optional: false,
          line: tok.line,
        };
        continue;
      }

      // Function call `(args)`
      if (tok.kind === "Punct" && tok.value === "(" && !this.isLineBreakBeforeNext()) {
        const args = this.parseCallArgs();
        expr = { type: "CallExpr", callee: expr, args, optional: false, line: tok.line };
        continue;
      }

      break;
    }

    if (hasOptional) {
      expr = { type: "ChainExpr", expression: expr, line: expr.line };
    }

    // Postfix `++` / `--` (must be on the same line)
    const after = this.peek();
    if (
      !this.isLineBreakBeforeNext() &&
      after.kind === "Punct" &&
      (after.value === "++" || after.value === "--")
    ) {
      this.advance();
      if (expr.type !== "Identifier" && expr.type !== "MemberExpr") {
        throw new ScriptError("Invalid left-hand side expression in postfix operation.", after.line, "syntax");
      }
      return {
        type: "UpdateExpr",
        operator: after.value,
        argument: expr,
        prefix: false,
        line: after.line,
      };
    }

    return expr;
  }

  private parseCallArgs(): ArgNode[] {
    this.expect("Punct", "(");
    const args: ArgNode[] = [];
    while (!this.check("Punct", ")") && !this.check("EOF")) {
      const tok = this.peek();
      if (this.match("Punct", "...")) {
        args.push({ kind: "spread", expr: this.parseAssignmentExpression(), line: tok.line });
      } else {
        args.push({ kind: "expr", expr: this.parseAssignmentExpression() });
      }
      if (!this.match("Punct", ",")) break;
    }
    this.expect("Punct", ")");
    return args;
  }

  private parsePrimary(): Expr {
    const tok = this.peek();

    if (tok.kind === "Number") {
      this.advance();
      return { type: "Literal", value: Number(tok.value), line: tok.line };
    }

    if (tok.kind === "String") {
      this.advance();
      return { type: "Literal", value: tok.value, line: tok.line };
    }

    if (tok.kind === "TemplateNoSub") {
      this.advance();
      return { type: "TemplateLiteral", quasis: [tok.value], expressions: [], line: tok.line };
    }

    if (tok.kind === "TemplateHead") {
      this.advance();
      const quasis: string[] = [tok.value];
      const expressions: Expr[] = [];
      while (true) {
        expressions.push(this.parseExpression());
        const next = this.peek();
        if (next.kind === "TemplateMiddle") {
          this.advance();
          quasis.push(next.value);
        } else if (next.kind === "TemplateTail") {
          this.advance();
          quasis.push(next.value);
          break;
        } else {
          throw new ScriptError("Unterminated template literal expression.", next.line, "syntax");
        }
      }
      return { type: "TemplateLiteral", quasis, expressions, line: tok.line };
    }

    if (tok.kind === "Keyword") {
      if (tok.value === "true") {
        this.advance();
        return { type: "Literal", value: true, line: tok.line };
      }
      if (tok.value === "false") {
        this.advance();
        return { type: "Literal", value: false, line: tok.line };
      }
      if (tok.value === "null") {
        this.advance();
        return { type: "Literal", value: null, line: tok.line };
      }
      if (tok.value === "function") {
        this.advance();
        let name: string | null = null;
        if (this.check("Identifier")) {
          name = this.advance().value;
        }
        const params = this.parseParamList();
        const body = this.parseBlockStatement().body;
        return { type: "FunctionExpr", name, params, body, line: tok.line };
      }
      if (tok.value === "new") {
        this.advance();
        let callee = this.parsePrimary();
        while (this.check("Punct", ".") || (this.check("Punct", "[") && !this.isLineBreakBeforeNext())) {
          if (this.match("Punct", ".")) {
            const prop = this.parsePropertyName();
            callee = {
              type: "MemberExpr",
              object: callee,
              property: prop.value,
              computed: false,
              optional: false,
              line: prop.line,
            };
          } else {
            this.advance();
            const computedExpr = this.parseExpression();
            this.expect("Punct", "]");
            callee = {
              type: "MemberExpr",
              object: callee,
              property: "",
              computed: true,
              computedExpr,
              optional: false,
              line: tok.line,
            };
          }
        }
        const args = this.check("Punct", "(") ? this.parseCallArgs() : [];
        return { type: "NewExpr", callee, args, line: tok.line };
      }
    }

    if (tok.kind === "Identifier") {
      this.advance();
      return { type: "Identifier", name: tok.value, line: tok.line };
    }

    if (tok.kind === "Punct" && tok.value === "(") {
      this.advance();
      const expr = this.parseExpression();
      this.expect("Punct", ")");
      return expr;
    }

    if (tok.kind === "Punct" && tok.value === "[") {
      this.advance();
      const elements: (ArgNode | null)[] = [];
      while (!this.check("Punct", "]") && !this.check("EOF")) {
        if (this.check("Punct", ",")) {
          elements.push(null);
          this.advance();
          continue;
        }
        const elTok = this.peek();
        if (this.match("Punct", "...")) {
          elements.push({ kind: "spread", expr: this.parseAssignmentExpression(), line: elTok.line });
        } else {
          elements.push({ kind: "expr", expr: this.parseAssignmentExpression() });
        }
        if (!this.match("Punct", ",")) break;
      }
      this.expect("Punct", "]");
      return { type: "ArrayLiteral", elements, line: tok.line };
    }

    if (tok.kind === "Punct" && tok.value === "{") {
      this.advance();
      const properties: ObjectPropNode[] = [];
      while (!this.check("Punct", "}") && !this.check("EOF")) {
        const propLine = this.peek().line;
        if (this.match("Punct", "...")) {
          properties.push({
            kind: "spread",
            argument: this.parseAssignmentExpression(),
            line: propLine,
          });
        } else if (this.match("Punct", "[")) {
          const computedKey = this.parseAssignmentExpression();
          this.expect("Punct", "]");
          if (this.check("Punct", "(")) {
            const params = this.parseParamList();
            const body = this.parseBlockStatement().body;
            properties.push({
              kind: "prop",
              key: "",
              computedKey,
              value: { type: "FunctionExpr", name: null, params, body, line: propLine },
              line: propLine,
            });
          } else {
            this.expect("Punct", ":");
            const value = this.parseAssignmentExpression();
            properties.push({ kind: "prop", key: "", computedKey, value, line: propLine });
          }
        } else {
          const keyTok = this.parsePropertyName();
          if (this.match("Punct", ":")) {
            const value = this.parseAssignmentExpression();
            properties.push({ kind: "prop", key: keyTok.value, value, line: propLine });
          } else if (this.check("Punct", "(")) {
            // Method shorthand: `{ fn(a, b) { ... } }`
            const params = this.parseParamList();
            const body = this.parseBlockStatement().body;
            properties.push({
              kind: "prop",
              key: keyTok.value,
              value: { type: "FunctionExpr", name: keyTok.value, params, body, line: propLine },
              line: propLine,
            });
          } else if (keyTok.kind === "Identifier") {
            // Shorthand property `{ a }` or destructuring default `{ a = 1 } = obj`
            let value: Expr = { type: "Identifier", name: keyTok.value, line: propLine };
            if (this.match("Punct", "=")) {
              const defVal = this.parseAssignmentExpression();
              value = { type: "AssignExpr", operator: "=", left: value, right: defVal, line: propLine };
            }
            properties.push({
              kind: "prop",
              key: keyTok.value,
              value,
              shorthand: true,
              line: propLine,
            });
          } else {
            throw new ScriptError(`Expected ":" after property name "${keyTok.value}".`, propLine, "syntax");
          }
        }
        if (!this.match("Punct", ",")) break;
      }
      this.expect("Punct", "}");
      return { type: "ObjectLiteral", properties, line: tok.line };
    }

    const got = tok.kind === "EOF" ? "end of input" : `"${tok.value}"`;
    throw new ScriptError(`Unexpected token ${got}.`, tok.line, "syntax");
  }
}

// ── Lexical Scope / Environment ──────────────────────────────────────────────

interface Binding {
  value: unknown;
  readonly isConst: boolean;
}

class Environment {
  readonly parent: Environment | null;
  readonly isFunctionScope: boolean;
  private readonly bindings = new Map<string, Binding>();

  constructor(parent: Environment | null, isFunctionScope: boolean) {
    this.parent = parent;
    this.isFunctionScope = isFunctionScope;
  }

  declare(name: string, value: unknown, kind: VarKind, line: number): void {
    if (kind === "var") {
      this.declareVar(name, value);
      return;
    }
    if (this.bindings.has(name)) {
      throw new ScriptError(`Identifier "${name}" has already been declared.`, line, "runtime");
    }
    this.bindings.set(name, { value, isConst: kind === "const" });
  }

  declareVar(name: string, value: unknown): void {
    if (!this.isFunctionScope && this.parent !== null) {
      this.parent.declareVar(name, value);
      return;
    }
    const existing = this.bindings.get(name);
    if (existing) {
      existing.value = value;
    } else {
      this.bindings.set(name, { value, isConst: false });
    }
  }

  defineFunction(name: string, value: unknown): void {
    this.bindings.set(name, { value, isConst: false });
  }

  has(name: string): boolean {
    if (this.bindings.has(name)) return true;
    return this.parent !== null ? this.parent.has(name) : false;
  }

  get(name: string, line: number): unknown {
    const b = this.bindings.get(name);
    if (b !== undefined) return b.value;
    if (this.parent !== null) return this.parent.get(name, line);
    throw new ScriptError(`ReferenceError: "${name}" is not defined.`, line, "runtime");
  }

  assign(name: string, value: unknown, line: number): unknown {
    const b = this.bindings.get(name);
    if (b !== undefined) {
      if (b.isConst) {
        throw new ScriptError(`TypeError: Assignment to constant variable "${name}".`, line, "runtime");
      }
      b.value = value;
      return value;
    }
    if (this.parent !== null) return this.parent.assign(name, value, line);
    throw new ScriptError(`ReferenceError: "${name}" is not defined.`, line, "runtime");
  }

  cloneBindings(names: readonly string[], parent: Environment): Environment {
    const next = new Environment(parent, false);
    for (const name of names) {
      const b = this.bindings.get(name);
      if (b !== undefined) {
        next.bindings.set(name, { value: b.value, isConst: b.isConst });
      }
    }
    return next;
  }
}

// ── Safe Built-in Globals ────────────────────────────────────────────────────

const SAFE_OBJECT = Object.freeze({
  keys(obj: unknown): string[] {
    if (obj === null || obj === undefined) {
      throw new TypeError("Cannot convert undefined or null to object");
    }
    return Object.keys(obj as object).filter((k) => !BLOCKED_PROPERTIES.has(k));
  },
  values(obj: unknown): unknown[] {
    if (obj === null || obj === undefined) {
      throw new TypeError("Cannot convert undefined or null to object");
    }
    const rec = obj as Record<string, unknown>;
    return Object.keys(rec)
      .filter((k) => !BLOCKED_PROPERTIES.has(k))
      .map((k) => rec[k]);
  },
  entries(obj: unknown): [string, unknown][] {
    if (obj === null || obj === undefined) {
      throw new TypeError("Cannot convert undefined or null to object");
    }
    const rec = obj as Record<string, unknown>;
    return Object.keys(rec)
      .filter((k) => !BLOCKED_PROPERTIES.has(k))
      .map((k) => [k, rec[k]]);
  },
  assign(target: unknown, ...sources: unknown[]): Record<string, unknown> {
    if (target === null || target === undefined || typeof target !== "object") {
      throw new TypeError("Cannot convert undefined or null to object");
    }
    const dst = target as Record<string, unknown>;
    for (const src of sources) {
      if (src === null || src === undefined || typeof src !== "object") continue;
      const rec = src as Record<string, unknown>;
      for (const key of Object.keys(rec)) {
        if (BLOCKED_PROPERTIES.has(key)) {
          throw new Error(`Access to property "${key}" is blocked in the sandbox.`);
        }
        dst[key] = rec[key];
      }
    }
    return dst;
  },
});

function SafeErrorCtor(message?: unknown): Error {
  return new Error(message === undefined ? "" : String(message));
}

function createSafeArrayCtor(): ((...args: unknown[]) => unknown[]) & {
  readonly isArray: typeof Array.isArray;
  readonly from: typeof Array.from;
  readonly of: typeof Array.of;
} {
  const fn = (...args: unknown[]): unknown[] => {
    if (args.length === 1 && typeof args[0] === "number") {
      const len = args[0];
      if (!Number.isInteger(len) || len < 0 || len > MAX_ARRAY_ALLOC) {
        throw new RangeError(`Invalid array length: ${len}`);
      }
      return new Array<unknown>(len);
    }
    return [...args];
  };
  return Object.assign(fn, {
    isArray: Array.isArray,
    from: ((source: unknown, mapFn?: unknown, thisArg?: unknown) => {
      const len =
        source !== null && typeof source === "object"
          ? Number((source as { length?: unknown }).length)
          : typeof source === "string"
            ? source.length
            : NaN;
      if (Number.isFinite(len) && len > MAX_ARRAY_ALLOC) {
        throw new RangeError(`Array.from length exceeds limit (${MAX_ARRAY_ALLOC})`);
      }
      const out = (
        Array.from as (
          s: unknown,
          m?: (v: unknown, i: number) => unknown,
          t?: unknown,
        ) => unknown[]
      )(source, mapFn as ((v: unknown, i: number) => unknown) | undefined, thisArg);
      if (out.length > MAX_ARRAY_ALLOC) {
        throw new RangeError(`Array.from length exceeds limit (${MAX_ARRAY_ALLOC})`);
      }
      return out;
    }) as typeof Array.from,
    of: Array.of.bind(Array) as typeof Array.of,
  });
}

const SAFE_ARRAY = createSafeArrayCtor();

// ── Evaluator ────────────────────────────────────────────────────────────────

type Signal =
  | { readonly type: "normal" }
  | { readonly type: "return"; readonly value: unknown }
  | { readonly type: "break" }
  | { readonly type: "continue" };

const NORMAL: Signal = { type: "normal" };
const SHORT_CIRCUIT = Symbol("SHORT_CIRCUIT");

function collectPatternNames(pattern: Pattern, out: string[]): void {
  switch (pattern.type) {
    case "IdentifierPattern":
      out.push(pattern.name);
      break;
    case "AssignPattern":
      collectPatternNames(pattern.left, out);
      break;
    case "ArrayPattern":
      for (const el of pattern.elements) {
        if (el) collectPatternNames(el, out);
      }
      if (pattern.rest) collectPatternNames(pattern.rest, out);
      break;
    case "ObjectPattern":
      for (const prop of pattern.properties) {
        collectPatternNames(prop.target, out);
      }
      if (pattern.rest) collectPatternNames(pattern.rest, out);
      break;
  }
}

function hoistVarDeclsInStmts(stmts: readonly Stmt[], env: Environment): void {
  const names: string[] = [];
  const visit = (s: Stmt): void => {
    switch (s.type) {
      case "VarDecl":
        if (s.kind === "var") {
          for (const d of s.declarations) {
            collectPatternNames(d.pattern, names);
          }
        }
        break;
      case "BlockStmt":
        for (const inner of s.body) visit(inner);
        break;
      case "IfStmt":
        visit(s.consequent);
        if (s.alternate) visit(s.alternate);
        break;
      case "ForStmt":
        if (s.init && "kind" in s.init && s.init.type === "VarDecl") visit(s.init);
        visit(s.body);
        break;
      case "ForIterStmt":
        if (s.varKind === "var") collectPatternNames(s.target, names);
        visit(s.body);
        break;
      case "WhileStmt":
      case "DoWhileStmt":
        visit(s.body);
        break;
      case "TryStmt":
        for (const inner of s.block) visit(inner);
        if (s.catchBody) for (const inner of s.catchBody) visit(inner);
        if (s.finalizer) for (const inner of s.finalizer) visit(inner);
        break;
      case "SwitchStmt":
        for (const c of s.cases) {
          for (const inner of c.consequent) visit(inner);
        }
        break;
      default:
        // Do not descend into nested FunctionDecl
        break;
    }
  };
  for (const s of stmts) visit(s);
  for (const name of names) {
    if (!env.has(name)) {
      env.declareVar(name, undefined);
    }
  }
}

function toIterableArray(value: unknown, line: number): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    if (value.length > MAX_ARRAY_ALLOC) {
      throw new ScriptError(`Iterable length limit exceeded (${MAX_ARRAY_ALLOC})`, line, "runtime");
    }
    return Array.from(value);
  }
  if (value !== null && value !== undefined && typeof value === "object") {
    const iterFn = (value as Record<symbol, unknown>)[Symbol.iterator];
    if (typeof iterFn === "function") {
      const out: unknown[] = [];
      for (const item of value as Iterable<unknown>) {
        out.push(item);
        if (out.length > MAX_ARRAY_ALLOC) {
          throw new ScriptError(
            `Iterable length limit exceeded (${MAX_ARRAY_ALLOC})`,
            line,
            "runtime",
          );
        }
      }
      return out;
    }
  }
  throw new ScriptError(`TypeError: Value is not iterable.`, line, "runtime");
}

function assertSafePropName(propName: string, line: number): void {
  if (BLOCKED_PROPERTIES.has(propName)) {
    throw new ScriptError(
      `Access to property "${propName}" is blocked in the Kandl Script sandbox.`,
      line,
      "runtime",
    );
  }
}

function getProperty(obj: unknown, key: unknown, line: number): unknown {
  if (obj === null || obj === undefined) {
    throw new ScriptError(
      `TypeError: Cannot read properties of ${String(obj)} (reading "${String(key)}").`,
      line,
      "runtime",
    );
  }
  const propName = String(key);
  assertSafePropName(propName, line);
  return (obj as Record<string, unknown>)[propName];
}

function setProperty(obj: unknown, key: unknown, value: unknown, line: number): unknown {
  if (obj === null || obj === undefined || (typeof obj !== "object" && typeof obj !== "function")) {
    throw new ScriptError(
      `TypeError: Cannot set properties of ${String(obj)} (setting "${String(key)}").`,
      line,
      "runtime",
    );
  }
  const propName = String(key);
  assertSafePropName(propName, line);
  if (Array.isArray(obj) && propName === "length") {
    const len = Number(value);
    if (!Number.isInteger(len) || len < 0 || len > MAX_ARRAY_ALLOC) {
      throw new ScriptError(
        `Array length limit exceeded (${MAX_ARRAY_ALLOC} items)`,
        line,
        "runtime",
      );
    }
  }
  assertStringWithinCap(value, line);
  (obj as Record<string, unknown>)[propName] = value;
  return value;
}

function wrapThisCallable(
  invoke: (
    thisArg: unknown,
    args: unknown[],
    selfFn: (...a: unknown[]) => unknown,
  ) => unknown,
): (...args: unknown[]) => unknown {
  const callable = function (this: unknown, ...args: unknown[]): unknown {
    return invoke(this, args, callable);
  };
  return callable;
}

class Evaluator {
  private steps = 0;
  private callDepth = 0;
  private readonly maxSteps: number;

  constructor(maxSteps = MAX_STEPS) {
    this.maxSteps = maxSteps;
  }

  private tick(line: number): void {
    this.steps++;
    if (this.steps > this.maxSteps) {
      throw new ScriptError(
        "Execution step limit exceeded (possible infinite loop)",
        line,
        "runtime",
      );
    }
  }

  run(program: readonly Stmt[], rootEnv: Environment): void {
    this.execStatementList(program, rootEnv, true);
  }

  private execStatementList(
    stmts: readonly Stmt[],
    env: Environment,
    isFunctionOrProgram: boolean,
  ): Signal {
    if (isFunctionOrProgram) {
      hoistVarDeclsInStmts(stmts, env);
    }
    // Hoist function declarations within the block / program
    for (const stmt of stmts) {
      if (stmt.type === "FunctionDecl") {
        const fn = this.createClosure(stmt.params, stmt.body, true, env, false, stmt.name, stmt.line);
        env.defineFunction(stmt.name, fn);
      }
    }

    for (const stmt of stmts) {
      if (stmt.type === "FunctionDecl") continue;
      const sig = this.execStmt(stmt, env);
      if (sig.type !== "normal") return sig;
    }
    return NORMAL;
  }

  private execStmt(stmt: Stmt, env: Environment): Signal {
    this.tick(stmt.line);

    switch (stmt.type) {
      case "EmptyStmt":
        return NORMAL;

      case "BlockStmt": {
        const blockEnv = new Environment(env, false);
        return this.execStatementList(stmt.body, blockEnv, false);
      }

      case "VarDecl": {
        for (const decl of stmt.declarations) {
          const val = decl.init ? this.evalExpr(decl.init, env) : undefined;
          this.bindPattern(decl.pattern, val, env, stmt.kind, decl.line);
        }
        return NORMAL;
      }

      case "ExprStmt":
        this.evalExpr(stmt.expression, env);
        return NORMAL;

      case "IfStmt": {
        const cond = this.evalExpr(stmt.test, env);
        if (cond) {
          return this.execStmt(stmt.consequent, env);
        }
        if (stmt.alternate) {
          return this.execStmt(stmt.alternate, env);
        }
        return NORMAL;
      }

      case "ForStmt":
        return this.execForStmt(stmt, env);

      case "ForIterStmt":
        return this.execForIterStmt(stmt, env);

      case "WhileStmt": {
        while (true) {
          this.tick(stmt.line);
          if (!this.evalExpr(stmt.test, env)) break;
          const sig = this.execStmt(stmt.body, env);
          if (sig.type === "break") break;
          if (sig.type === "return") return sig;
        }
        return NORMAL;
      }

      case "DoWhileStmt": {
        while (true) {
          this.tick(stmt.line);
          const sig = this.execStmt(stmt.body, env);
          if (sig.type === "break") break;
          if (sig.type === "return") return sig;
          if (!this.evalExpr(stmt.test, env)) break;
        }
        return NORMAL;
      }

      case "BreakStmt":
        return { type: "break" };

      case "ContinueStmt":
        return { type: "continue" };

      case "ReturnStmt": {
        const value = stmt.argument ? this.evalExpr(stmt.argument, env) : undefined;
        return { type: "return", value };
      }

      case "ThrowStmt": {
        const thrown = this.evalExpr(stmt.argument, env);
        throw new ThrownValue(thrown, stmt.line);
      }

      case "TryStmt":
        return this.execTryStmt(stmt, env);

      case "SwitchStmt":
        return this.execSwitchStmt(stmt, env);

      case "FunctionDecl": {
        const fn = this.createClosure(stmt.params, stmt.body, true, env, false, stmt.name, stmt.line);
        env.defineFunction(stmt.name, fn);
        return NORMAL;
      }
    }
  }

  private execForStmt(
    stmt: Extract<Stmt, { readonly type: "ForStmt" }>,
    env: Environment,
  ): Signal {
    const loopOuterEnv = new Environment(env, false);
    const perIterNames: string[] = [];

    if (stmt.init) {
      if ("kind" in stmt.init && stmt.init.type === "VarDecl") {
        this.execStmt(stmt.init, loopOuterEnv);
        if (stmt.init.kind === "let" || stmt.init.kind === "const") {
          for (const d of stmt.init.declarations) {
            collectPatternNames(d.pattern, perIterNames);
          }
        }
      } else {
        this.evalExpr(stmt.init as Expr, loopOuterEnv);
      }
    }

    let iterEnv =
      perIterNames.length > 0
        ? loopOuterEnv.cloneBindings(perIterNames, env)
        : loopOuterEnv;

    while (true) {
      this.tick(stmt.line);
      if (stmt.test && !this.evalExpr(stmt.test, iterEnv)) break;

      const sig = this.execStmt(stmt.body, iterEnv);
      if (sig.type === "break") break;
      if (sig.type === "return") return sig;

      if (perIterNames.length > 0) {
        iterEnv = iterEnv.cloneBindings(perIterNames, env);
      }
      if (stmt.update) {
        this.evalExpr(stmt.update, iterEnv);
      }
    }
    return NORMAL;
  }

  private execForIterStmt(
    stmt: Extract<Stmt, { readonly type: "ForIterStmt" }>,
    env: Environment,
  ): Signal {
    const rightVal = this.evalExpr(stmt.right, env);

    let items: unknown[];
    if (stmt.mode === "of") {
      items = toIterableArray(rightVal, stmt.line);
    } else {
      if (rightVal === null || rightVal === undefined) {
        return NORMAL;
      }
      items = Object.keys(rightVal as object).filter((k) => !BLOCKED_PROPERTIES.has(k));
    }

    for (const item of items) {
      this.tick(stmt.line);
      const iterEnv = new Environment(env, false);
      const bindMode = stmt.varKind ?? "assign";
      this.bindPattern(stmt.target, item, iterEnv, bindMode, stmt.line);

      const sig = this.execStmt(stmt.body, iterEnv);
      if (sig.type === "break") break;
      if (sig.type === "return") return sig;
    }
    return NORMAL;
  }

  private execTryStmt(
    stmt: Extract<Stmt, { readonly type: "TryStmt" }>,
    env: Environment,
  ): Signal {
    let sig: Signal = NORMAL;
    let uncaught: unknown = null;
    let hasUncaught = false;

    try {
      const tryEnv = new Environment(env, false);
      sig = this.execStatementList(stmt.block, tryEnv, false);
    } catch (err) {
      // Never swallow sandbox step-limit or syntax errors!
      if (err instanceof ScriptError && err.message.startsWith("Execution step limit")) {
        throw err;
      }
      if (stmt.catchBody) {
        const catchEnv = new Environment(env, false);
        const caughtVal =
          err instanceof ThrownValue
            ? err.value
            : err instanceof ScriptError
              ? new Error(err.message)
              : err;
        if (stmt.catchParam) {
          this.bindPattern(stmt.catchParam, caughtVal, catchEnv, "let", stmt.line);
        }
        try {
          sig = this.execStatementList(stmt.catchBody, catchEnv, false);
        } catch (catchErr) {
          uncaught = catchErr;
          hasUncaught = true;
        }
      } else {
        uncaught = err;
        hasUncaught = true;
      }
    } finally {
      if (stmt.finalizer) {
        const finEnv = new Environment(env, false);
        const finSig = this.execStatementList(stmt.finalizer, finEnv, false);
        if (finSig.type !== "normal") {
          sig = finSig;
          hasUncaught = false;
        }
      }
    }

    if (hasUncaught) throw uncaught;
    return sig;
  }

  private execSwitchStmt(
    stmt: Extract<Stmt, { readonly type: "SwitchStmt" }>,
    env: Environment,
  ): Signal {
    const disc = this.evalExpr(stmt.discriminant, env);
    const switchEnv = new Environment(env, false);
    let matched = false;
    let defaultIdx = -1;

    for (let idx = 0; idx < stmt.cases.length; idx++) {
      const c = stmt.cases[idx]!;
      if (c.test === null) {
        defaultIdx = idx;
        continue;
      }
      if (!matched) {
        const testVal = this.evalExpr(c.test, switchEnv);
        if (testVal === disc) matched = true;
      }
      if (matched) {
        for (const s of c.consequent) {
          const sig = this.execStmt(s, switchEnv);
          if (sig.type === "break") return NORMAL;
          if (sig.type !== "normal") return sig;
        }
      }
    }

    if (!matched && defaultIdx !== -1) {
      for (let idx = defaultIdx; idx < stmt.cases.length; idx++) {
        for (const s of stmt.cases[idx]!.consequent) {
          const sig = this.execStmt(s, switchEnv);
          if (sig.type === "break") return NORMAL;
          if (sig.type !== "normal") return sig;
        }
      }
    }
    return NORMAL;
  }

  private bindPattern(
    pattern: Pattern,
    value: unknown,
    env: Environment,
    mode: VarKind | "assign",
    line: number,
  ): void {
    switch (pattern.type) {
      case "IdentifierPattern":
        if (mode === "assign") {
          env.assign(pattern.name, value, line);
        } else {
          env.declare(pattern.name, value, mode, line);
        }
        return;

      case "AssignPattern": {
        const resolved = value === undefined ? this.evalExpr(pattern.right, env) : value;
        this.bindPattern(pattern.left, resolved, env, mode, pattern.line);
        return;
      }

      case "ArrayPattern": {
        const items = toIterableArray(value, pattern.line);
        for (let idx = 0; idx < pattern.elements.length; idx++) {
          const el = pattern.elements[idx];
          if (el) {
            this.bindPattern(el, items[idx], env, mode, el.line);
          }
        }
        if (pattern.rest) {
          this.bindPattern(pattern.rest, items.slice(pattern.elements.length), env, mode, pattern.rest.line);
        }
        return;
      }

      case "ObjectPattern": {
        if (value === null || value === undefined) {
          throw new ScriptError(
            `TypeError: Cannot destructure property of ${String(value)}.`,
            pattern.line,
            "runtime",
          );
        }
        const usedKeys = new Set<string>();
        for (const prop of pattern.properties) {
          const key = prop.computedKey
            ? String(this.evalExpr(prop.computedKey, env))
            : prop.key;
          assertSafePropName(key, prop.line);
          usedKeys.add(key);
          const propVal = getProperty(value, key, prop.line);
          this.bindPattern(prop.target, propVal, env, mode, prop.line);
        }
        if (pattern.rest) {
          const restObj: Record<string, unknown> = {};
          if (typeof value === "object") {
            const rec = value as Record<string, unknown>;
            for (const k of Object.keys(rec)) {
              if (!usedKeys.has(k) && !BLOCKED_PROPERTIES.has(k)) {
                restObj[k] = rec[k];
              }
            }
          }
          this.bindPattern(pattern.rest, restObj, env, mode, pattern.rest.line);
        }
        return;
      }
    }
  }

  private createClosure(
    params: ParamList,
    body: readonly Stmt[] | Expr,
    isBlock: boolean,
    closureEnv: Environment,
    isArrow: boolean,
    funcName: string | null,
    defLine: number,
  ): (...args: unknown[]) => unknown {
    return wrapThisCallable((thisArg, args, selfFn) => {
      this.tick(defLine);
      if (this.callDepth >= MAX_CALL_DEPTH) {
        throw new ScriptError("RangeError: Maximum call stack size exceeded.", defLine, "runtime");
      }
      this.callDepth++;
      try {
        const fnEnv = new Environment(closureEnv, true);
        if (!isArrow) {
          fnEnv.declare("this", thisArg, "const", defLine);
          if (funcName) {
            fnEnv.defineFunction(funcName, selfFn);
          }
        }
        for (let idx = 0; idx < params.params.length; idx++) {
          const param = params.params[idx]!;
          this.bindPattern(param, args[idx], fnEnv, "let", param.line);
        }
        if (params.rest) {
          this.bindPattern(
            params.rest,
            args.slice(params.params.length),
            fnEnv,
            "let",
            params.rest.line,
          );
        }

        if (isBlock) {
          const sig = this.execStatementList(body as readonly Stmt[], fnEnv, true);
          return sig.type === "return" ? sig.value : undefined;
        }
        return this.evalExpr(body as Expr, fnEnv);
      } finally {
        this.callDepth--;
      }
    });
  }

  private evalArgs(args: readonly ArgNode[], env: Environment): unknown[] {
    const out: unknown[] = [];
    for (const arg of args) {
      if (arg.kind === "spread") {
        const items = toIterableArray(this.evalExpr(arg.expr, env), arg.line);
        for (const item of items) out.push(item);
      } else {
        out.push(this.evalExpr(arg.expr, env));
      }
    }
    return out;
  }

  private evalChain(expr: Expr, env: Environment): unknown {
    if (expr.type === "MemberExpr") {
      const obj = this.evalChain(expr.object, env);
      if (obj === SHORT_CIRCUIT) return SHORT_CIRCUIT;
      if (expr.optional && (obj === null || obj === undefined)) {
        return SHORT_CIRCUIT;
      }
      const key = expr.computed ? this.evalExpr(expr.computedExpr!, env) : expr.property;
      return getProperty(obj, key, expr.line);
    }

    if (expr.type === "CallExpr") {
      this.tick(expr.line);
      let fn: unknown;
      let thisArg: unknown = undefined;

      if (expr.callee.type === "MemberExpr") {
        const obj = this.evalChain(expr.callee.object, env);
        if (obj === SHORT_CIRCUIT) return SHORT_CIRCUIT;
        if (expr.callee.optional && (obj === null || obj === undefined)) {
          return SHORT_CIRCUIT;
        }
        const key = expr.callee.computed
          ? this.evalExpr(expr.callee.computedExpr!, env)
          : expr.callee.property;
        fn = getProperty(obj, key, expr.callee.line);
        thisArg = obj;
      } else {
        fn = this.evalChain(expr.callee, env);
        if (fn === SHORT_CIRCUIT) return SHORT_CIRCUIT;
      }

      if (expr.optional && (fn === null || fn === undefined)) {
        return SHORT_CIRCUIT;
      }
      if (typeof fn !== "function") {
        throw new ScriptError(`TypeError: Callee is not a function.`, expr.line, "runtime");
      }
      const args = this.evalArgs(expr.args, env);
      return this.invokeCallable(fn as (...a: unknown[]) => unknown, thisArg, args, expr.line);
    }

    return this.evalExpr(expr, env);
  }

  private invokeCallable(
    fn: (...args: unknown[]) => unknown,
    thisArg: unknown,
    args: unknown[],
    line: number,
  ): unknown {
    // Native allocation bombs the step counter cannot see: pre-check the
    // known string/array amplifiers before they allocate.
    const nativeFn = fn as unknown;
    if (
      nativeFn === String.prototype.repeat ||
      nativeFn === String.prototype.padStart ||
      nativeFn === String.prototype.padEnd
    ) {
      const count = Number(args[0]);
      const base = typeof thisArg === "string" ? thisArg.length : 0;
      const projected =
        nativeFn === String.prototype.repeat ? base * count : Math.max(base, count);
      if (!Number.isFinite(projected) || projected > MAX_STRING_LENGTH) {
        throw new ScriptError(
          `String length limit exceeded (${MAX_STRING_LENGTH} chars)`,
          line,
          "runtime",
        );
      }
    }
    try {
      const result = Reflect.apply(fn, thisArg, args);
      assertStringWithinCap(result, line);
      assertArrayWithinCap(result, line);
      return result;
    } catch (err) {
      if (err instanceof ScriptError || err instanceof ThrownValue) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new ScriptError(msg, line, "runtime");
    }
  }

  private evalExpr(expr: Expr, env: Environment): unknown {
    switch (expr.type) {
      case "Literal":
        return expr.value;

      case "Identifier":
        return env.get(expr.name, expr.line);

      case "TemplateLiteral": {
        let out = expr.quasis[0] ?? "";
        for (let idx = 0; idx < expr.expressions.length; idx++) {
          const val = this.evalExpr(expr.expressions[idx]!, env);
          out += String(val);
          out += expr.quasis[idx + 1] ?? "";
          assertStringWithinCap(out, expr.line);
        }
        return out;
      }

      case "ArrayLiteral": {
        const arr: unknown[] = [];
        for (const el of expr.elements) {
          if (el === null) {
            arr.push(undefined);
          } else if (el.kind === "spread") {
            const items = toIterableArray(this.evalExpr(el.expr, env), el.line);
            for (const item of items) arr.push(item);
          } else {
            arr.push(this.evalExpr(el.expr, env));
          }
        }
        return arr;
      }

      case "ObjectLiteral": {
        const obj: Record<string, unknown> = {};
        for (const prop of expr.properties) {
          if (prop.kind === "spread") {
            const src = this.evalExpr(prop.argument, env);
            if (src !== null && src !== undefined && typeof src === "object") {
              const rec = src as Record<string, unknown>;
              for (const k of Object.keys(rec)) {
                assertSafePropName(k, prop.line);
                obj[k] = rec[k];
              }
            }
          } else {
            const key = prop.computedKey
              ? String(this.evalExpr(prop.computedKey, env))
              : prop.key;
            assertSafePropName(key, prop.line);
            obj[key] = this.evalExpr(prop.value, env);
          }
        }
        return obj;
      }

      case "FunctionExpr":
        return this.createClosure(expr.params, expr.body, true, env, false, expr.name, expr.line);

      case "ArrowExpr":
        return this.createClosure(expr.params, expr.body, expr.isBlock, env, true, null, expr.line);

      case "ChainExpr": {
        const res = this.evalChain(expr.expression, env);
        return res === SHORT_CIRCUIT ? undefined : res;
      }

      case "MemberExpr": {
        const obj = this.evalExpr(expr.object, env);
        if (expr.optional && (obj === null || obj === undefined)) {
          return undefined;
        }
        const key = expr.computed ? this.evalExpr(expr.computedExpr!, env) : expr.property;
        return getProperty(obj, key, expr.line);
      }

      case "CallExpr": {
        this.tick(expr.line);
        let fn: unknown;
        let thisArg: unknown = undefined;

        if (expr.callee.type === "MemberExpr") {
          const obj = this.evalExpr(expr.callee.object, env);
          if (expr.callee.optional && (obj === null || obj === undefined)) {
            return undefined;
          }
          const key = expr.callee.computed
            ? this.evalExpr(expr.callee.computedExpr!, env)
            : expr.callee.property;
          fn = getProperty(obj, key, expr.callee.line);
          thisArg = obj;
        } else {
          fn = this.evalExpr(expr.callee, env);
        }

        if (expr.optional && (fn === null || fn === undefined)) {
          return undefined;
        }
        if (typeof fn !== "function") {
          throw new ScriptError(`TypeError: Callee is not a function.`, expr.line, "runtime");
        }
        const args = this.evalArgs(expr.args, env);
        return this.invokeCallable(fn as (...a: unknown[]) => unknown, thisArg, args, expr.line);
      }

      case "NewExpr": {
        this.tick(expr.line);
        const callee = this.evalExpr(expr.callee, env);
        const args = this.evalArgs(expr.args, env);
        if (callee === SafeErrorCtor) {
          return SafeErrorCtor(args[0]);
        }
        if (callee === SAFE_ARRAY) {
          return this.invokeCallable(SAFE_ARRAY, undefined, args, expr.line);
        }
        throw new ScriptError(
          `TypeError: Constructor is not permitted in the Kandl Script sandbox.`,
          expr.line,
          "runtime",
        );
      }

      case "UnaryExpr": {
        if (expr.operator === "typeof") {
          if (expr.argument.type === "Identifier" && !env.has(expr.argument.name)) {
            return "undefined";
          }
          return typeof this.evalExpr(expr.argument, env);
        }
        const val = this.evalExpr(expr.argument, env);
        switch (expr.operator) {
          case "-":
            return -(val as number);
          case "+":
            return +(val as number);
          case "!":
            return !val;
          case "~":
            return ~(val as number);
          case "void":
            return undefined;
        }
        return undefined;
      }

      case "UpdateExpr": {
        const delta = expr.operator === "++" ? 1 : -1;
        if (expr.argument.type === "Identifier") {
          const oldVal = Number(env.get(expr.argument.name, expr.line));
          const newVal = oldVal + delta;
          env.assign(expr.argument.name, newVal, expr.line);
          return expr.prefix ? newVal : oldVal;
        }
        if (expr.argument.type === "MemberExpr") {
          const obj = this.evalExpr(expr.argument.object, env);
          const key = expr.argument.computed
            ? this.evalExpr(expr.argument.computedExpr!, env)
            : expr.argument.property;
          const oldVal = Number(getProperty(obj, key, expr.line));
          const newVal = oldVal + delta;
          setProperty(obj, key, newVal, expr.line);
          return expr.prefix ? newVal : oldVal;
        }
        throw new ScriptError("Invalid update target.", expr.line, "runtime");
      }

      case "BinaryExpr": {
        const left = this.evalExpr(expr.left, env);
        const right = this.evalExpr(expr.right, env);
        switch (expr.operator) {
          case "+": {
            const sum = (left as number) + (right as number);
            assertStringWithinCap(sum, expr.line);
            return sum;
          }
          case "-":
            return (left as number) - (right as number);
          case "*":
            return (left as number) * (right as number);
          case "/":
            return (left as number) / (right as number);
          case "%":
            return (left as number) % (right as number);
          case "**":
            return (left as number) ** (right as number);
          case "<":
            return (left as number) < (right as number);
          case "<=":
            return (left as number) <= (right as number);
          case ">":
            return (left as number) > (right as number);
          case ">=":
            return (left as number) >= (right as number);
          case "===":
            return left === right;
          case "!==":
            return left !== right;
          case "==":
            // eslint-disable-next-line eqeqeq
            return left == right;
          case "!=":
            // eslint-disable-next-line eqeqeq
            return left != right;
          case "&":
            return (left as number) & (right as number);
          case "|":
            return (left as number) | (right as number);
          case "^":
            return (left as number) ^ (right as number);
          case "<<":
            return (left as number) << (right as number);
          case ">>":
            return (left as number) >> (right as number);
          case ">>>":
            return (left as number) >>> (right as number);
          case "in": {
            if (right === null || right === undefined || typeof right !== "object") {
              throw new ScriptError(
                `TypeError: Cannot use "in" operator to search in ${String(right)}.`,
                expr.line,
                "runtime",
              );
            }
            const key = String(left);
            assertSafePropName(key, expr.line);
            return key in right;
          }
          case "instanceof": {
            if (right === SafeErrorCtor) return left instanceof Error;
            if (right === SAFE_ARRAY) return Array.isArray(left);
            if (typeof right !== "function") {
              throw new ScriptError(
                `TypeError: Right-hand side of "instanceof" is not callable.`,
                expr.line,
                "runtime",
              );
            }
            return left instanceof (right as new (...args: unknown[]) => unknown);
          }
          default:
            throw new ScriptError(`Unsupported binary operator "${expr.operator}".`, expr.line, "runtime");
        }
      }

      case "LogicalExpr": {
        const left = this.evalExpr(expr.left, env);
        if (expr.operator === "&&") {
          return left ? this.evalExpr(expr.right, env) : left;
        }
        if (expr.operator === "||") {
          return left ? left : this.evalExpr(expr.right, env);
        }
        // `??`
        return left !== null && left !== undefined ? left : this.evalExpr(expr.right, env);
      }

      case "ConditionalExpr":
        return this.evalExpr(expr.test, env)
          ? this.evalExpr(expr.consequent, env)
          : this.evalExpr(expr.alternate, env);

      case "AssignExpr": {
        if (expr.destructuringTarget) {
          const val = this.evalExpr(expr.right, env);
          this.bindPattern(expr.destructuringTarget, val, env, "assign", expr.line);
          return val;
        }

        const applyOp = (op: string, cur: unknown, evalRight: () => unknown): unknown => {
          switch (op) {
            case "=":
              return evalRight();
            case "+=": {
              const sum = (cur as number) + (evalRight() as number);
              assertStringWithinCap(sum, expr.line);
              return sum;
            }
            case "-=":
              return (cur as number) - (evalRight() as number);
            case "*=":
              return (cur as number) * (evalRight() as number);
            case "/=":
              return (cur as number) / (evalRight() as number);
            case "%=":
              return (cur as number) % (evalRight() as number);
            case "**=":
              return (cur as number) ** (evalRight() as number);
            case "<<=":
              return (cur as number) << (evalRight() as number);
            case ">>=":
              return (cur as number) >> (evalRight() as number);
            case "&&=":
              return cur ? evalRight() : cur;
            case "||=":
              return cur ? cur : evalRight();
            case "??=":
              return cur !== null && cur !== undefined ? cur : evalRight();
            default:
              throw new ScriptError(`Unsupported assignment operator "${op}".`, expr.line, "runtime");
          }
        };

        if (expr.left.type === "Identifier") {
          const name = expr.left.name;
          if (expr.operator === "=") {
            const val = this.evalExpr(expr.right, env);
            return env.assign(name, val, expr.line);
          }
          const cur = env.get(name, expr.line);
          const next = applyOp(expr.operator, cur, () => this.evalExpr(expr.right, env));
          return env.assign(name, next, expr.line);
        }

        if (expr.left.type === "MemberExpr") {
          const obj = this.evalExpr(expr.left.object, env);
          const key = expr.left.computed
            ? this.evalExpr(expr.left.computedExpr!, env)
            : expr.left.property;
          if (expr.operator === "=") {
            const val = this.evalExpr(expr.right, env);
            return setProperty(obj, key, val, expr.line);
          }
          const cur = getProperty(obj, key, expr.line);
          const next = applyOp(expr.operator, cur, () => this.evalExpr(expr.right, env));
          return setProperty(obj, key, next, expr.line);
        }

        throw new ScriptError("Invalid assignment target.", expr.line, "runtime");
      }

      case "SequenceExpr": {
        let last: unknown = undefined;
        for (const sub of expr.expressions) {
          last = this.evalExpr(sub, env);
        }
        return last;
      }
    }
  }
}

// ── Public Entry Point ───────────────────────────────────────────────────────

/**
 * Lex, parse, and execute a Kandl Script string against a whitelisted set of
 * root bindings with zero `eval` / `new Function` usage.
 *
 * Throws `ScriptError` with an exact 1-based `line` and `kind` ("syntax" | "runtime")
 * on any parse error, runtime error, sandbox violation, or step-limit breach.
 */
export function evaluateScript(
  code: string,
  bindings: Readonly<Record<string, unknown>>,
  maxSteps = MAX_STEPS,
): void {
  if (code.length > MAX_SOURCE_LENGTH) {
    throw new ScriptError(
      `Script source too large (${code.length} > ${MAX_SOURCE_LENGTH} chars)`,
      1,
      "syntax",
    );
  }
  const tokens = lex(code);
  const parser = new Parser(tokens);
  const program = parser.parseProgram();

  const rootEnv = new Environment(null, true);

  // Whitelisted safe JS built-ins
  const safeBuiltins: Record<string, unknown> = {
    Math,
    Number,
    String,
    Boolean,
    Array: SAFE_ARRAY,
    Object: SAFE_OBJECT,
    Error: SafeErrorCtor,
    isFinite,
    isNaN,
    parseFloat,
    parseInt,
    Infinity,
    NaN,
    undefined,
  };

  for (const [k, v] of Object.entries(safeBuiltins)) {
    rootEnv.declare(k, v, "const", 1);
  }
  for (const [k, v] of Object.entries(bindings)) {
    rootEnv.declare(k, v, "const", 1);
  }

  const evaluator = new Evaluator(maxSteps);
  try {
    evaluator.run(program, rootEnv);
  } catch (err) {
    if (err instanceof ScriptError) throw err;
    if (err instanceof ThrownValue) {
      const msg = err.value instanceof Error ? err.value.message : String(err.value);
      throw new ScriptError(msg, err.line, "runtime");
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new ScriptError(msg, 1, "runtime");
  }
}
