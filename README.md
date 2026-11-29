# spec

A living spec that you and your coding agent maintain together, in one JSON file (`docs/spec.json`) in your repository.

You review and edit the spec in a local browser page. Your agent never edits `docs/spec.json` by hand: it proposes additions, updates, and removals through the `spec` CLI, you accept, reject, or comment on each proposal in the review page, and the agent applies your decisions and updates the code and tests to match.

![spec review page](docs/screenshot.png)

## Install

`spec` requires Python 3.9+ and has zero runtime dependencies. The review page is prebuilt and bundled with the package.

With [uv](https://docs.astral.sh/uv/):

```sh
uv tool install git+https://github.com/finallyclearsky/spec.git
```

Or with [pipx](https://pipx.pypa.io/):

```sh
pipx install git+https://github.com/finallyclearsky/spec.git
```

Or directly from a git clone:

```sh
git clone https://github.com/finallyclearsky/spec.git
ln -s "$PWD/spec/spec" ~/.local/bin/spec
```

## Quick start

In any repository:

```sh
spec init    # creates docs/spec.json
spec ui      # starts the local server and opens the review page
```

`spec` looks for `docs/spec.json` in the current directory or any parent directory. Each repository gets its own localhost port, and running `spec ui` again reuses the running server. The page watches `docs/spec.json` over SSE and updates live whenever your agent changes it.

## Set up your coding agent

`spec` works with any coding agent (Claude Code, Codex, Cursor, Antigravity, etc.). Bare `spec` prints usage and never launches a browser, so agents can run CLI commands safely without popping up windows.

### Option 1: Add to `AGENTS.md` or `CLAUDE.md`

Append the built-in prompt directly:

```sh
spec prompt >> AGENTS.md   # or CLAUDE.md
```

Which adds:

```md
## Spec

`docs/spec.json` is the source of truth for what this project does. Read and update it only with the `spec` CLI — never edit `docs/spec.json` by hand and never run `spec ui` or `spec serve`.

- Before changing behavior, run `spec read` to find the relevant groups and entries.
- Propose additions, updates, or removals with `spec propose`.
- Run `spec todo` to check owner decisions, comments, open defects, and needs. Reply to comments with `spec reply`, then run `spec apply` and make the code match.
- When the owner says they edited the spec directly, run `spec diff` and update the code to match.
- Run `spec accept` only when the owner explicitly asks you to in chat.
```

### Option 2: Use the bundled Agent Skill

This repository includes an Agent Skill at [`skills/spec/SKILL.md`](skills/spec/SKILL.md) with the complete workflow and command reference. Copy or symlink `skills/spec/` into your agent's skills directory (for example `.agents/skills/spec`, `.claude/skills/spec`, or `~/.claude/skills/spec`).

## The review page

The page has two tabs — **Spec** and **Definitions** — each showing a **Review queue** of agent proposals at the top and the full tree below.

- **Review proposals**: accept (`a`), reject (`r`), or leave a comment (`c`) on any proposal. Decisions and comments are saved immediately to `docs/spec.json` for the agent to pick up on its next `spec todo`.
- **Edit directly**: in the tree, you can add (`+` / `n`), edit (`e`), or delete (`✕` / `x`) groups, entries, and definitions directly without creating a proposal. Renaming a definition ID updates every `[label](definition-id)` link automatically.
- **Undo**: every edit shows an **Undo** toast for a few seconds.
- **Sync direct edits**: direct edits don't notify the agent automatically — tell your agent in chat, and it will inspect your changes with `spec diff`.

Press `?` in the page for all keyboard shortcuts (`j`/`k`/`h`/`l` navigation, `/` search, `a`/`r`/`c`/`e`/`x`/`n` actions).

## Commands

| Command | What it does |
| --- | --- |
| `spec` | Prints usage (never opens a browser). |
| `spec init` | Creates an empty `docs/spec.json` at the repository root. |
| `spec ui [--port N] [--no-open]` | Serves the review page and opens it in your browser (alias: `spec serve`). |
| `spec read [REF]` | Prints the full spec outline, or one group/entry in full (`spec REF` is a shortcut). |
| `spec todo` | Lists decided proposals, owner comments, open defects, and needs. |
| `spec propose add\|update\|remove ...` | Proposes a change to a group, entry, or definition. |
| `spec withdraw REF` | Withdraws an undecided proposal. |
| `spec accept REF ...` | Accepts undecided proposals for the owner (only when asked in chat). |
| `spec reply REF TEXT` | Replies to the owner in a group or entry comment thread. |
| `spec apply [REF]` | Applies decided proposals. |
| `spec set REF ...` | Updates the test, status, or needs of a behavior. |
| `spec diff [FROM [TO]]` | Prints how the spec changed (`HEAD` -> working tree by default). |
| `spec prompt` | Prints the ready-to-paste `AGENTS.md` / `CLAUDE.md` snippet. |

Run `spec COMMAND --help` for full arguments.

## The file (`docs/spec.json`)

`docs/spec.json` contains `principles`, `definitions`, and a tree of `groups`. A group holds nested `groups`, `behaviors` (each naming the test(s) that prove it, its status, and any remaining needs), and `guidelines` (architectural rules without a single test). Entries can link to defined terms with `[label](definition-id)`.

Optional project settings live under `config`:

```json
{
  "config": {
    "title": "My project",
    "testFolders": {
      "App": "Tests/AppTests"
    }
  }
}
```

- `title`: sets the page title in the review UI.
- `testFolders`: maps the first path segment of a test reference to a directory when locating tests on disk.

## Develop

The review UI is a React + [Base UI](https://base-ui.com) app in `ui/`.

```sh
cd ui
npm install
npm run dev      # run `spec ui --port 4700 --no-open` in a repository
npm run build    # outputs to ../spec_cli/dist
```

Run the CLI and server tests from the repository root:

```sh
python3 -m unittest discover -s tests -v
```

The local server binds to `127.0.0.1` only and rejects requests from non-local `Host` or `Origin` headers.

## License

MIT
