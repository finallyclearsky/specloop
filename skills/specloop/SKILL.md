---
name: specloop
description: Maintain a living project specification in docs/spec.json using the specloop CLI. Use when reading project requirements, proposing behavior or design changes, responding to owner review comments or decisions, or syncing code after direct owner edits to the spec.
---

# Using `specloop`

`docs/spec.json` is the shared source of truth for what a repository, or one folder of a monorepo, does. The owner reviews and edits it in a browser; you read and propose changes strictly through the `specloop` CLI.

## Rules

- **Run `specloop` from the folder you are changing.** It uses the nearest `docs/spec.json` at or above that folder, inside the repository. A monorepo can hold one spec per package.
- **Never edit `docs/spec.json` by hand.** Always use `specloop` commands so structure, IDs, and links stay valid.
- **Never run `specloop ui` or `specloop serve`.** Those start a local web server and open a browser tab for the human owner.
- **Never run `specloop accept`** unless the owner explicitly asks you to accept specific proposals in chat.

## Core Workflow

1. **Orient first**: Run `specloop read` for the full outline, or `specloop read <ref>` to inspect a specific group, behavior, guideline, or definition (along with its linked definitions, tests, proposal, thread, and siblings).
2. **Check what is waiting**: Run `specloop todo` to see:
   - proposals the owner accepted or rejected (`Apply: the owner decided`)
   - comments waiting for your answer (`Answer: the owner commented`)
   - your proposals that wait for the owner (`Waiting for the owner`)
3. **Propose before or alongside behavior changes**:
   - Add a group: `specloop propose add . <id> --title "..." --description "..." --reason "..."` (or pass a parent group ref instead of `.`)
   - Add a behavior: `specloop propose add <group> <id> --text "..." --reason "..." [--test path/to/test_file/test_name]`
   - Add a guideline: `specloop propose add <group> <id> --guideline --text "..." --reason "..."`
   - Add a project-wide guideline: `specloop propose add . <id> --guideline --text "..." --reason "..."`
   - Add a definition: `specloop propose add definitions <id> --title "Term" --text "What it means" --reason "..."`
   - Update an entry or group: `specloop propose update <ref> [--text "..."] [--title "..."] [--description "..."] [--test ...] --reason "..."`
   - Remove an entry or group: `specloop propose remove <ref> --reason "..."`
   - Withdraw an undecided proposal: `specloop withdraw <ref>`
4. **Respond to owner review**:
   - Answer owner comments with `specloop reply <ref> "Your answer"`
   - Apply decided proposals with `specloop apply` (or `specloop apply <ref>`)
   - Make the code and tests match what was accepted, then link the tests with:
     `specloop set <ref> --test path/to/file/test_name`
5. **Sync direct owner edits**:
   - The owner can also edit `docs/spec.json` directly in the browser without creating a proposal. When the owner tells you they edited the spec, run `specloop diff` to see what changed and update the code to match.

## Linking Definitions

Reference defined terms in any entry or group text with `[label](definition-id)`. Every link target must exist under `definitions` (add the definition first if needed).

## Bootstrapping in a New Project

If `specloop` reports no spec and lists specs in other folders, run it from the folder that covers your change.

If it lists none, do not create a spec on your own: ask the owner where it belongs. Then run, in that folder:

```sh
specloop init
```

`specloop init` creates the spec in the current folder; `specloop init <folder>` creates it in another one.

If `specloop` is not installed yet, ask the user or install it via:

```sh
uv tool install git+https://github.com/finallyclearsky/specloop.git
# or: pipx install git+https://github.com/finallyclearsky/specloop.git
```
