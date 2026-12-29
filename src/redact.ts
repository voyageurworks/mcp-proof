/**
 * What is hidden in the server command before it goes into the record, in notes and in printed text.
 *
 * Two kinds of thing are found by certain knowledge: values given with --env, and this computer's home folder. The rest is found by
 * what it looks like: a name that says "secret" (flag, NAME=value, header, URL parameter), a login in a URL, a known token prefix, a
 * long random-looking word. A secret that looks like an ordinary word after an ordinary flag is not recognised. README.md and
 * docs/how-it-works.md say so; keep them in step with this file.
 */
const SECRET_PART = /token|key(?!board|word)|secret|passw|passphrase|passcode|auth(?!or(?!i[sz]))|credential|bearer|cookie|session|signature|jwt|dsn|conn(ection)?[-_]?str/i;
const SECRET_WORDS = new Set(["pat", "pwd", "pw", "pass", "sig", "sas", "pin", "otp", "cred", "creds"]);
const isSecretName = (name: string): boolean => SECRET_PART.test(name) || name.split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).some(word => SECRET_WORDS.has(word.toLowerCase()));
/** In a URL these are used for secrets too. Elsewhere they are ordinary words. */
const isSecretParameter = (name: string): boolean => isSecretName(name) || /^(code|hmac|sign|access)$/i.test(name);

const HEADER_FLAG = /^(-H|--(?:[\w-]+-)?headers?)$/i;
const LOGIN_FLAG = /^(-u|--(?:proxy-)?user|--userpwd)$/;
const PACKAGE = /^@[a-z0-9~._-]+\/[a-z0-9~._-]+(@[\w.^~<>=*+-]+)?$/i;

/** A home folder in the usual place, with the name of its owner, however the slashes are written; also when it isn't this computer's. */
const HOME = /(?<=^-[A-Za-z]|(?<![\w.~-]))(?:\\{2,4}[^\\/\s"']+[\\/]+(?:[^\\/\s"']+[\\/]+)??|[A-Za-z]:[\\/]+|(?<!:\/)(?:\/mnt)?\/[A-Za-z]\/|(?:\/var)?[\\/]+)(?:Users|home)(?:\\+[^\\/"'<>|:*?\r\n]+|\/+(?:(?<=[A-Za-z]:\/+Users\/+)[^\\/"'<>|:*?\r\n]+|[^\\/"'\s:;,]+))/gi;

const REDACTED = "<redacted>";
const ENV_VALUE = "<env value>";
type Span = { from: number; to: number; as: string };
export interface Known { envValues?: string[]; home?: string }

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Finds what looks like a secret inside one argument, whatever stands before it. */
function secretSpans(arg: string): Span[] {
  const spans: Span[] = [];
  const hide = (from: number, to: number) => { if (to > from) spans.push({ from, to, as: REDACTED }); };
  /** `Name: value` keeps the name; anything else in a header's place is hidden whole. */
  const hideHeader = (from: number) => hide(from + (/^\s*[\w-]+\s*:\s*/.exec(arg.slice(from))?.[0].length ?? 0), arg.length);

  // The whole argument is NAME=value, --name=value, --name:value or a header.
  const whole = /^((?:-{1,2}|\/)?[\w.-]+)(\s*=\s*|\s*:\s*(?!\/\/))/.exec(arg);
  if (whole && isSecretName(whole[1]!) && (whole[2]!.includes("=") || /^[-/]|^[\w-]+$/.test(whole[1]!))) hide(whole[0].length, arg.length);
  if (whole && HEADER_FLAG.test(whole[1]!)) hide(whole[0].length, arg.length);
  if (/^-H./.test(arg)) hideHeader(2);

  // A command line in one argument (sh -c "..."): after a flag that takes a secret, everything to the end.
  for (const match of arg.matchAll(/(?<![\w-])(-{1,2}[A-Za-z][\w-]*)\s+(?=\S)/g)) {
    const flag = match[1]!;
    if (!/^--no-/.test(flag) && isSecretName(flag) || HEADER_FLAG.test(flag) || LOGIN_FLAG.test(flag)) { hide(match.index + match[0].length, arg.length); break; }
  }

  const urls: Array<[number, number]> = [];
  for (const match of arg.matchAll(/(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi)) {
    const url = match[0];
    const start = match.index;
    urls.push([start, start + url.length]);
    // The login is everything up to the last @ of the host part; a password may hold a / or ? that was not encoded.
    for (const login of [/^[^:]+:\/\/[^/?#]*@/.exec(url), /^[^:]+:\/\/[^:/?#@]+:(?!\d+(?:[/?#]|$)).*@/.exec(url)]) if (login) hide(start + url.indexOf("://") + 3, start + login[0].length - 1);
    // A webhook address has its secret in the path.
    for (const part of url.matchAll(/(?<=[/:])(?=[A-Za-z_]*\d)(?=\d*[A-Za-z_])\w{20,}(?=[/?#]|$)/g)) hide(start + part.index, start + part.index + part[0].length);
    for (const parameter of url.matchAll(/([?&#;])([^=&#;?]+)=([^&#;]*)/g)) {
      const from = start + parameter.index + parameter[0].length - parameter[3]!.length;
      const random = /^(?=.*\d)(?=.*[A-Za-z])[\w.~+/=%-]{16,}$/.test(parameter[3]!);
      if (random || isSecretParameter(parameter[2]!)) hide(from, from + parameter[3]!.length);
    }
  }
  const inUrl = (at: number) => urls.some(([from, to]) => at >= from && at < to);

  // user:password@host without a scheme. Not a package alias, an image with its digest, a host with a port or a drive letter.
  for (const match of arg.matchAll(/(?<=^|[\s=,"'])(?!(?:npm|jsr|github|gitlab|bitbucket|git|file|link|workspace|docker|oci|pkg):)[^\s:/@=,"'\\]{2,}:(?!\/\/|\d+[/?#])[^\s@"']+(?=@(?!sha256:))/gi)) if (!inUrl(match.index)) hide(match.index, match.index + match[0].length);
  // name=value or "name": "value" anywhere, as in a connection string or JSON.
  for (const match of arg.matchAll(/(?<![\w.-])([\w.-]+)(?:["']\s*[=:]\s*|\s*=\s*|:\s+)(?=("(?:[^"\\]|\\.)*"?|'[^']*'?|[^;]+))/g)) {
    // The value is only looked at, not used up: it may hold the next name.
    if (inUrl(match.index) || !isSecretName(match[1]!)) continue;
    const quoted = /^["']/.test(match[2]!) ? 1 : 0;
    const from = match.index + match[0].length;
    hide(from + quoted, from + match[2]!.length - (quoted && match[2]!.length > 1 && match[2]!.endsWith(match[2]![0]!) ? 1 : 0));
  }
  for (const match of arg.matchAll(/\b(?:Bearer|Basic|Digest)\s+([^"']+)/gi)) hide(match.index + match[0].length - match[1]!.length, match.index + match[0].length);

  for (const match of arg.matchAll(/(?<![A-Za-z0-9])(?:sk|pk|rk|pat|ghp|gho|ghu|ghs|ghr|github_pat|glpat|npm|hf|xox[a-z]|xapp|AKIA|ASIA|AIza|eyJ)(?:(?<=AKIA|ASIA|AIza|eyJ)|[-_])[\w.-]{8,}/g)) hide(match.index, match.index + match[0].length);
  if (!PACKAGE.test(arg)) {
    const random = (text: string) => /[0-9]/.test(text) && /[A-Za-z]/.test(text);
    if (/^[A-Za-z0-9+/_=-]{32,}$/.test(arg) && random(arg)) hide(0, arg.length);
    for (const match of arg.matchAll(/(?<![A-Za-z0-9_+-])[A-Za-z0-9_+-]{32,}={0,2}/g)) if (random(match[0])) hide(match.index, match.index + match[0].length);
  }
  return spans;
}

/** Every way in which a value given with --env may be written in other text. */
const writtenAs = (value: string): string[] => {
  let encoded = value;
  try { encoded = encodeURIComponent(value); } catch { /* half a character: keep it as it is */ }
  return [...new Set([value.replaceAll("\\", "\\\\"), value, value.replaceAll("\\", "/"), value.replaceAll("/", "\\"), encoded])];
};

function knownSpans(arg: string, known: Known): Span[] {
  const spans: Span[] = [];
  for (const value of known.envValues ?? []) {
    if (value === "") continue;
    if (value.length < 3) {
      // Too short to look for everywhere: only a whole argument, or all that follows a =.
      const from = arg === value ? 0 : arg.endsWith(`=${value}`) ? arg.length - value.length : -1;
      if (from >= 0) spans.push({ from, to: arg.length, as: ENV_VALUE });
      continue;
    }
    for (const text of writtenAs(value)) for (let at = arg.indexOf(text); at >= 0; at = arg.indexOf(text, at + 1)) spans.push({ from: at, to: at + text.length, as: ENV_VALUE });
  }
  const parts = (known.home ?? "").split(/[\\/]+/).filter(Boolean);
  if (parts.length > 0) {
    const home = new RegExp(`${/^[\\/]/.test(known.home!) ? "[\\\\/]+" : ""}${parts.map(escapeRegex).join("[\\\\/]+")}(?![\\w.-])`, "gi");
    for (const match of arg.matchAll(home)) spans.push({ from: match.index, to: match.index + match[0].length, as: "~" });
  }
  for (const match of arg.matchAll(HOME)) spans.push({ from: match.index, to: match.index + match[0].length, as: "~" });
  return spans;
}

/** Spans that overlap become one, so no piece of a longer value is left beside the piece that was recognised. */
function merge(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const span of [...spans].sort((a, b) => a.from - b.from || b.to - a.to)) {
    const last = out.at(-1);
    if (!last || span.from >= last.to) { out.push({ ...span }); continue; }
    // The one that holds the other gives the name.
    if (span.to < last.to || span.to === last.to && (span.from > last.from || span.as !== REDACTED)) continue;
    last.as = span.to === last.to || last.as === "~" && span.as === "~" ? span.as : REDACTED;
    last.to = span.to;
  }
  return out;
}

function spansOf(args: string[], known: Known): Span[][] {
  let next: "all" | "header" | "login" | undefined;
  return args.map(arg => {
    const spans = [...secretSpans(arg), ...knownSpans(arg, known)];
    const colon = /^\s*[\w-]+\s*:\s*/.exec(arg);
    if (next === "all" || next === "login" && arg.includes(":") || next === "header" && !colon) spans.push({ from: 0, to: arg.length, as: REDACTED });
    else if (next === "header") spans.push({ from: colon![0].length, to: arg.length, as: REDACTED });
    // Looked at even when this argument is itself hidden: after a switch without a value, it may be the flag that has the secret.
    next = !/^-{1,2}[A-Za-z0-9_.-]+$/.test(arg) || /^--no-/.test(arg) ? undefined : HEADER_FLAG.test(arg) ? "header" : LOGIN_FLAG.test(arg) ? "login" : isSecretName(arg) ? "all" : undefined;
    return spans.filter(span => span.to > span.from);
  });
}

/** The arguments of a server command for the record: what looks like a secret, --env values and home folders are replaced. */
export function redactArgs(args: string[], known: Known = {}): string[] {
  return spansOf(args, known).map((spans, index) => {
    let out = "";
    let at = 0;
    for (const span of merge(spans)) { out += args[index]!.slice(at, span.from) + span.as; at = span.to; }
    return out + args[index]!.slice(at);
  });
}

/** The texts that redactArgs hides as secrets, to remove them from other text too. Very short ones would match everywhere. */
export function hiddenValues(args: string[], known: Known = {}): string[] {
  const hidden = spansOf(args, known).flatMap((spans, index) => [...merge(spans), ...spans].filter(span => span.as === REDACTED).map(span => args[index]!.slice(span.from, span.to)));
  return [...new Set(hidden)].filter(text => text.length >= 3);
}

/**
 * Replace every occurrence of any given private path or value with a placeholder, in either slash style, with the doubled
 * backslashes of a printed string, or as it is written in a URL. The longest goes first,
 * so one that contains another is replaced whole, whatever order they are given in. Home folders in the usual places go last.
 */
export function scrubPaths(text: string, replacements: Array<[string, string]>): string {
  let out = text;
  for (const [from, to] of [...replacements].sort((a, b) => b[0].length - a[0].length)) {
    if (!from) continue;
    for (const variant of writtenAs(from)) out = out.split(variant).join(to);
  }
  return out.replace(HOME, "~");
}
