import { describe, expect, it } from "vitest";
import { hiddenValues, redactArgs, scrubPaths } from "./redact.js";

describe("redactArgs", () => {
  it("hides values that follow a sensitive flag, in either form", () => {
    expect(redactArgs(["-y", "pkg", "--api-key", "FAKEVALUE", "--name", "ok"])).toEqual(["-y", "pkg", "--api-key", "<redacted>", "--name", "ok"]);
    expect(redactArgs(["--token=abc123", "TOKEN_X=1"])).toEqual(["--token=<redacted>", "TOKEN_X=<redacted>"]);
  });
  it("hides long random-looking words and URL passwords but keeps normal arguments", () => {
    const longWord = "Ab3" + "x9Z".repeat(12);
    expect(redactArgs([longWord, "postgres://user:pw@host/db", "@scope/package", "--port", "8080"])).toEqual(["<redacted>", "postgres://<redacted>@host/db", "@scope/package", "--port", "8080"]);
  });
});

// Every secret here is the word SECRET, so one check covers them all. It must not be in the result, and neither must it be split.
describe("redactArgs: what must never reach the record", () => {
  const one = (...args: string[]) => redactArgs(args).join(" ");
  it.each([
    [["--header", "Authorization: Bearer SECRET"], "--header Authorization: <redacted>"],
    [["--header", "X-Anything:SECRET"], "--header X-Anything: <redacted>".replace(": ", ":")],
    [["-H", "Authorization: Basic SECRET"], "-H Authorization: <redacted>"],
    [["--header=Authorization: Bearer SECRET"], "--header=<redacted>"],
    [["--headers", '{"X-Any":"SECRET"}'], "--headers <redacted>"],
    [["--pat", "SECRET"], "--pat <redacted>"],
    [["--token=SECRET"], "--token=<redacted>"],
    [["--token:SECRET"], "--token:<redacted>"],
    [["--dbPwd", "SECRET"], "--dbPwd <redacted>"],
    [["--dsn", "Server=h;Password=SECRET"], "--dsn <redacted>"],
    [["--no-auth", "--token", "SECRET"], "--no-auth --token <redacted>"],
    [["--auth", "--token", "SECRET"], "--auth <redacted> <redacted>"],
    [["https://h/?token=SECRET"], "https://h/?token=<redacted>"],
    [["https://h/p?a=1&api_key=SECRET&b=2#access_token=SECRET"], "https://h/p?a=1&api_key=<redacted>&b=2#access_token=<redacted>"],
    [["https://h/p?sig=SECRET&code=SECRET"], "https://h/p?sig=<redacted>&code=<redacted>"],
    [["--url=https://user:SECRET@h:8443/x"], "--url=https://<redacted>@h:8443/x"],
    [["https://SECRET@h/x"], "https://<redacted>@h/x"],
    [["postgres://user:p@SECRET/x@h/db"], "postgres://<redacted>@h/db"],
    [["root:SECRET@tcp(h:3306)/db"], "<redacted>@tcp(h:3306)/db"],
    [["-u", "me:SECRET"], "-u <redacted>"],
    [["Server=h;Password=SECRET;Database=d"], "Server=h;Password=<redacted>;Database=d"],
    [['{"url":"https://h","apiKey":"SECRET","n":1}'], '{"url":"https://h","apiKey":"<redacted>","n":1}'],
    [['{"env":{"GH_TOKEN":"SECRET","A":"b"}}'], '{"env":{"GH_TOKEN":"<redacted>","A":"b"}}'],
    [["a=1 password=SECRET"], "a=1 password=<redacted>"],
    [["node srv.mjs --token SECRET --port 1"], "node srv.mjs --token <redacted>"],
    [["Bearer SECRET"], "Bearer <redacted>"],
    [["https://h/?token='SECRET'"], "https://h/?token=<redacted>"],
    [['https://h/?a=1&token="SECRET"&b=2'], "https://h/?a=1&token=<redacted>&b=2"],
    [['{"cmd":"curl https://h/x","apiKey":"SECRET"}'], '{"cmd":"curl https://h/x","apiKey":"<redacted>"}'],
    [["https://u:12/SECRET@h/"], "https://<redacted>@h/"],
    [["--user=a:SECRET"], "--user=<redacted>"],
    [["-ua:SECRET"], "-u<redacted>"],
    [["a:SECRET@h/db"], "<redacted>@h/db"],
    [["curl --header='X-Foo: SECRET' https://h/"], "curl --header=<redacted>"],
    [["curl -H'X-Foo: SECRET'"], "curl -H<redacted>"],
    [["curl --user=a:SECRET h"], "curl --user=<redacted>"],
    [["curl -u 1000:1000 -ua:SECRET h"], "curl -u 1000:1000 -u<redacted>"],
    [["{token:SECRET}"], "{token:<redacted>"],
    [["{ token : SECRET }"], "{ token : <redacted>"],
    [["{a:1,token:SECRET}"], "{a:1,token:<redacted>"],
    [['{\\"url\\":\\"https://h\\",\\"apiKey\\":\\"SECRET\\"}'], '{\\"url\\":\\"https://h\\",\\"apiKey\\":<redacted>'],
    [["PASSWORD='SECRET'\\''SECRET' x"], "PASSWORD=<redacted>"],
    [["a=1 PASSWORD='SECRET'\\''SECRET' x"], "a=1 PASSWORD='<redacted> x"],
    [["--dbpass", "SECRET"], "--dbpass <redacted>"],
    [["--mysqlpwd=SECRET"], "--mysqlpwd=<redacted>"],
    [["--token", "4096"], "--token <redacted>"],
    [["--max-tokens", "SECRET"], "--max-tokens <redacted>"],
    [["--admin-tokens", "4096"], "--admin-tokens <redacted>"],
    [["--tokenizer-key", "SECRET"], "--tokenizer-key <redacted>"],
    [["npm_SECRETa1b2c3d4e5f6"], "<redacted>"], [["hf_SECRETabcdefgh"], "<redacted>"], [["sk-0123456789abcdef0123456789abcdef"], "<redacted>"], [["ghp_SECRET0123456789"], "<redacted>"], [["sk-ant-api03-SECRET-x"], "<redacted>"],
    [["sk-SECRETSECRET"], "<redacted>"],
    [["https://h/s/0a1b2c3d-0a1b-0a1b-0a1b-0a1b2c3d4e5f/mcp"], "https://h/s/<redacted>/mcp"],
    [["https://hooks.h/services/T0A1/B0C2/a1SECRETb2c3d4e5f6g7h8"], "https://hooks.h/services/T0A1/B0C2/<redacted>"],
  ])("%j", (args, expected) => {
    expect(one(...args)).toBe(expected);
    expect(one(...args)).not.toContain("SECRET");
  });
  it.each([
    ...["@llmindset/hf-mcp-server", "hf-mcp-server", "npm-check-updates", "npm-search-mcp-server", "@org/npm-search-mcp-server@1.2.3", "sk-learn-mcp-server2", "pat-mcp-server", "pk-tools-server", "hf_mcp_server", "npm_search_server", "gho-server-tools",
      "mcp-server-for-reading-very-long-documents-v2", "@modelcontextprotocol/server-everything", "@modelcontextprotocol/server-filesystem", "@modelcontextprotocol/server-memory", "@notionhq/notion-mcp-server", "@playwright/mcp", "@upstash/context7-mcp", "chrome-devtools-mcp", "exa-mcp-server", "firecrawl-mcp", "mongodb-mcp-server", "shadcn", "git+https://github.com/org/repo@v1.2.3", "github:org/repo#v1", "token-server", "mcp-auth-proxy@1.0.0", "node_modules/chrome-devtools-mcp/build/src/bin/chrome-devtools-mcp2.js"].map((name): [string[]] => [["-y", name]]),
    [["--max-tokens", "4096", "--maxTokens=4096", "--max_new_tokens", "12", "--token-limit", "9"]], [["--tokenizer", "cl100k", "--compass", "north", "--bypass", "x"]], [["-u", "1000:1000", "--user", "1000:1000", "--user=1000:1000"]],
    [["ghcr.io/org/image@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"]], [["/users/list", "/api/users/list"]],
    [["-y", "@scope/pkg@1.2.3"]], [["-y", "@modelcontextprotocol/server-sequential-thinking-2@2026.12.18"]], [["--port", "8080", "--author", "Bob", "--keyboard", "us"]],
    [["https://h:8443/@scope/pkg?a=1&page=2"]], [["alias@npm:pkg@1.2.3", "npm:pkg@1.2.3"]], [["https://auth.example.com:8443/mcp"]], [["src/home/index.js", "dist/users/list.js", "https://h/users/list"]],
    [["D:\\srv\\node_modules\\@scope\\pkg\\main.js"]], [["run", "-i", "--rm", "ghcr.io/org/image:1.2"]],
  ])("keeps %j as it is", args => { expect(redactArgs(args)).toEqual(args); });
  it("hides the user name in a home folder, in every way it is written", () => {
    for (const home of ["C:\\Users\\Some One", "c:/users/Some One", "C:\\\\Users\\\\Some One", "/home/someone", "/Users/someone", "/c/Users/someone", "/mnt/c/Users/someone", "\\\\host\\Users\\someone", "file:///C:/Users/someone", "file:///home/someone", "//wsl.localhost/Ubuntu/home/someone", "\\\\wsl$\\Ubuntu\\home\\someone", "//host/Users/someone", "file://host/Users/someone", "/cygdrive/c/Users/someone", "C:%5CUsers%5Csomeone", "c%3a%5cusers%5csomeone", "%2Fhome%2Fsomeone", "file:///C:/Users/some%20one"]) {
      for (const before of ["", "--path=", "-v"]) {
        const got = redactArgs([`${before}${home}/srv.mjs`])[0]!;
        expect(got, home).toMatch(/~\/srv\.mjs$/);
        expect(got).not.toMatch(/some ?one/i);
      }
    }
  });
  it("takes no longer for a long argument than its length asks for", () => {
    const size = 128 * 1024;
    for (const piece of ["/", "\\", " ", "'", '"', "a", "a1", "A", "=", ":", "@", "=xx:", "a@b:", "key=", "key: ", '"key":', "\\\"", "'a'", "/home/a", "\\Users\\a", "\\\\a\\b", "--key ", "-H ", "-", "--a-", "a://", "?a=1", "a:b@", "https://a:b", "Basic ", "%5C", "{token:", "sha256:", "sk-", "eyJ", "a_1-"]) {
      const text = piece.repeat(Math.ceil(size / piece.length));
      const began = performance.now();
      redactArgs([text], { home: "/home/me", envValues: ["some-value"] });
      scrubPaths(text, [["some-value", "x"]]);
      expect(performance.now() - began, JSON.stringify(piece)).toBeLessThan(1500);
    }
  }, 120_000);
  it("hides this computer's home folder wherever it is", () => {
    expect(redactArgs(["--dir=E:/profiles/Me/x", "e:\\Profiles\\me", "E:/profiles/Men"], { home: "E:\\profiles\\me" })).toEqual(["--dir=~/x", "~", "E:/profiles/Men"]);
  });
  it("hides a value given with --env whole, also when it holds other things that are hidden, and also short or URL-encoded", () => {
    const values = ["postgres://user:pw@private-host/db", "a b&c", "7", "token"];
    expect(redactArgs(["--db", values[0]!, `--x=${values[0]}`, "https://h/?q=a%20b%26c", "--n", "7", "--n=7", "v17", "--token", "SECRET"], { envValues: values }))
      .toEqual(["--db", "<env value>", "--x=<env value>", "https://h/?q=<env value>", "--n", "<env value>", "--n=<env value>", "v17", "--<env value>", "<redacted>"]);
  });
  it("lists the values it hid, so that they can be removed from notes too", () => {
    expect(hiddenValues(["--pat", "SECRET1", "https://h/?token=SECRET2", "plain"])).toEqual(["SECRET1", "SECRET2"]);
  });
});

describe("scrubPaths", () => {
  it("replaces a path in both slash styles", () => {
    const b = String.fromCharCode(92);
    const win = ["C:", "a", "b", "home-1"].join(b);
    const slash = "C:/a/b/home-1";
    expect(scrubPaths(`${win}${b}x and ${slash}/y`, [[win, "<home>"]])).toBe(`<home>${b}x and <home>/y`);
  });
});

describe("scrubPaths in a printed string", () => {
  it("replaces a path whose backslashes are doubled", () => {
    expect(scrubPaths("path: 'C:\\\\Users\\\\someone\\\\app'", [["C:\\Users\\someone", "~"]])).toBe("path: '~\\\\app'");
  });
});

describe("scrubPaths order", () => {
  it("replaces the longest first, so a short value cannot break up a path or another value", () => {
    const given: Array<[string, string]> = [["Local", "<env value>"], ["C:\\Users\\someone\\Local\\home-1", "<home>"], ["FAKE", "<env value>"], ["FAKE-longer", "<env value>"]];
    expect(scrubPaths("C:\\Users\\someone\\Local\\home-1\\work FAKE-longer", given)).toBe("<home>\\work <env value>");
  });
});
