import { describe, expect, it } from "vitest";
import { compareTools } from "./toolDiff.js";
// @ts-expect-error: a plain ES module in scripts/, run by hand; tests are not type-checked in the build.
import { spread, step, summarize } from "../scripts/tool-drift.mjs";

const tool = (name: string, description: string, inputSchema: object = { type: "object" }) => ({ name, description, inputSchema });
const answer = (tools: object[], instructions: string | null = null) => ({ tools, instructions });

describe("compareTools: what changed between two versions", () => {
  it("finds added, removed and reworded tools", () => {
    const d = compareTools(answer([tool("a", "x"), tool("b", "y")]), answer([tool("a", "z"), tool("c", "y")]));
    expect(d).toMatchObject({ added: ["c"], removed: ["b"], description: ["a"], text: true });
  });

  it("tells reworded inputs from inputs that work differently", () => {
    const schema = (description: string, type: string) => ({ type: "object", properties: { q: { type, description } } });
    const words = compareTools(answer([tool("a", "x", schema("one", "string"))]), answer([tool("a", "x", schema("two", "string"))]));
    expect(words).toMatchObject({ inputText: ["a"], inputShape: [], text: true });
    const shape = compareTools(answer([tool("a", "x", schema("one", "string"))]), answer([tool("a", "x", schema("one", "number"))]));
    expect(shape).toMatchObject({ inputText: [], inputShape: ["a"], text: false });
  });

  it("counts an input that is itself called description as an input, not as text", () => {
    const schema = (type: string) => ({ type: "object", properties: { description: { type } } });
    expect(compareTools(answer([tool("a", "x", schema("string"))]), answer([tool("a", "x", schema("number"))]))).toMatchObject({ inputShape: ["a"], inputText: [] });
  });

  it("ignores the order of keys and of tools, and the schema dialect line", () => {
    const before = answer([tool("a", "x", { type: "object", required: ["q"] }), tool("b", "y")]);
    const after = answer([tool("b", "y"), { inputSchema: { $schema: "s", required: ["q"], type: "object" }, description: "x", name: "a" }]);
    expect(compareTools(before, after)).toEqual({ added: [], removed: [], description: [], inputText: [], inputShape: [], details: [], instructions: false, text: false });
  });

  it("ignores a plain additionalProperties switch, but not a described one", () => {
    const schema = (additionalProperties?: unknown) => ({ type: "object", ...(additionalProperties === undefined ? {} : { additionalProperties }) });
    expect(compareTools(answer([tool("a", "x", schema(false))]), answer([tool("a", "x", schema())]))).toMatchObject({ inputShape: [] });
    expect(compareTools(answer([tool("a", "x", schema({ type: "string" }))]), answer([tool("a", "x", schema({ type: "number" }))]))).toMatchObject({ inputShape: ["a"] });
  });

  it("counts changed server instructions as text", () => {
    expect(compareTools(answer([], "one"), answer([], "two"))).toMatchObject({ instructions: true, text: true });
    expect(compareTools(answer([], null), answer([], ""))).toMatchObject({ instructions: false, text: false });
  });
});

it("step names the part of the version that moved", () => {
  expect([step("1.2.3", "2.0.0"), step("1.2.3", "1.10.0"), step("0.0.9", "0.0.10")]).toEqual(["major", "minor", "patch"]);
});

it("spread keeps the first and last version and never repeats one", () => {
  expect(spread([1, 2, 3], 6)).toEqual([1, 2, 3]);
  const picked = spread(Array.from({ length: 52 }, (_, i) => i), 6);
  expect([picked[0], picked.at(-1), new Set(picked).size]).toEqual([0, 51, 6]);
});

it("summarize orders versions by number, leaves failures out and counts them", () => {
  const record = (version: string, description: string | null) => ({ package: "p", version, published: "2026-01-01", releases: 9, ...(description === null ? { error: "timeout" } : answer([tool("a", description)])) });
  const { totals, rows } = summarize([record("1.10.0", "y"), record("1.9.0", "x"), record("1.10.1", "y"), record("1.11.0", null)]);
  expect(totals).toMatchObject({ servers: 1, versions: 3, failed: 1, updates: 2, changed: 1, text: 1, steps: { minor: [1, 1], patch: [1, 0] } });
  expect(rows[0]).toMatchObject({ from: "1.9.0", to: "1.10.1", kept: 1, same: 0, textUpdates: "1 of 2" });
});
