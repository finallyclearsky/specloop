import argparse
import hashlib
import html
import json
import mimetypes
import os
import re
import signal
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from . import __version__

HOME = Path(__file__).resolve().parent
DIST = HOME / "dist"
RELATIVE = Path("docs") / "spec.json"
KINDS = ("behavior", "guideline")
LISTS = {
    "guideline": ("guidelines", "Guidelines", "Rules that hold across the whole project."),
    "definition": ("definitions", "Definitions", "Terms that entries link to as [label](definition-id)."),
}
OPS = {"add": "add", "update": "change", "remove": "remove"}
LINK = re.compile(r"\[([^\]]+)\]\(([^)\s]+)\)")
COMMANDS = ("read", "todo", "set", "propose", "withdraw", "accept", "reply", "apply", "diff", "export", "ui", "serve", "init", "prompt")
EMPTY = {"guidelines": [], "groups": [], "definitions": []}
HOSTS = ("127.0.0.1", "localhost")
FIRST_PORT = 4700
PORT_SPAN = 200

USAGE = """usage: specloop COMMAND ...
       specloop REF

Reads and updates docs/spec.json of the repository you are in.

  specloop init [FOLDER]          Create an empty docs/spec.json in FOLDER (default: the current folder).
  specloop ui [--port N] [--no-open]
                              Open the review page in your browser (alias: serve).
  specloop read [REF]             Print the whole spec as an outline, or one group/entry in full.
  specloop todo                   Show what waits: decided proposals, owner comments, undecided proposals.
  specloop set REF --test ...     Set the tests of a behavior.
  specloop propose ...            Propose to add, update, or remove a group, entry, or definition.
  specloop withdraw REF           Take back an undecided proposal. Withdrawing a proposal to add removes the entry.
  specloop accept REF ...         Accept undecided proposals for the owner (only when asked in chat).
  specloop reply REF TEXT         Reply to the owner in the thread of a group or entry.
  specloop apply [REF]            Apply decided proposals, or the one at REF.
  specloop diff [FROM [TO]]       Print how the spec changed (HEAD -> working tree by default).
  specloop export [FILE]          Write the spec and definitions as one read-only HTML page (default: docs/spec.html).
  specloop prompt                 Print ready-to-paste instructions for AGENTS.md / CLAUDE.md.

REF is a group path (engine.layout), an entry path (engine.layout.one-path-per-node),
or a unique entry id. Project-wide guidelines live under guidelines, definitions under definitions.
Link a definition in text as [label](definition-id).
Run `specloop COMMAND --help` for command arguments."""

AGENT_PROMPT = """## Spec

`docs/spec.json` is the source of truth for what this project does. Read and update it only with the `specloop` CLI — never edit `docs/spec.json` by hand and never run `specloop ui` or `specloop serve`.

- Run `specloop` from the folder you are changing: it uses the nearest `docs/spec.json` at or above that folder, inside the repository.
- Before changing behavior, run `specloop read` to find the relevant groups and entries.
- Propose additions, updates, or removals with `specloop propose`.
- Run `specloop todo` to check owner decisions and comments. Reply to comments with `specloop reply`, then run `specloop apply` and make the code match.
- When the owner says they edited the spec directly, run `specloop diff` and update the code to match.
- Run `specloop accept` only when the owner explicitly asks you to in chat."""

ROOT = None
SPEC = None


def git(*args, cwd=None, check=True):
    result = subprocess.run(["git", *args], cwd=cwd or ROOT, capture_output=True, text=True)
    if result.returncode != 0:
        if check:
            sys.exit(result.stderr.strip())
        return None
    return result.stdout


def top_of(folder):
    out = git("rev-parse", "--show-toplevel", cwd=folder, check=False)
    return Path(out.strip()) if out else None


def find_root():
    here = Path.cwd().resolve()
    top = top_of(here)
    top = top.resolve() if top else None
    for folder in (here, *here.parents):
        if (folder / RELATIVE).is_file():
            return folder
        if folder == top:
            return None
    return None


def missing_spec():
    message = f"No {RELATIVE.as_posix()} here or in a folder above in this repository."
    here = Path.cwd().resolve()
    top = top_of(here)
    found = git("ls-files", "-co", "--exclude-standard", "--", f"*/{RELATIVE.as_posix()}", cwd=top, check=False) if top else None
    folders = [os.path.relpath(top.resolve() / Path(line).parent.parent, here) for line in (found or "").splitlines()]
    if not folders:
        return f"{message} Run `specloop init`."
    return f"{message}\nSpecs in this repository: {', '.join(folders)}.\nRun specloop from inside one of those folders, or run `specloop init` to create a spec here."


def use(root):
    global ROOT, SPEC
    ROOT = root
    SPEC = root / RELATIVE


def upgrade(spec):
    if "principles" in spec:
        old = spec.pop("principles") or []
        spec = {"guidelines": old + (spec.pop("guidelines", None) or []), **spec}
    for node in nodes(spec):
        item = node["item"]
        review = item.pop("review", None)
        if review and review.get("thread"):
            item.setdefault("thread", review["thread"])
        item.pop("status", None)
        item.pop("needs", None)
        (item.get("proposal") or {}).pop("needs", None)
        for message in item.get("thread") or []:
            if message.get("from") == "claude":
                message["from"] = "agent"
    return spec


def load():
    try:
        return upgrade(json.loads(SPEC.read_text()))
    except json.JSONDecodeError as err:
        sys.exit(f"Could not parse {SPEC}: {err}")


def dump(spec):
    return json.dumps(spec, indent=2, ensure_ascii=False) + "\n"


def save(spec):
    SPEC.write_text(dump(spec))


def nodes(spec):
    out = []
    for kind, (name, _, _) in LISTS.items():
        for e in spec.get(name, []):
            out.append({"kind": kind, "key": f"{name}.{e['id']}", "item": e, "list": spec[name], "group": None, "depth": 1})
    stack = [(g, None, spec["groups"]) for g in reversed(spec["groups"])]
    while stack:
        g, parent, siblings = stack.pop()
        key = f"{parent['key']}.{g['id']}" if parent else g["id"]
        node = {"kind": "group", "key": key, "item": g, "list": siblings, "group": parent, "depth": parent["depth"] + 1 if parent else 1}
        out.append(node)
        for kind in KINDS:
            for e in g.get(kind + "s", []):
                out.append({"kind": kind, "key": f"{key}.{e['id']}", "item": e, "list": g[kind + "s"], "group": node, "depth": node["depth"] + 1})
        for c in reversed(g["groups"]):
            stack.append((c, node, g["groups"]))
    return out


def find(spec, ref):
    every = nodes(spec)
    exact = [n for n in every if n["key"] == ref]
    if exact:
        return exact[0]
    named = [n for n in every if n["kind"] != "group" and n["item"]["id"] == ref]
    if len(named) == 1:
        return named[0]
    if named:
        sys.exit(f"{ref} names {len(named)} entries. Use one of: {', '.join(n['key'] for n in named)}")
    sys.exit(f"No group or entry {ref}.")


def text_of(node):
    item = node["item"]
    return f"{item['title']}\n{item['description']}" if node["kind"] == "group" else item["text"]


def last_from(node):
    thread = node["item"].get("thread") or []
    return thread[-1]["from"] if thread else None


def proposal_state(proposal):
    decision = proposal.get("decision")
    return OPS[proposal["op"]] + (f", {decision}" if decision else "")


def proposal_label(proposal):
    decision = proposal.get("decision")
    return (f"{decision} " if decision else "") + f"proposal to {OPS[proposal['op']]}"


def labels(node):
    item = node["item"]
    out = []
    proposal = item.get("proposal")
    if proposal:
        out.append(proposal_label(proposal))
    if last_from(node) == "owner":
        out.append("the owner commented")
    return "".join(f" [{label}]" for label in out)


def entry_line(node):
    kind = " (guideline)" if node["kind"] == "guideline" and node["group"] else ""
    return f"- {node['item']['id']}{kind}: {node['item']['text']}{labels(node)}"


def list_heading(kind):
    name, title, description = LISTS[kind]
    return [f"# {name} - {title}", description]


def heading(node, depth):
    item = node["item"]
    lines = [f"{'#' * depth} {node['key']} - {item['title']}{labels(node)}"]
    return lines + ([item["description"]] if item["description"] else [])


def outline(spec, under=None):
    lines = []
    base = under["depth"] if under else 0
    shown = set()
    for node in nodes(spec):
        if under and not node["key"].startswith(under["key"] + "."):
            continue
        depth = node["depth"] - base
        if node["kind"] == "group":
            lines += [""] + heading(node, depth)
            continue
        if not node["group"] and node["kind"] not in shown:
            shown.add(node["kind"])
            lines += [""] + list_heading(node["kind"])
        lines.append(entry_line(node))
    return "\n".join(lines).strip("\n")


def search(pattern, where, fixed):
    result = subprocess.run(["grep", "-rnF" if fixed else "-rnE", pattern, str(where)], cwd=ROOT, capture_output=True, text=True)
    first = result.stdout.splitlines()[:1]
    return ":".join(first[0].split(":")[:2]) if first else None


def locate(spec, test):
    parts = test.split("/")
    for i in range(len(parts) - 1, 0, -1):
        path = Path(*parts[:i])
        if (ROOT / path).is_file():
            return search("/".join(parts[i:]), path, True)
    folders = (spec.get("config") or {}).get("testFolders") or {}
    folder = Path(folders.get(parts[0], parts[0]))
    if not (ROOT / folder).is_dir():
        return None
    name = re.escape(parts[-1].split("(")[0])
    return search(rf"(func|fn|def|function|test|it)[ (]+['\"`]?{name}\b", folder, False)


def proposal_lines(proposal):
    lines = [f"Proposal: {proposal_state(proposal)}"]
    for field in ("text", "title", "description", "test", "reason"):
        if field in proposal:
            value = ", ".join(tests_of(proposal[field])) if field == "test" else proposal[field]
            lines.append(f"  {field.capitalize()}: {value}")
    return lines


def thread_lines(item):
    thread = item.get("thread") or []
    return (["Thread:"] + [f"  {m['from']}: {m['text']}" for m in thread]) if thread else []


def discussion_lines(node):
    item = node["item"]
    return (proposal_lines(item["proposal"]) if item.get("proposal") else []) + thread_lines(item)


def tests_of(value):
    return value if isinstance(value, list) else [value] if value else []


def test_value(tests):
    tests = [t for t in tests if t]
    return tests if len(tests) > 1 else tests[0] if tests else ""


def test_lines(spec, item):
    if "test" not in item:
        return []
    tests = tests_of(item["test"])
    lines = [] if tests else ["Test: none"]
    for test in tests:
        found = locate(spec, test)
        lines += [f"Test: {test}", f"  At {found}" if found else "  Not found in the tree."]
    return lines


def group_lines(node):
    group = node["group"]
    if not group:
        name, title, _ = LISTS[node["kind"]]
        return [f"Group: {name} - {title}"]
    lines = [f"Group: {group['key']} - {group['item']['title']}"]
    return lines + ([f"  {group['item']['description']}"] if group["item"]["description"] else [])


def sibling_lines(spec, node):
    home = node["group"] and node["group"]["key"]
    siblings = [
        n
        for n in nodes(spec)
        if n["kind"] != "group"
        and (n["group"] and n["group"]["key"]) == home
        and (home or n["kind"] == node["kind"])
        and n["key"] != node["key"]
    ]
    return (["", "Beside it:"] + [f"  {entry_line(n)}" for n in siblings]) if siblings else []


def texts_of(item):
    proposal = item.get("proposal") or {}
    return [item.get(f, "") for f in ("text", "title", "description")] + [proposal.get(f, "") for f in ("text", "title", "description")]


def linked_ids(texts):
    return [target for text in texts for _, target in LINK.findall(text)]


def definition_lines(spec, node):
    if node["kind"] == "definition":
        users = [n["key"] for n in nodes(spec) if node["item"]["id"] in linked_ids(texts_of(n["item"]))]
        return ["Linked from:"] + [f"  {key}" for key in users] if users else ["Linked from: nothing"]
    definitions = {d["id"]: d["text"] for d in spec.get("definitions", [])}
    ids = dict.fromkeys(linked_ids(texts_of(node["item"])))
    return ["Definitions:"] + [f"  {i}: {definitions.get(i, 'missing')}" for i in ids] if ids else []


def entry_detail(spec, node):
    item = node["item"]
    lines = [node["key"], f"Kind: {node['kind']}"] + group_lines(node) + ([f"Term: {item['title']}"] if item.get("title") else []) + [f"Text: {item['text']}"]
    lines += definition_lines(spec, node) + test_lines(spec, item) + discussion_lines(node) + sibling_lines(spec, node)
    return "\n".join(lines)


def group_detail(spec, node):
    item = node["item"]
    lines = [node["key"], "Kind: group", f"Title: {item['title']}", f"Description: {item['description']}"]
    if node["group"]:
        lines.append(f"Inside: {node['group']['key']} - {node['group']['item']['title']}")
    lines += discussion_lines(node)
    body = outline(spec, node)
    return "\n".join(lines + ([""] + [body] if body else []))


def detail(spec, node):
    return group_detail(spec, node) if node["kind"] == "group" else entry_detail(spec, node)


def read(args):
    spec = load()
    print(detail(spec, find(spec, args.ref)) if args.ref else outline(spec))


def todo_sections(spec):
    every = nodes(spec)
    return [
        ("Apply: the owner decided", [n for n in every if is_decided(n)]),
        ("Answer: the owner commented", [n for n in every if last_from(n) == "owner"]),
        ("Waiting for the owner", [n for n in every if n["item"].get("proposal") and not is_decided(n) and last_from(n) != "owner"]),
    ]


def todo(_):
    lines = []
    for title, found in todo_sections(load()):
        if found:
            lines += ["", f"# {title} ({len(found)})"] + [f"- {n['key']}{labels(n)}" for n in found]
    print("\n".join(lines).strip("\n") or "Nothing waits.")


def behavior(spec, ref):
    node = find(spec, ref)
    if node["kind"] != "behavior":
        sys.exit(f"{node['key']} is a {node['kind']}. Only a behavior has tests.")
    return node


def set_fields(args):
    spec = load()
    node = behavior(spec, args.ref)
    node["item"]["test"] = test_value(args.test)
    save(spec)
    print(detail(spec, node))


def undecided(node):
    proposal = node["item"].get("proposal")
    if proposal and proposal.get("decision"):
        sys.exit(f"The {proposal_label(proposal)} on {node['key']} waits to be applied. Apply it, then propose again.")
    return proposal


def place(spec, where):
    if where == ".":
        return None, spec["groups"]
    if where == "definitions":
        return where, spec.setdefault(where, [])
    node = find(spec, where)
    if node["kind"] != "group":
        sys.exit(f"{where} is not a group.")
    return node, node["item"]


def new_entry(args, kind):
    entry = {"id": args.id, "text": args.text}
    if kind == "definition" and args.title:
        entry["title"] = args.title
    if kind == "behavior":
        entry["test"] = test_value(args.test or [])
    entry["proposal"] = {"op": "add", "reason": args.reason}
    return entry


def new_group(args):
    return {"id": args.id, "title": args.title, "description": args.description, "behaviors": [], "groups": [], "proposal": {"op": "add", "reason": args.reason}}


def taken(spec, item_id, is_group, container):
    if is_group:
        listing = container if isinstance(container, list) else container["groups"]
        return any(g["id"] == item_id for g in listing)
    return any(n["kind"] != "group" and n["item"]["id"] == item_id for n in nodes(spec))


def check_links(spec, *texts):
    known = {d["id"] for d in spec.get("definitions", [])}
    missing = [i for i in linked_ids([t for t in texts if t]) if i not in known]
    if missing:
        sys.exit(f"No definition {', '.join(missing)}. Link a definition as [label](definition-id).")


def propose_add(spec, args):
    where, container = place(spec, args.where)
    if where == "definitions":
        if args.text is None:
            sys.exit("Give --text (and optionally --title for the term) for a definition.")
        if taken(spec, args.id, False, container):
            sys.exit(f"The id {args.id} is taken.")
        container.append(new_entry(args, "definition"))
        check_links(spec, args.text)
        return f"definitions.{args.id}"
    if (args.text is None) == (args.title is None):
        sys.exit("Give --text for an entry, or --title and --description for a group.")
    is_group = args.title is not None
    if taken(spec, args.id, is_group, container):
        sys.exit(f"The id {args.id} is taken.")
    check_links(spec, args.text, args.description)
    if is_group:
        (container if isinstance(container, list) else container["groups"]).append(new_group(args))
        return f"{where['key']}.{args.id}" if where else args.id
    kind = "guideline" if args.guideline else "behavior"
    if where is None:
        if kind == "behavior":
            sys.exit("A behavior goes in a group. Name the group, or give --guideline for a project-wide guideline.")
        spec.setdefault("guidelines", []).append(new_entry(args, kind))
        return f"guidelines.{args.id}"
    container.setdefault(kind + "s", []).append(new_entry(args, kind))
    return f"{where['key']}.{args.id}"


def propose_update(spec, args):
    node = find(spec, args.ref)
    proposal = undecided(node)
    if node["kind"] == "group":
        fields = {"title": args.title, "description": args.description}
    elif node["kind"] == "definition":
        fields = {"title": args.title, "text": args.text}
    else:
        fields = {"text": args.text}
    fields = {k: v for k, v in fields.items() if v is not None}
    if args.test is not None:
        if node["kind"] != "behavior":
            sys.exit(f"{node['key']} is a {node['kind']}. Only a behavior has tests.")
        fields["test"] = test_value(args.test)
    if not fields:
        sys.exit("Give --text or --test for an entry, --title or --text for a definition, or --title or --description for a group.")
    check_links(spec, fields.get("text"), fields.get("title"), fields.get("description"))
    if proposal and proposal["op"] == "add":
        node["item"].update(fields)
        proposal["reason"] = args.reason
    else:
        node["item"]["proposal"] = {"op": "update", **fields, "reason": args.reason}
    return node["key"]


def propose_remove(spec, args):
    node = find(spec, args.ref)
    if undecided(node):
        sys.exit(f"{node['key']} has an undecided {proposal_label(node['item']['proposal'])}. Withdraw it first.")
    node["item"]["proposal"] = {"op": "remove", "reason": args.reason}
    return node["key"]


def propose(args):
    spec = load()
    key = {"add": propose_add, "update": propose_update, "remove": propose_remove}[args.op](spec, args)
    save(spec)
    print(detail(spec, find(spec, key)))


def withdraw(args):
    spec = load()
    node = find(spec, args.ref)
    proposal = undecided(node)
    if not proposal:
        sys.exit(f"{node['key']} has no proposal.")
    if proposal["op"] == "add":
        node["list"].remove(node["item"])
    else:
        del node["item"]["proposal"]
    save(spec)
    print(f"Withdrew the {proposal_label(proposal)} on {node['key']}.")


def accept(args):
    spec = load()
    found = [find(spec, ref) for ref in args.refs]
    for node in found:
        if not undecided(node):
            sys.exit(f"{node['key']} has no proposal.")
        node["item"]["proposal"]["decision"] = "accepted"
    save(spec)
    print("\n".join(f"Accepted the proposal to {OPS[n['item']['proposal']['op']]} on {n['key']}." for n in found) or "Nothing to accept.")


def reply(args):
    spec = load()
    node = find(spec, args.ref)
    node["item"]["thread"] = (node["item"].get("thread") or []) + [{"from": "agent", "text": args.text}]
    save(spec)
    print(detail(spec, node))


def apply_node(node):
    item = node["item"]
    proposal = item.get("proposal")
    accepted = proposal["decision"] == "accepted"
    if (proposal["op"], accepted) in (("add", False), ("remove", True)):
        node["list"].remove(item)
        return f"Removed {node['key']}: {proposal_label(proposal)}."
    del item["proposal"]
    item.pop("thread", None)
    if accepted:
        for field in ("text", "title", "description", "test"):
            if field in proposal:
                item[field] = proposal[field]
    return f"Applied the {proposal_label(proposal)} to {node['key']}."


def is_decided(node):
    return bool((node["item"].get("proposal") or {}).get("decision"))


def apply(args):
    spec = load()
    if args.ref:
        node = find(spec, args.ref)
        if not is_decided(node):
            sys.exit(f"{node['key']} has no decided proposal.")
        found = [node]
    else:
        found = [n for n in nodes(spec) if is_decided(n)]
    done = [apply_node(n) for n in reversed(found)]
    save(spec)
    print("\n".join(reversed(done)) or "Nothing to apply.")


def relative_spec():
    top = top_of(ROOT)
    return (top, SPEC.resolve().relative_to(top.resolve()).as_posix()) if top else (None, None)


def revision_text(revision):
    top, path = relative_spec()
    if not top or revision.startswith("-"):
        return None
    if git("rev-parse", "--verify", "--quiet", f"{revision}^{{commit}}", cwd=top, check=False) is None:
        return None
    return git("show", f"{revision}:{path}", cwd=top, check=False)


def side(arg):
    if arg is None:
        return "working tree", load()
    path = Path(arg)
    if path.is_dir():
        return path.resolve().name, upgrade(json.loads((path / RELATIVE).read_text()))
    if path.is_file():
        return arg, upgrade(json.loads(path.read_text()))
    text = revision_text(arg)
    if text is None:
        sys.exit(f"{arg} is not a revision with a spec, a spec.json file or a checkout folder.")
    return arg, upgrade(json.loads(text))


def defined(node):
    item = node["item"]
    if node["kind"] == "group":
        return {"title": item["title"], "description": item["description"]}
    return {"kind": node["kind"], "term": item.get("title"), "text": item["text"], "test": tests_of(item.get("test"))}


def proposed(node):
    proposal = node["item"].get("proposal")
    return {k: v for k, v in proposal.items() if k != "decision"} if proposal else None


def changed_lines(was, now):
    lines = []
    before, after = defined(was), defined(now)
    for field in after:
        if before.get(field) != after[field]:
            lines += [f"    {field} was: {before.get(field)}", f"    {field} now: {after[field]}"]
    if proposed(was) != proposed(now):
        lines.append(f"    proposal now: {proposal_state(now['item']['proposal']) if now['item'].get('proposal') else 'none'}")
    return lines


def diff(args):
    from_label, from_spec = side(args.sides[0] if args.sides else "HEAD")
    to_label, to_spec = side(args.sides[1] if len(args.sides) > 1 else None)
    was = {n["key"]: n for n in nodes(from_spec)}
    now = {n["key"]: n for n in nodes(to_spec)}
    lines = []
    for key, node in now.items():
        if key not in was:
            lines.append(f"+ {key}: {text_of(node).splitlines()[0]}")
        else:
            changes = changed_lines(was[key], node)
            if changes:
                lines += [f"~ {key}"] + changes
    lines += [f"- {key}: {text_of(node).splitlines()[0]}" for key, node in was.items() if key not in now]
    print(f"{from_label} -> {to_label}")
    print("\n".join(lines) or "No changes.")


def published(spec):
    def keep(items):
        return [clean(item) for item in items or [] if (item.get("proposal") or {}).get("op") != "add"]

    def clean(item):
        out = {k: v for k, v in item.items() if k not in ("proposal", "thread")}
        for name in ("behaviors", "guidelines", "groups"):
            if name in out:
                out[name] = keep(out[name])
        return out

    return {name: keep(spec.get(name)) for name in ("guidelines", "definitions", "groups")}


def inline(text):
    return re.sub(r"</(script)", r"<\\/\1", text, flags=re.IGNORECASE).replace("<!--", "<\\!--")


def page(spec, name):
    try:
        script = (DIST / "assets" / "spec.js").read_text()
        style = (DIST / "assets" / "spec.css").read_text().replace("</style", "<\\/style")
    except OSError:
        sys.exit("The page is not built. Run npm install and npm run build in ui/.")
    data = json.dumps({"title": name, "spec": published(spec)}, ensure_ascii=False).replace("<", "\\u003c")
    return (
        '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f"<title>{html.escape(name)} spec</title>\n<style>{style}</style>\n</head>\n<body>\n"
        f'<div id="root"></div>\n<script type="application/json" id="spec-data">{data}</script>\n'
        f'<script type="module">{inline(script)}</script>\n</body>\n</html>\n'
    )


def export(args):
    target = Path(args.file) if args.file else SPEC.with_suffix(".html")
    if not target.parent.is_dir():
        sys.exit(f"{target.parent} is not a folder.")
    target.write_text(page(load(), title()))
    print(f"Wrote {target}.")


def init(args):
    if not Path(args.folder).is_dir():
        sys.exit(f"{args.folder} is not a folder.")
    root = Path(args.folder).resolve()
    target = root / RELATIVE
    if target.exists():
        sys.exit(f"{target} exists.")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(dump(EMPTY))
    print(f"Created {target}.\nRun `specloop ui` to open the review page, or `specloop prompt` for agent instructions.")


def prompt(_):
    print(AGENT_PROMPT)


def version_of(text):
    return hashlib.sha1(text.encode()).hexdigest()


def title():
    try:
        return (load().get("config") or {}).get("title") or ROOT.name
    except (OSError, ValueError, SystemExit):
        return ROOT.name


def working_side():
    text = SPEC.read_text()
    try:
        shown = dump(upgrade(json.loads(text)))
    except (ValueError, KeyError, TypeError, AttributeError):
        shown = text
    return {"text": shown, "version": version_of(text)}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def local(self):
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        origin = self.headers.get("Origin")
        return host in HOSTS and (not origin or urlparse(origin).hostname in HOSTS)

    def send(self, status, body, kind="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
        except OSError:
            pass

    def file(self, path):
        target = (DIST / path.lstrip("/")).resolve()
        if target.is_dir() or not target.is_file() or DIST.resolve() not in target.parents:
            target = DIST / "index.html"
        if not target.is_file():
            self.send(500, b"The page is not built. Run npm install and npm run build in ui/.", "text/plain")
            return
        self.send(200, target.read_bytes(), mimetypes.guess_type(target.name)[0] or "application/octet-stream")

    def events(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        seen = None
        beat = time.time()
        try:
            while True:
                try:
                    stamp = SPEC.stat().st_mtime_ns
                except OSError:
                    stamp = 0
                if stamp != seen:
                    seen = stamp
                    self.wfile.write(b"data: change\n\n")
                    self.wfile.flush()
                elif time.time() - beat > 15:
                    beat = time.time()
                    self.wfile.write(b": beat\n\n")
                    self.wfile.flush()
                time.sleep(0.4)
        except OSError:
            pass

    def do_GET(self):
        if not self.local():
            self.send(403, {"error": "local only"})
            return
        url = urlparse(self.path)
        if url.path == "/api/info":
            self.send(200, {"root": str(ROOT), "name": ROOT.name, "title": title(), "file": RELATIVE.as_posix()})
        elif url.path == "/api/spec":
            try:
                found = working_side()
            except OSError:
                found = None
            self.send(200 if found else 404, found or {"error": "not found"})
        elif url.path == "/api/events":
            self.events()
        elif url.path.startswith("/api/"):
            self.send(404, {"error": "not found"})
        else:
            self.file(url.path)

    def do_PUT(self):
        if not self.local() or urlparse(self.path).path != "/api/spec":
            self.send(403, {"error": "local only"})
            return
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
            json.loads(body["text"])
        except (ValueError, KeyError, TypeError):
            self.send(400, {"error": "not a spec"})
            return
        with self.server.lock:
            current = version_of(SPEC.read_text())
            if body.get("version") != current:
                self.send(409, {"version": current})
                return
            temporary = SPEC.with_suffix(".json.tmp")
            temporary.write_text(body["text"])
            os.replace(temporary, SPEC)
        self.send(200, {"version": version_of(body["text"])})


def running(port):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/info", timeout=0.5) as response:
            return json.loads(response.read()).get("root")
    except (OSError, ValueError):
        return None


def bind(wanted):
    first = wanted or FIRST_PORT + zlib.crc32(str(ROOT).encode()) % PORT_SPAN
    for port in range(first, first + (1 if wanted else 20)):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        except OSError:
            if running(port) == str(ROOT):
                return None, port
            continue
        server.daemon_threads = True
        server.lock = threading.Lock()
        return server, port
    sys.exit(f"No free port from {first}.")


def serve(args):
    signal.signal(signal.SIGPIPE, signal.SIG_IGN)
    server, port = bind(args.port)
    address = f"http://127.0.0.1:{port}/"
    if not server:
        print(f"The review page for {ROOT.name} already runs at {address}")
    else:
        print(f"Review page for {ROOT.name}: {address}\nPress Ctrl-C to stop.")
    if not args.no_open:
        webbrowser.open(address)
    if not server:
        return
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()


TEST_HELP = "every test that proves it, one per scenario, as path/to/file/test_name"


def propose_parser(commands):
    parser = commands.add_parser("propose", help="propose to add, update or remove a group or an entry")
    ops = parser.add_subparsers(dest="op", required=True)
    add = ops.add_parser("add", help="add an entry to a group or to definitions, a group to a group or to the top (.), or a project-wide guideline to the top (. --guideline)")
    add.add_argument("where")
    add.add_argument("id")
    add.add_argument("--text")
    add.add_argument("--guideline", action="store_true")
    add.add_argument("--title")
    add.add_argument("--description", default="")
    add.add_argument("--reason", required=True)
    add.add_argument("--test", nargs="*", metavar="TEST", help=TEST_HELP)
    update = ops.add_parser("update", help="change the text or tests of an entry, or the title or description of a group; revises an undecided proposal")
    update.add_argument("ref")
    for field in ("--text", "--title", "--description"):
        update.add_argument(field)
    update.add_argument("--test", nargs="+", metavar="TEST", help="the full list of tests after the change")
    update.add_argument("--reason", required=True)
    remove = ops.add_parser("remove", help="remove an entry, or a group with everything in it")
    remove.add_argument("ref")
    remove.add_argument("--reason", required=True)
    parser.set_defaults(run=propose)


def parser():
    root = argparse.ArgumentParser(prog="specloop", usage=USAGE)
    commands = root.add_subparsers(dest="command", required=True)
    commands.add_parser("read").add_argument("ref", nargs="?")
    commands.choices["read"].set_defaults(run=read)
    commands.add_parser("todo").set_defaults(run=todo)
    setter = commands.add_parser("set", help="set the tests of a behavior")
    setter.add_argument("ref")
    setter.add_argument("--test", nargs="*", required=True, metavar="TEST", help=TEST_HELP + "; --test alone clears them")
    setter.set_defaults(run=set_fields)
    propose_parser(commands)
    commands.add_parser("withdraw").add_argument("ref")
    commands.choices["withdraw"].set_defaults(run=withdraw)
    acceptor = commands.add_parser("accept", help="accept undecided proposals for the owner, only when the owner asks in chat")
    acceptor.add_argument("refs", nargs="+", metavar="REF")
    acceptor.set_defaults(run=accept)
    replier = commands.add_parser("reply")
    replier.add_argument("ref")
    replier.add_argument("text")
    replier.set_defaults(run=reply)
    applier = commands.add_parser("apply")
    applier.add_argument("ref", nargs="?")
    applier.set_defaults(run=apply)
    differ = commands.add_parser("diff", help="print how the spec changed between two revisions, files or checkouts")
    differ.add_argument("sides", nargs="*", metavar="SIDE")
    differ.set_defaults(run=diff)
    exporter = commands.add_parser("export", help="write the spec and definitions as one read-only HTML page")
    exporter.add_argument("file", nargs="?", metavar="FILE", help="where to write the page (default: docs/spec.html beside the spec)")
    exporter.set_defaults(run=export)
    for name in ("ui", "serve"):
        server = commands.add_parser(name, help="serve the review page and open it in the browser")
        server.add_argument("--port", type=int)
        server.add_argument("--no-open", action="store_true")
        server.set_defaults(run=serve)
    starter = commands.add_parser("init", help="create an empty docs/spec.json in FOLDER (default: the current folder)")
    starter.add_argument("folder", nargs="?", default=".")
    starter.set_defaults(run=init)
    commands.add_parser("prompt", help="print instructions for AGENTS.md / CLAUDE.md").set_defaults(run=prompt)
    return root


def main():
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    args = sys.argv[1:]
    if not args or args[:1] in (["-h"], ["--help"]):
        print(USAGE)
        return
    if args[:1] in (["-V"], ["--version"]):
        print(f"specloop {__version__}")
        return
    if args[0] not in COMMANDS:
        args = ["read"] + args
    parsed = parser().parse_args(args)
    if parsed.command == "diff" and len(parsed.sides) > 2:
        sys.exit("Give at most FROM and TO.")
    if parsed.command not in ("init", "prompt"):
        root = find_root()
        if not root:
            sys.exit(missing_spec())
        use(root)
    parsed.run(parsed)
