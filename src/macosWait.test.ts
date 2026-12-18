import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain ES module in scripts/, used by the macOS result job; tests are not type-checked in the build.
import { pickRun } from "../scripts/macos-wait.mjs";

const run = (id: number, sha: string, event: string, created: string, status = "completed") => ({
  id,
  head_sha: sha,
  event,
  created_at: created,
  status,
});

describe("macOS wait: pickRun", () => {
  it("picks the newest run for this commit and event", () => {
    const chosen = pickRun(
      [
        run(1, "aaa", "pull_request", "2026-12-18T10:00:00Z"),
        run(2, "aaa", "pull_request", "2026-12-18T11:00:00Z"),
        run(3, "bbb", "pull_request", "2026-12-18T12:00:00Z"),
        run(4, "aaa", "schedule", "2026-12-18T13:00:00Z"),
      ],
      { headSha: "aaa", event: "pull_request" },
    );
    expect(chosen?.id).toBe(2);
  });

  it("returns null when no run matches this commit", () => {
    expect(pickRun([run(1, "bbb", "pull_request", "2026-12-18T10:00:00Z")], { headSha: "aaa", event: "pull_request" })).toBeNull();
  });
});
