import { describe, expect, it } from "vitest";
import { evaluateScript, MAX_SOURCE_LENGTH, ScriptError } from "../interpreter.ts";

function run(code: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  evaluateScript(code, {
    capture: (v: unknown) => {
      out.value = v;
    },
  });
  return out;
}

describe("Kandl Script sandbox resource limits", () => {
  it("rejects oversized source before lexing", () => {
    expect(() => run("x".repeat(MAX_SOURCE_LENGTH + 1))).toThrow(ScriptError);
  });

  it("blocks string doubling via += (step counter alone cannot)", () => {
    expect(() =>
      run(`let s = "aaaaaaaaaaaaaaaa"; for (let i = 0; i < 30; i++) { s += s; } capture(s);`),
    ).toThrow(/String length limit/);
  });

  it("blocks String.repeat allocation bomb", () => {
    expect(() => run(`capture("a".repeat(1000000000));`)).toThrow(/String length limit/);
  });

  it("blocks padStart allocation bomb", () => {
    expect(() => run(`capture("a".padStart(1000000000, "b"));`)).toThrow(/String length limit/);
  });

  it("blocks Array.from({length}) allocation bomb", () => {
    expect(() => run(`capture(Array.from({ length: 100000000 }));`)).toThrow(/limit/);
  });

  it("blocks sparse array length inflation", () => {
    expect(() => run(`const a = []; a.length = 100000000; capture(a);`)).toThrow(
      /Array length limit/,
    );
  });

  it("blocks __defineGetter__ prototype tampering", () => {
    expect(() =>
      run(`const o = {}; o.__defineGetter__("x", () => 1); capture(o.x);`),
    ).toThrow(/blocked/);
  });

  it("still allows normal string/array work", () => {
    const out = run(
      `capture("ab".repeat(3) + [1,2,3].map(x => x * 2).join(","));`,
    );
    expect(out.value).toBe("ababab2,4,6");
  });
});
