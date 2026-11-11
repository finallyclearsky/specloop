# spec

A spec that you and your coding agent keep together, in one JSON file in your repository.

The agent proposes changes to the spec. You review them in a page in your browser: accept, reject, or flag with a note. The agent then applies what you decided and makes the code match.

## Install

`spec` needs Python 3.9 or later and nothing else. The review page is prebuilt in `dist/`.

```sh
git clone https://github.com/finallyclearsky/spec.git
ln -s "$PWD/spec/spec" ~/.local/bin/spec
```

## Use

In any repository:

```sh
spec init     # creates docs/spec.json
spec          # opens the review page
```

`spec` finds `docs/spec.json` in the folder you are in or in a folder above it. Each repository gets its own port, and a second `spec` in the same repository opens the page that already runs. The page follows the file: when the agent changes the spec, the page shows the change at once.

The page has three tabs:

- **Spec** and **Definitions**: the review queue with every proposal, and the full tree below it.
- **Diff**: how the spec changed between any two revisions. By default it compares HEAD with the working tree.

Press `?` in the page for the keyboard shortcuts.

## Commands

| Command | What it does |
| --- | --- |
| `spec` | In a terminal: opens the review page. Elsewhere: prints the outline. |
| `spec read [REF]` | The whole spec as an outline, or one group or entry in full. |
| `spec todo` | What waits: decided proposals, owner notes, defects and needs. |
| `spec set REF ...` | Changes the test, status or needs of a behavior. |
| `spec propose add\|update\|remove ...` | Proposes a change to a group, an entry or a definition. |
| `spec withdraw REF` | Takes back an undecided proposal. |
| `spec accept REF ...` | Accepts proposals for the owner. |
| `spec reply REF TEXT` | Answers the owner in the thread of a group or an entry. |
| `spec apply [REF]` | Applies the decided proposals and removal marks. |
| `spec diff [FROM [TO]]` | Prints how the spec changed. |
| `spec serve [--port N] [--no-open]` | Serves the review page. |

Run `spec COMMAND --help` for the arguments.

## For agents

When `spec` does not run in a terminal, it prints the outline and never opens a browser. Add this to your `AGENTS.md` or `CLAUDE.md`:

```md
## Spec

`docs/spec.json` holds what this project does. Read and change it only with the `spec` command.

- Before you change behavior, run `spec read` and find the entries that the change touches.
- Propose each change with `spec propose`. Do not edit the file by hand.
- Run `spec todo` to see what the owner decided, then `spec apply`, then make the code match.
- Accept a proposal with `spec accept` only when the owner asks you to in chat.
```

## The file

`docs/spec.json` holds `principles`, `definitions` and a tree of `groups`. A group holds entries and more groups. An entry is a behavior, which names the test that proves it, or a guideline. Optional settings go in `config`. `title` names the page. `testFolders` maps the first part of a test name to the folder that holds it:

```json
{ "config": { "title": "My project", "testFolders": { "App": "Tests/AppTests" } } }
```

## Develop

The page is React with [Base UI](https://base-ui.com) in `ui/`.

```sh
cd ui
npm install
npm run dev      # needs `spec serve --port 4700 --no-open` in a repository
npm run build    # writes ../dist
```

The server listens on 127.0.0.1 only and refuses requests from other hosts and origins.
