// Decides the result of the macOS workflow from the conclusions of its jobs. Run by the "macOS result" job.
//
// Rule: "macOS passed" means the tool works on a real Mac. So a macOS job that ran and FAILED blocks the merge, on any
// architecture. When GitHub assigns no Mac at all, nothing is known: the gate passes (a runner shortage must never force
// an administrator override) but says loudly that macOS was NOT verified on this commit. It never passes silently.
// A job that never got a runner is named in the summary and in a warning annotation, even when other jobs passed.
import { appendFileSync, readFileSync } from "node:fs";

const SELF = "macOS result";

/** Jobs from `gh api .../jobs --paginate --jq '.jobs[]'` (one JSON object per line) or one {"jobs": [...]} document. */
export function parseJobs(text) {
  const trimmed = text.trim();
  if (trimmed === "") return [];
  if (trimmed.startsWith("{") && trimmed.includes('"jobs"') && !trimmed.includes("\n")) {
    const doc = JSON.parse(trimmed);
    if (Array.isArray(doc.jobs)) return doc.jobs;
  }
  return trimmed
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l));
}

const list = (jobs) => (jobs.length === 0 ? "none" : jobs.map((j) => `\`${j.name}\``).join(", "));

function stepCount(job) {
  if (Array.isArray(job.steps)) return job.steps.length;
  if (typeof job.steps === "number") return job.steps;
  return null;
}

/** True when GitHub cancelled the job without assigning a runner and without starting a step. */
export function neverGotRunner(job) {
  if (job.conclusion === "success" || job.conclusion === "failure" || job.conclusion === "skipped") return false;
  const steps = stepCount(job);
  const sawRunnerFields = job.runner_id !== undefined || job.runner_name !== undefined || job.steps !== undefined;
  if (!sawRunnerFields) return true;
  const noRunner = job.runner_id === 0 || job.runner_id == null || job.runner_name === "" || job.runner_name == null;
  return noRunner && (steps === 0 || steps == null);
}

/** @returns {{code: 0 | 1, level: "error" | "warning" | "notice" | "none", title: string, summary: string}} */
export function decide(allJobs, selfName = SELF) {
  const jobs = allJobs.filter((j) => j.name !== selfName);
  const passed = jobs.filter((j) => j.conclusion === "success");
  const failed = jobs.filter((j) => j.conclusion === "failure");
  // A job the workflow skipped on purpose (a conditional job such as "only on a tag") is not a gap.
  const skipped = jobs.filter((j) => j.conclusion === "skipped");
  const unfinished = jobs.filter((j) => j.conclusion !== "success" && j.conclusion !== "failure" && j.conclusion !== "skipped");
  const noRunner = unfinished.filter(neverGotRunner);
  const cancelledAfterStart = unfinished.filter((j) => !neverGotRunner(j));

  const lines = [
    "### macOS result",
    "",
    `- Passed on macOS: ${list(passed)}`,
    `- **Failed** on macOS: ${list(failed)}`,
    `- Never got a runner: ${list(noRunner)}`,
    ...(cancelledAfterStart.length > 0 ? [`- Cancelled after a runner was assigned: ${list(cancelledAfterStart)}`] : []),
    ...(skipped.length > 0 ? [`- Skipped on purpose (a conditional job): ${list(skipped)}`] : []),
    "",
  ];

  if (failed.length > 0) {
    return {
      code: 1,
      level: "error",
      title: "macOS tests failed",
      summary: [...lines, "A macOS job ran and failed, so this change may not work on a Mac. Fix it or look at the failing job."].join("\n"),
    };
  }
  if (passed.length === 0) {
    return {
      code: 0,
      level: "warning",
      title: "macOS was NOT run on this commit",
      summary: [
        ...lines,
        "**This change is not verified on macOS.** GitHub assigned no macOS runner (or there are no macOS jobs), so nothing was tested on a Mac.",
        "This check passes so that a runner shortage does not block merging, but the gap is real: say so in the release notes and re-run the macOS workflow by hand later.",
      ].join("\n"),
    };
  }
  if (noRunner.length > 0 || cancelledAfterStart.length > 0) {
    const names = [...noRunner, ...cancelledAfterStart].map((j) => j.name).join(", ");
    const title = noRunner.length > 0
      ? "Some macOS jobs never got a runner"
      : "Some macOS jobs were cancelled after they started";
    return {
      code: 0,
      level: "warning",
      title,
      summary: [
        ...lines,
        `macOS passed where it ran. These jobs have no result for this commit: ${names}.`,
        "A job that never got a runner is a runner shortage, not a test failure. Re-run the macOS workflow by hand later; never in a loop. Do not claim those jobs were verified.",
      ].join("\n"),
    };
  }
  return { code: 0, level: "none", title: "macOS passed", summary: [...lines, "Every macOS job that ran passed."].join("\n") };
}

/** Prints GitHub annotations and the job summary, and returns the exit code. */
export function report(result, summaryFile = process.env.GITHUB_STEP_SUMMARY) {
  if (result.level === "error") console.log(`::error title=${result.title}::${result.title}. See the job summary.`);
  else if (result.level === "warning") {
    const gaps = result.summary.split("\n").filter((l) => l.startsWith("- Never got a runner:") || l.startsWith("- Cancelled after a runner was assigned:"));
    // Workflow-command titles cannot contain commas: a comma starts the next parameter.
    console.log(`::warning title=${result.title}::${result.title}. ${gaps.join(" ")} See the job summary.`);
  }
  else if (result.level === "notice") console.log(`::notice title=${result.title}::${result.title}.`);
  console.log(result.summary);
  if (summaryFile) appendFileSync(summaryFile, `${result.summary}\n`);
  return result.code;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const file = process.argv[2];
  if (!file) {
    console.error("usage: node scripts/macos-gate.mjs <jobs file>");
    process.exit(2);
  }
  process.exit(report(decide(parseJobs(readFileSync(file, "utf8")))));
}
