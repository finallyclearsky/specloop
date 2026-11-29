# spec

A living spec that you and your coding agent maintain together in `docs/spec.json`.

1. **Agent proposes** additions, updates, and removals via the `spec` CLI (never edits `docs/spec.json` by hand).
2. **You review** proposals, leave comments, or edit the spec directly in a local browser page.
3. **Agent applies** your decisions, replies to comments, and updates code and tests to match.

![spec review page](docs/screenshot.png)

## Install

Requires Python 3.9+ (zero runtime dependencies; UI is prebuilt).

```sh
# uv
uv tool install git+https://github.com/finallyclearsky/spec.git

# pipx
pipx install git+https://github.com/finallyclearsky/spec.git

# git clone
git clone https://github.com/finallyclearsky/spec.git
ln -s "$PWD/spec/spec" ~/.local/bin/spec
```

## Quick start

```sh
spec init    # create docs/spec.json
spec ui      # open the review page
```

`spec` finds `docs/spec.json` in the current directory or any parent folder. Each repository gets its own localhost port, and the page reloads live as `docs/spec.json` changes.

## Agent setup

Works with any coding agent (Claude Code, Codex, Cursor, Antigravity, etc.).

- **Instructions file**: append the built-in prompt to `AGENTS.md` or `CLAUDE.md`:
  ```sh
  spec prompt >> AGENTS.md
  ```
- **Agent Skill**: copy or symlink [`skills/spec/`](skills/spec/SKILL.md) into your agent's skills directory (e.g. `.agents/skills/spec` or `.claude/skills/spec`).

<details>
<summary>What <code>spec prompt</code> outputs</summary>

```md
## Spec

`docs/spec.json` is the source of truth for what this project does. Read and update it only with the `spec` CLI — never edit `docs/spec.json` by hand and never run `spec ui` or `spec serve`.

- Before changing behavior, run `spec read` to find the relevant groups and entries.
- Propose additions, updates, or removals with `spec propose`.
- Run `spec todo` to check owner decisions, comments, open defects, and needs. Reply to comments with `spec reply`, then run `spec apply` and make the code match.
- When the owner says they edited the spec directly, run `spec diff` and update the code to match.
- Run `spec accept` only when the owner explicitly asks you to in chat.
```

</details>

## Review page

Two tabs — **Spec** and **Definitions** — each with a **Review queue** above the full tree.

- **Review proposals**: accept (`a`), reject (`r`), or comment (`c`). Decisions save immediately for the agent's next `spec todo`.
- **Edit directly**: add (`+` / `n`), edit (`e`), or delete (`✕` / `x`) items in the tree. Renaming a definition updates all `[label](definition-id)` links.
- **Undo**: every edit shows a temporary Undo toast.
- **Sync direct edits**: tell your agent in chat after editing directly; it reads changes with `spec diff`.
- **Shortcuts**: press `?` for full keyboard navigation (`j`/`k`/`h`/`l`, `/` to search).

## Commands

| Command | Description |
| --- | --- |
| `spec` | Print usage |
| `spec init` | Create `docs/spec.json` at the repo root |
| `spec ui [--port N] [--no-open]` | Serve and open the review page (alias: `serve`) |
| `spec read [REF]` | Print the outline, or one group/entry in full (shortcut: `spec REF`) |
| `spec todo` | List decided proposals, owner comments, open defects, and needs |
| `spec propose add\|update\|remove ...` | Propose a change to a group, entry, or definition |
| `spec withdraw REF` | Withdraw an undecided proposal |
| `spec accept REF ...` | Accept undecided proposals when asked by the owner in chat |
| `spec reply REF TEXT` | Reply to an owner comment thread |
| `spec apply [REF]` | Apply decided proposals |
| `spec set REF ...` | Update a behavior's test, status, or needs |
| `spec diff [FROM [TO]]` | Print spec changes (`HEAD` -> working tree by default) |
| `spec prompt` | Print `AGENTS.md` / `CLAUDE.md` instructions |

Run `spec COMMAND --help` for flags and arguments.

## File format

`docs/spec.json` holds:
- `principles` — project-wide rules
- `definitions` — shared terms linked from text as `[label](definition-id)`
- `groups` — nested groups containing `behaviors` (with `test`, `status`, `needs`) and `guidelines`
- `config` *(optional)* — page title and test directory mappings:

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

## Develop

UI is React + [Base UI](https://base-ui.com) in `ui/`. The local server binds to `127.0.0.1` only and rejects non-local hosts and origins.

```sh
cd ui && npm install
npm run dev       # pair with `spec ui --port 4700 --no-open`
npm run build     # builds into ../spec_cli/dist
```

```sh
python3 -m unittest discover -s tests -v
```

## License

[MIT](LICENSE)
