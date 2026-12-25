# Get told when an MCP server changes what it tells the model

An MCP server's tool descriptions and instructions are read by the AI model, and an update can change them without a word in the changelog. This keeps the server you use on a fixed version, and tells you once a week what the newest version would change.

## 1. Fix the version you use

In your client's settings, write the version: `npx -y some-server@1.2.3` instead of `npx -y some-server`.

## 2. Save what that version says

```sh
npx -y @voyageurworks/mcp-proof tools --save mcp-tools.json -- npx -y some-server@1.2.3
```

Put `mcp-tools.json` in a repository. It holds the server's own words, so treat it as text from a stranger.

## 3. Compare with the newest version every week

`.github/workflows/watch-mcp-server.yml`:

```yaml
name: Watch an MCP server
on:
  schedule: [{ cron: "17 6 * * 1" }]
  workflow_dispatch:
permissions:
  contents: read
jobs:
  compare:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with: { node-version: 24 }
      - run: npx -y @voyageurworks/mcp-proof@0.1.8 tools --compare mcp-tools.json --timeout 300 -- npx -y some-server@latest
```

The job fails when something changed (exit code `1`) or when it could not check (`2`), and GitHub notifies the person who created the workflow or last changed its schedule. Make sure notifications for Actions are on in your GitHub settings. The log names the tools:

```text
New: delete_file, delete_directory
Description changed: read_file, read_text_file, read_media_file, edit_file, list_directory, list_directory_with_sizes
```

(Real output: the reference filesystem server, 2.4.2 against 2.5.0.)

## 4. Read, then update

Save the new version to a second file and compare the two files with `git diff --no-index`. If you are happy with the changes, update the version in your client and replace `mcp-tools.json`.

## Good to know

- This runs the newest version of someone else's program on GitHub's machine. Give the job no secrets. A server that needs a key before it lists its tools can't be watched this way without one.
- It compares instructions and tools (description, inputs, title, hints, output). It does not check prompts, resources or what the code does.
- A server can offer different tools on another computer. MongoDB's server 3.6.0 listed 31 tools on a Windows PC and 27 on Linux. So run the job once with the version you saved instead of `@latest`: it should find no change. If it does find one, run step 2 on Linux and keep that file.
- A fixed version also stops security fixes until you update, so do look at the weekly result.
- GitHub switches off scheduled workflows in a public repository after 60 days without activity there.
