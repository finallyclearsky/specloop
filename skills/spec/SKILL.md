---
name: spec
description: Maintain a living project specification in docs/spec.json using the spec CLI. Use when reading project requirements, proposing behavior or design changes, responding to owner review comments or decisions, or syncing code after direct owner edits to the spec.
---

# Using `spec`

`docs/spec.json` is the shared source of truth for what a repository does. The owner reviews and edits it in a browser; you read and propose changes strictly through the `spec` CLI.

## Rules

- **Never edit `docs/spec.json` by hand.** Always use `spec` commands so structure, IDs, and links stay valid.
- **Never run `spec ui` or `spec serve`.** Those start a local web server and open a browser tab for the human owner.
- **Never run `spec accept`** unless the owner explicitly asks you to accept specific proposals in chat.

## Core Workflow

1. **Orient first**: Run `spec read` for the full outline, or `spec read <ref>` to inspect a specific group, behavior, guideline, principle, or definition (along with its linked definitions, tests, proposal, thread, and siblings).
2. **Check what is waiting**: Run `spec todo` to see:
   - proposals the owner accepted or rejected (`Apply: the owner decided`)
   - comments waiting for your answer (`Answer: the owner commented`)
   - open defects and behaviors that still need work or tests
3. **Propose before or alongside behavior changes**:
   - Add a group: `spec propose add . <id> --title "..." --description "..." --reason "..."` (or pass a parent group ref instead of `.`)
   - Add a behavior: `spec propose add <group> <id> --text "..." --reason "..." [--test path/to/test_file/test_name] [--status current|not checked|open defect]`
   - Add a guideline: `spec propose add <group> <id> --guideline --text "..." --reason "..."`
   - Add a principle: `spec propose add principles <id> --text "..." --reason "..."`
   - Add a definition: `spec propose add definitions <id> --title "Term" --text "What it means" --reason "..."`
   - Update an entry or group: `spec propose update <ref> [--text "..."] [--title "..."] [--description "..."] [--test ...] --reason "..."`
   - Remove an entry or group: `spec propose remove <ref> --reason "..."`
   - Withdraw an undecided proposal: `spec withdraw <ref>`
4. **Respond to owner review**:
   - Answer owner comments with `spec reply <ref> "Your answer"`
   - Apply decided proposals with `spec apply` (or `spec apply <ref>`)
   - Make the code and tests match what was accepted, then update test/status/needs with:
     `spec set <ref> --test path/to/file/test_name --status current --needs`
5. **Sync direct owner edits**:
   - The owner can also edit `docs/spec.json` directly in the browser without creating a proposal. When the owner tells you they edited the spec, run `spec diff` to see what changed and update the code to match.

## Linking Definitions

Reference defined terms in any entry or group text with `[label](definition-id)`. Every link target must exist under `definitions` (add the definition first if needed).

## Bootstrapping in a New Project

If `docs/spec.json` does not exist yet in the repository, run:

```sh
spec init
```

If `spec` is not installed yet, ask the user or install it via:

```sh
uv tool install git+https://github.com/finallyclearsky/spec.git
# or: pipx install git+https://github.com/finallyclearsky/spec.git
```
