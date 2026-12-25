export interface ToolInfo { name: string; description?: string; inputSchema?: unknown; [field: string]: unknown }
export interface ToolList { instructions: string | null; tools: ToolInfo[] }
export interface ToolDiff { added: string[]; removed: string[]; description: string[]; inputText: string[]; inputShape: string[]; details: string[]; instructions: boolean; text: boolean }

const isText = (key: string, value: unknown): boolean => (key === "description" || key === "title") && typeof value === "string";
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The same value with its object keys sorted, so that only real differences count. */
const canon = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => (isObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) ?? "";

/** Every description inside an input schema, with where it stands. */
function schemaTexts(value: unknown, at = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => schemaTexts(v, `${at}/${i}`));
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([k, v]) => (isText(k, v) ? [`${at}/${k}=${String(v)}`] : schemaTexts(v, `${at}/${k}`))).sort();
}

/**
 * An input schema without its descriptions: names, types and which inputs are required. A plain `additionalProperties: true|false`
 * is left out too: schema libraries add or drop it on their own, and it would mark every tool of a server as changed.
 */
function schemaShape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(schemaShape);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([k, v]) => !isText(k, v) && k !== "$schema" && !(k === "additionalProperties" && typeof v === "boolean")).map(([k, v]) => [k, schemaShape(v)]));
}

/**
 * What changed between two answers of the same server. Tool names must be unique in each. `details` is every other field of a tool
 * (title, hints such as readOnlyHint, output schema). `text` is true when a description or the instructions are different.
 */
export function compareTools(before: ToolList, after: ToolList): ToolDiff {
  const a = new Map(before.tools.map(t => [t.name, t]));
  const b = new Map(after.tools.map(t => [t.name, t]));
  const kept = [...a.keys()].filter(name => b.has(name));
  const differ = (pick: (t: ToolInfo) => unknown) => kept.filter(name => canon(pick(a.get(name)!)) !== canon(pick(b.get(name)!)));
  const result = {
    added: [...b.keys()].filter(name => !a.has(name)),
    removed: [...a.keys()].filter(name => !b.has(name)),
    description: differ(t => t.description ?? ""),
    inputText: differ(t => schemaTexts(t.inputSchema)),
    inputShape: differ(t => schemaShape(t.inputSchema)),
    details: differ(({ name: _name, description: _description, inputSchema: _inputSchema, ...rest }) => rest),
    instructions: (before.instructions ?? "") !== (after.instructions ?? ""),
  };
  return { ...result, text: result.description.length > 0 || result.inputText.length > 0 || result.instructions };
}
