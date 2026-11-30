# specloop

A living spec that you and your coding agent maintain together in `docs/spec.json`.

specloop keeps its own spec this way: [read the spec](https://finallyclearsky.github.io/specloop/spec.html).

1. **Agent proposes** additions, updates, and removals via the `specloop` CLI (never edits `docs/spec.json` by hand).
2. **You review** proposals, leave comments, or edit the spec directly in a local browser page.
3. **Agent applies** your decisions, replies to comments, and updates code and tests to match.

![spec review page](docs/screenshot.png)

## Install

Requires Python 3.9+ (zero runtime dependencies; UI is prebuilt).

```sh
# uv
uv tool install git+https://github.com/finallyclearsky/specloop.git

# pipx
pipx install git+https://github.com/finallyclearsky/specloop.git

# git clone
git clone https://github.com/finallyclearsky/specloop.git
ln -s "$PWD/specloop/specloop" ~/.local/bin/specloop
```

## Quick start

```sh
specloop init    # create docs/spec.json in the current directory
specloop ui      # open the review page
```

`specloop` finds `docs/spec.json` in the current directory or a parent folder, up to the top of the git repository. Each spec gets its own localhost port, and the page reloads live as `docs/spec.json` changes.

In a monorepo, run `specloop init` inside a package, or `specloop init packages/foo`, to give that folder its own spec. Commands run inside the folder use it.

## Agent setup

Works with any coding agent (Claude Code, Codex, Cursor, Antigravity, etc.).

- **Instructions file**: append the built-in prompt to `AGENTS.md` or `CLAUDE.md`:
  ```sh
  specloop prompt >> AGENTS.md
  ```
- **Agent Skill**: copy or symlink [`skills/specloop/`](skills/specloop/SKILL.md) into your agent's skills directory (e.g. `.agents/skills/specloop` or `.claude/skills/specloop`).

<details>
<summary>What <code>specloop prompt</code> outputs</summary>

```md
## Spec

`docs/spec.json` is the source of truth for what this project does. Read and update it only with the `specloop` CLI — never edit `docs/spec.json` by hand and never run `specloop ui` or `specloop serve`.

- Run `specloop` from the folder you are changing: it uses the nearest `docs/spec.json` at or above that folder, inside the repository.
- Before changing behavior, run `specloop read` to find the relevant groups and entries.
- Propose additions, updates, or removals with `specloop propose`.
- Run `specloop todo` to check owner decisions and comments. Reply to comments with `specloop reply`, then run `specloop apply` and make the code match.
- When the owner says they edited the spec directly, run `specloop diff` and update the code to match.
- Run `specloop accept` only when the owner explicitly asks you to in chat.
```

</details>

## Review page

Three tabs: **Spec**, **Definitions**, and the **Review queue** with every proposal.

- **Review proposals**: accept (`a`), reject (`r`), or comment (`c`). Decisions save immediately for the agent's next `specloop todo`.
- **Edit directly**: add (`+` / `n`), edit (`e`), or delete (`✕` / `x`) items in the tree. Renaming a definition updates all `[label](definition-id)` links.
- **Undo**: every edit shows a temporary Undo toast.
- **Sync direct edits**: tell your agent in chat after editing directly; it reads changes with `specloop diff`.
- **Shortcuts**: press `?` for full keyboard navigation (`j`/`k`/`h`/`l`, `/` to search).

## Commands

| Command | Description |
| --- | --- |
| `specloop` | Print usage |
| `specloop init [FOLDER]` | Create `docs/spec.json` in `FOLDER` (default: the current directory) |
| `specloop ui [--port N] [--no-open]` | Serve and open the review page (alias: `serve`) |
| `specloop read [REF]` | Print the outline, or one group/entry in full (shortcut: `specloop REF`) |
| `specloop todo` | List decided proposals, owner comments, and undecided proposals |
| `specloop propose add\|update\|remove ...` | Propose a change to a group, entry, or definition |
| `specloop withdraw REF` | Withdraw an undecided proposal |
| `specloop accept REF ...` | Accept undecided proposals when asked by the owner in chat |
| `specloop reply REF TEXT` | Reply to an owner comment thread |
| `specloop apply [REF]` | Apply decided proposals |
| `specloop set REF --test ...` | Set a behavior's tests |
| `specloop diff [FROM [TO]]` | Print spec changes (`HEAD` -> working tree by default) |
| `specloop export [FILE]` | Write the spec and definitions as one read-only HTML page (default: `docs/spec.html`) |
| `specloop prompt` | Print `AGENTS.md` / `CLAUDE.md` instructions |

Run `specloop COMMAND --help` for flags and arguments.

## File format

`docs/spec.json` holds:
- `guidelines` — project-wide rules
- `definitions` — shared terms linked from text as `[label](definition-id)`
- `groups` — nested groups containing `behaviors` (with `test`) and `guidelines`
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
npm run dev       # pair with `specloop ui --port 4700 --no-open`
npm run build     # builds into ../specloop_cli/dist
```

```sh
python3 -m unittest discover -s tests -v
```

## License

[MIT](LICENSE)
