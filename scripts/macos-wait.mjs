// Finds the macOS jobs workflow run for this commit and writes its jobs for scripts/macos-gate.mjs.
// The "macOS" workflow itself stays on Linux, so a Mac job that never got a runner cannot turn that run red.
import { writeFileSync } from "node:fs";

/** Newest run for this commit and event, or null. */
export function pickRun(runs, { headSha, event }) {
  const matching = (runs ?? []).filter((r) => r.head_sha === headSha && (!event || r.event === event));
  matching.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id);
  return matching[0] ?? null;
}

async function api(path, token) {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!res.ok) throw new Error(`GitHub API ${path.split("?")[0]} failed: ${res.status}`);
  return res.json();
}

async function listRuns(repo, workflow, token) {
  const data = await api(`/repos/${repo}/actions/workflows/${workflow}/runs?per_page=30`, token);
  return data.workflow_runs ?? [];
}

async function dispatchJobs(repo, workflow, token) {
  const ref = process.env.GITHUB_REF_NAME;
  const full = process.env.MACOS_FULL === "true";
  const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
    },
    body: JSON.stringify({ ref, inputs: { full } }),
  });
  if (!res.ok) throw new Error(`could not start ${workflow}: ${res.status}`);
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const workflow = process.env.JOBS_WORKFLOW ?? "macos-jobs.yml";
  // On pull_request, GITHUB_SHA is the merge commit, while the workflow run's head_sha is the PR head.
  const headSha = process.env.HEAD_SHA || process.env.GITHUB_SHA;
  const event = process.env.GITHUB_EVENT_NAME;
  const out = process.env.JOBS_OUT ?? "jobs.ndjson";
  const waitMs = Number(process.env.WAIT_MS ?? 20_000);
  const attempts = Number(process.env.WAIT_ATTEMPTS ?? 120);
  if (!repo || !token || !headSha) throw new Error("GITHUB_REPOSITORY, GH_TOKEN and GITHUB_SHA are required");

  let run = null;
  let dispatched = false;
  for (let i = 0; i < attempts; i++) {
    run = pickRun(await listRuns(repo, workflow, token), { headSha, event });
    if (run && run.status === "completed") break;
    // A manual "macOS" run starts the jobs workflow when that run is not already going.
    if (!run && !dispatched && process.env.DISPATCH_IF_MISSING === "true") {
      await dispatchJobs(repo, workflow, token);
      dispatched = true;
    }
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  if (!run) throw new Error(`no ${workflow} run found for ${headSha} (${event})`);
  if (run.status !== "completed") throw new Error(`${workflow} run ${run.id} did not finish in time`);

  const jobs = [];
  for (let page = 1; ; page++) {
    const data = await api(`/repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100&page=${page}`, token);
    jobs.push(...(data.jobs ?? []));
    if (!data.jobs || data.jobs.length < 100) break;
  }
  const lines = jobs.map((j) => JSON.stringify({
    name: j.name,
    conclusion: j.conclusion,
    runner_id: j.runner_id,
    runner_name: j.runner_name,
    steps: Array.isArray(j.steps) ? j.steps.length : 0,
  }));
  writeFileSync(out, `${lines.join("\n")}\n`);
  console.log(`Read ${jobs.length} job(s) from ${workflow} run ${run.id} (${run.html_url}), conclusion ${run.conclusion}.`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  main().catch((err) => {
    console.error(String(err?.message ?? err));
    process.exit(1);
  });
}
