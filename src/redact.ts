/**
 * What is hidden in the server command before it goes into the record, in notes and in printed text.
 *
 * Two kinds of thing are found by certain knowledge: values given with --env, and this computer's home folder. The rest is found by
 * what it looks like: a name that says "secret" (flag, NAME=value, header, URL parameter), a login in a URL, a known token prefix, a
 * long random-looking word. A secret that looks like an ordinary word after an ordinary flag is not recognised. README.md and
 * docs/how-it-works.md say so; keep them in step with this file.
 */
const SECRET_PART = /token|key(?!board|word)|secret|passw|passphrase|passcode|auth(?!or(?!i[sz]))|credential|bearer|cookie|session|signature|jwt|dsn|conn(ection)?[-_]?str/i;
const SECRET_WORDS = new Set(["pat", "sig", "sas", "pin", "otp", "cred", "creds"]);
/** Words that end like this are passwords (dbpass, mysqlpwd), except the ordinary ones. */
const PASSWORD_WORD = /(?<!^(?:by|com|tres|sur|over|under|en))pass$|pwd$|pw$/;
const wordsOf = (name: string): string[] => name.split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean).map(word => word.toLowerCase());
const isSecretName = (name: string): boolean => SECRET_PART.test(name.replace(/tokeni[sz](?:er|ation|e)?s?/gi, "")) || wordsOf(name).some(word => SECRET_WORDS.has(word) || PASSWORD_WORD.test(word));
/** --max-tokens and --token-limit take a number of tokens. Only a number may stay. */
const isCount = (name: string, value: string): boolean => {
  const words = wordsOf(name);
  return /^\d+$/.test(value) && (/^(?:max|min|num|total)$/.test(words[0] ?? "") && words.at(-1) === "tokens" || /^tokens?$/.test(words.at(-2) ?? "") && /^(?:limit|budget|count)$/.test(words.at(-1)!));
};
/** In a URL these are used for secrets too. Elsewhere they are ordinary words. */
const isSecretParameter = (name: string): boolean => isSecretName(name) || /^(code|hmac|sign|access)$/i.test(name);

const HEADER_FLAG = /^(-H|--(?:[\w-]+-)?headers?)$/i;
const LOGIN_FLAG = /^(-u|--(?:proxy-)?user|--userpwd)$/;
/** What `docker run -u` takes: two numbers, no login. */
const isUserId = (value: string): boolean => /^\d+:\d+$/.test(value);
const HEADER_NAME = /^\s*[\w-]+\s*:\s*/;

/** False for a name that a person made up: small words and short numbers, as in mcp-server-for-long-documents-v2. */
function looksRandom(text: string): boolean {
  if (!/[0-9]/.test(text) || !/[A-Za-z]/.test(text)) return false;
  const parts = text.split(/[-_+/=]+/).filter(Boolean);
  return parts.length < 2 || !parts.every(part => /^(?:[a-z]{1,20}\d{0,2}|\d{1,8})$/.test(part));
}
/** The rest of a word that starts like a known token. hf-mcp-server and npm-check-updates start like one too. */
const looksLikeToken = (rest: string): boolean => /[A-Z]/.test(rest) || /[a-z0-9]{16}/.test(rest) && /[0-9]/.test(rest);

// One slash or backslash, or the few in a row that JSON and shells make of one; also as written in a URL. The number has a limit, so
// that a very long row of them is not read again from each of its places.
const SLASH = "(?:[\\\\/]|%5[Cc]|%2[Ff])";
const SLASHES = `${SLASH}{1,4}`;
const COLON = "(?::|%3[Aa])";
const ANY_CASE = "(?:[Uu][Ss][Ee][Rr][Ss]|[Hh][Oo][Mm][Ee])";
const HOST = "[^\\\\/\\s\"'%]{1,80}";
/**
 * A home folder in the usual place, with the name of its owner, however the slashes are written; also when it isn't this computer's:
 * C:\Users\name, /mnt/c/Users/name, /cygdrive/c/Users/name, \\host\Users\name, //wsl.localhost/Ubuntu/home/name, /home/name, /Users/name.
 * /users/name in small letters is left alone without a drive or host, because it is a usual address in an API.
 */
const HOME = new RegExp(
  "(?<=^-[A-Za-z]|(?<![\\w.~-]))(?:"
  + `(?:[A-Za-z]${COLON}${SLASHES}|(?<!:/)(?:/mnt|/cygdrive)?/[A-Za-z]/|(?<=file:|(?<!:))${SLASH}{2,4}${HOST}${SLASHES}(?:${HOST}${SLASHES})??|\\\\{1,4})${ANY_CASE}`
  + `|(?:/var)?${SLASHES}(?:Users|home))`
  // A name on Windows may have a space; elsewhere a space ends it.
  + `(?:(?:\\\\{1,4}|%5[Cc]|(?<=(?:[A-Za-z]:|/[A-Za-z])/{1,4}[Uu]sers)/{1,4})(?:[^\\\\/"'<>|:*?\\r\\n%]|%(?!5[Cc]|2[Ff]))+|(?:/|%2[Ff]){1,4}(?:[^\\\\/"'\\s:;,%]|%(?!5[Cc]|2[Ff]))+)`, "g");

const REDACTED = "<redacted>";
const ENV_VALUE = "<env value>";
type Span = { from: number; to: number; as: string };
export interface Known { envValues?: string[]; home?: string }

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where the value that starts at `from` ends: at its closing quote, or without quotes at a ; or the end. `from` moves past the quote. */
function valueAt(arg: string, from: number): [number, number] {
  const quote = arg[from];
  // \" is JSON inside a string: its end can't be told from a quote in the value, so all the rest is hidden.
  if (quote !== '"' && quote !== "'") { const end = arg.indexOf(";", from); return [from, quote === "\\" || end < 0 ? arg.length : end]; }
  let end = from + 1;
  while (end < arg.length && arg[end] !== quote) end += quote === '"' && arg[end] === "\\" ? 2 : 1;
  if (end >= arg.length) return [from + 1, arg.length];
  // 'a'\''b' is one word for a shell: go on to where the word ends.
  if (!/[\s,;:&}\])]/.test(arg[end + 1] ?? " ")) { while (end < arg.length && !/[\s;]/.test(arg[end]!)) end++; }
  return [from + 1, end];
}

/** Finds what looks like a secret inside one argument, whatever stands before it. Every step reads the argument about once. */
function secretSpans(arg: string): Span[] {
  const spans: Span[] = [];
  const hide = (from: number, to: number) => { if (to > from) spans.push({ from, to, as: REDACTED }); };

  // The whole argument is NAME=value, --name=value, --name:value or a header.
  const whole = /^((?:-{1,2}|\/)?[\w.-]+)(\s*=\s*|\s*:\s*(?!\/\/))/.exec(arg);
  if (whole) {
    const name = whole[1]!;
    const value = arg.slice(whole[0].length);
    if (isSecretName(name) && !isCount(name, value) && (whole[2]!.includes("=") || /^[-/]|^[\w-]+$/.test(name))
      || HEADER_FLAG.test(name) || LOGIN_FLAG.test(name) && value.includes(":") && !isUserId(value)) hide(whole[0].length, arg.length);
  }
  // `-HName: value` keeps the name; anything else in a header's place is hidden whole.
  if (/^-H[^\s"'=]/.test(arg)) hide(2 + (HEADER_NAME.exec(arg.slice(2))?.[0].length ?? 0), arg.length);

  // A command line in one argument (sh -c "..."): after a flag that takes a secret, everything to the end.
  for (const match of arg.matchAll(/(?<![\w-])(?:(-{1,2}[A-Za-z][\w-]*)(?:\s+|\s*=\s*)(?=\S)|(-H|-u)(?=[^\s=-]))/g)) {
    const flag = match[1] ?? match[2]!;
    const from = match.index + match[0].length;
    if (flag === "-H" && match[2] && !/["']/.test(arg[from]!)) continue; // seen above, or a longer flag
    const word = /[^\s]*/y;
    word.lastIndex = from;
    const next = LOGIN_FLAG.test(flag) || isSecretName(flag) ? word.exec(arg)![0] : "";
    if (LOGIN_FLAG.test(flag) ? /:|^["']/.test(next) && !isUserId(next) : HEADER_FLAG.test(flag) || !/^--no-/.test(flag) && isSecretName(flag) && !isCount(flag, next)) { hide(from, arg.length); break; }
  }

  // Up to a space, or to the quote that the URL stands in. A quote inside the URL may belong to it, or end it: a value after such a
  // quote is therefore looked at both as a parameter and, below, as a name with a value.
  const urls: Array<[number, number]> = [];
  for (const match of arg.matchAll(/(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s<>]+/gi)) {
    const start = match.index;
    const before = arg[start - 1];
    const closing = before === '"' || before === "'" ? match[0].indexOf(before) : -1;
    const url = closing < 0 ? match[0] : match[0].slice(0, closing);
    const quote = url.search(/["']/);
    urls.push([start, start + (quote < 0 ? url.length : quote)]);
    const scheme = url.indexOf("://") + 3;
    // The login is everything up to the last @ of the host part. A password may also hold a / or ? that was not encoded; then only
    // an @ right after a / is not the end of it, as in https://host:8443/@scope/name.
    for (const login of [/^[^/?#]*@/.exec(url.slice(scheme)), /^[^:/?#@]+:(?:.*[^/])?@/.exec(url.slice(scheme))]) if (login) hide(start + scheme, start + scheme + login[0].length - 1);
    // A webhook address has its secret in the path.
    for (const part of url.matchAll(/(?<=[/:])\w{20,}(?=[/?#]|$)/g)) if (looksRandom(part[0])) hide(start + part.index, start + part.index + part[0].length);
    for (const parameter of url.matchAll(/(?<=[?&#;])([^=&#;?]+)=([^&#;]*)/g)) {
      const from = start + parameter.index + parameter[0].length - parameter[2]!.length;
      if (/^[\w.~+/=%-]{16,}$/.test(parameter[2]!) && looksRandom(parameter[2]!) || isSecretParameter(parameter[1]!) && !isCount(parameter[1]!, parameter[2]!)) hide(from, from + parameter[2]!.length);
    }
  }
  let url = 0;
  /** Asked from left to right, so the list is read once. */
  const inUrl = (at: number) => { while (url < urls.length && urls[url]![1] <= at) url++; return url < urls.length && urls[url]![0] <= at; };

  // user:password@host without a scheme. Not a package alias, an image with its digest, a host with a port or a drive letter.
  for (const match of arg.matchAll(/[^\s"']+/g)) {
    const end = match[0].search(/@(?!sha\d+:)/);
    if (end < 0 || inUrl(match.index)) continue;
    const login = /(?:^\/\/|(?<=^|[=,]))(?!(?:npm|jsr|github|gitlab|bitbucket|git|file|link|workspace|docker|oci|pkg):|[A-Za-z]:[\\/])[^\s:/@=,\\]+:(?!\/\/|\\|\d+[/?#])/i.exec(match[0].slice(0, end));
    if (login) hide(match.index + login.index, match.index + match[0].lastIndexOf("@"));
  }
  url = 0;
  // name=value, "name": "value", {name:value} anywhere, as in a connection string or JSON.
  let hiddenTo = 0;
  for (const match of arg.matchAll(/(?<![\w.-])([\w.-]+)(?![\w.-])(?:\\{0,3}["']\s*[=:]\s*|\s*=\s*|\s*:\s*)(?=\S)/g)) {
    const at = match.index + match[0].length;
    if (at < hiddenTo || inUrl(match.index) || !isSecretName(match[1]!)) continue;
    // name:value without a space is only a pair after { or a comma. Elsewhere it is a host with its port, or an image with its tag.
    if (/^\s*:$/.test(match[0].slice(match[1]!.length)) && !/[{,]\s?$/.test(arg.slice(Math.max(0, match.index - 2), match.index))) continue;
    const [from, to] = valueAt(arg, at);
    if (isCount(match[1]!, arg.slice(from, Math.min(to, from + 20)))) continue;
    hide(from, to);
    hiddenTo = to;
  }
  hiddenTo = 0;
  for (const match of arg.matchAll(/\b(?:Bearer|Basic|Digest)\s+/gi)) {
    const from = match.index + match[0].length;
    if (from < hiddenTo) continue;
    const quote = arg.slice(from).search(/["']/);
    hiddenTo = quote < 0 ? arg.length : from + quote;
    hide(from, hiddenTo);
  }

  for (const match of arg.matchAll(/(?<![A-Za-z0-9])(?:(?:sk|glpat|xox[a-z]|xapp)-|(?:sk|pk|rk|pat|ghp|gho|ghu|ghs|ghr|github_pat|npm|hf)_|(?=AKIA|ASIA|AIza|eyJ))([\w.-]{8,})/g)) if (looksLikeToken(match[1]!)) hide(match.index, match.index + match[0].length);
  if (/^[A-Za-z0-9+/_=-]{32,}$/.test(arg) && looksRandom(arg)) hide(0, arg.length);
  for (const match of arg.matchAll(/(?<![A-Za-z0-9_+-]|\bsha\d{1,3}:)[A-Za-z0-9_+-]{32,}={0,2}/g)) if (looksRandom(match[0])) hide(match.index, match.index + match[0].length);
  return spans;
}

/** Every way in which a value given with --env may be written in other text. */
const writtenAs = (value: string): string[] => {
  let encoded = value;
  try { encoded = encodeURIComponent(value); } catch { /* half a character: keep it as it is */ }
  // Other text may show a value with line breaks one line at a time, or only its last lines.
  const lines = /[\r\n]/.test(value) ? value.split(/[\r\n]+/).map(line => line.trim()).filter(line => line.length >= 3) : [];
  return [...new Set([value.replaceAll("\\", "\\\\"), value, value.replaceAll("\\", "/"), value.replaceAll("/", "\\"), encoded, ...lines])];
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
    const home = new RegExp(`${/^[\\/]/.test(known.home!) ? SLASHES : ""}${parts.map(part => escapeRegex(part).replace(":", COLON)).join(SLASHES)}(?![\\w.-])`, "gi");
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
  let flag = "";
  let next: "all" | "header" | "login" | undefined;
  return args.map(arg => {
    const spans = [...secretSpans(arg), ...knownSpans(arg, known)];
    const colon = HEADER_NAME.exec(arg);
    if (next === "all" && !isCount(flag, arg) || next === "login" && arg.includes(":") && !isUserId(arg) || next === "header" && !colon) spans.push({ from: 0, to: arg.length, as: REDACTED });
    else if (next === "header" && colon) spans.push({ from: colon[0].length, to: arg.length, as: REDACTED });
    // Looked at even when this argument is itself hidden: after a switch without a value, it may be the flag that has the secret.
    next = !/^-{1,2}[A-Za-z0-9_.-]+$/.test(arg) || /^--no-/.test(arg) ? undefined : HEADER_FLAG.test(arg) ? "header" : LOGIN_FLAG.test(arg) ? "login" : isSecretName(arg) ? "all" : undefined;
    flag = arg;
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
