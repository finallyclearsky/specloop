#!/usr/bin/env python3
import argparse
import hashlib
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
from urllib.parse import parse_qs, urlparse

HOME = Path(__file__).resolve().parent
DIST = HOME / "dist"
RELATIVE = Path("docs") / "spec.json"
KINDS = ("behavior", "guideline")
LISTS = {"definition": ("definitions", "Definitions", "Terms that entries link to as [label](definition-id)."), "principle": ("principles", "Principles", "Rules that hold across the whole project.")}
LINK = re.compile(r"\[([^\]]+)\]\(([^)\s]+)\)")
STATUSES = ("current", "open defect", "not checked")
COMMANDS = ("read", "todo", "set", "propose", "withdraw", "accept", "reply", "apply", "diff", "serve", "init")
EMPTY = {"principles": [], "groups": [], "definitions": []}
HOSTS = ("127.0.0.1", "localhost")
FIRST_PORT = 4700
PORT_SPAN = 200
USAGE = """usage: spec
       spec REF
       spec COMMAND ...

Reads and edits docs/spec.json of the repository you are in.

  spec                        In a terminal: open the review page. Elsewhere: print the outline.
  spec read [REF]             The whole spec as an outline, or one group or entry in full.
  spec todo                   What waits: decided proposals, owner notes, defects and needs.
  spec set REF ...            Change the test, status or needs of a behavior.
  spec propose ...            Propose to add, update or remove a group, an entry or a definition.
  spec withdraw REF           Take back an undecided proposal. A withdrawn p-add removes its entry.
  spec accept REF ...         Accept undecided proposals for the owner, only when the owner asks in chat.
  spec reply REF TEXT         Answer the owner in the thread of a group or an entry.
  spec apply [REF]            Apply the decided proposals and removal marks, or the one at REF.
  spec diff [FROM [TO]]       Print how the spec changed. FROM is HEAD and TO is the working tree by default.
  spec serve [--port N] [--no-open]
                              Serve the review page for this repository.
  spec init                   Create an empty docs/spec.json.

REF is a group path such as engine.layout, an entry path such as engine.layout.one-path-per-node,
or an entry id alone when it is unique. Principles live under principles, and definitions under definitions.
An entry links a definition as [label](definition-id).
Run spec COMMAND --help for the arguments of a command."""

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
    for folder in (here, *here.parents):
        if (folder / RELATIVE).is_file():
            return folder
    return None


def use(root):
    global ROOT, SPEC
    ROOT = root
    SPEC = root / RELATIVE


def load():
    return json.loads(SPEC.read_text())


def dump(spec):
    return json.dumps(spec, indent=2, ensure_ascii=False) + "\n"


def save(spec):
    SPEC.write_text(dump(spec))


def hash_of(text):
    value = 0x811C9DC5
    units = text.encode("utf-16-le")
    for i in range(0, len(units), 2):
        value ^= units[i] | (units[i + 1] << 8)
        value = (value * 0x01000193) & 0xFFFFFFFF
    return format(value, "x")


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


def last_from(review):
    thread = review.get("thread") or []
    return thread[-1]["from"] if thread else None


def state_of(node):
    review = node["item"].get("review")
    if not review:
        return "accepted" if node["kind"] == "group" else "new"
    if review["decision"] == "open":
        return "answered" if last_from(review) == "claude" else "new"
    same = review["textHash"] == hash_of(text_of(node))
    if review["decision"] == "accepted":
        return "accepted" if same else "changed"
    if not same:
        return "changed"
    return "answered" if last_from(review) == "claude" else "flagged"


def proposal_label(proposal):
    decision = proposal.get("decision")
    return f"p-{proposal['op']}" + (f" {decision}" if decision else "")


def labels(node):
    item = node["item"]
    out = []
    proposal = item.get("proposal")
    if proposal:
        out.append(proposal_label(proposal))
    state = state_of(node)
    if state != "accepted" and not (proposal and state == "new"):
        out.append(state)
    if (item.get("review") or {}).get("remove"):
        out.append("marked for removal")
    if item.get("status", "current") != "current":
        out.append(item["status"])
    out += [f"needs: {need}" for need in item.get("needs", [])]
    return "".join(f" [{label}]" for label in out)


def entry_line(node):
    kind = " (guideline)" if node["kind"] == "guideline" else ""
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
    lines = [f"Proposal: {proposal_label(proposal)}"]
    for field in ("text", "title", "description", "test", "reason"):
        if field in proposal:
            value = ", ".join(tests_of(proposal[field])) if field == "test" else proposal[field]
            lines.append(f"  {field.capitalize()}: {value}")
    return lines


def thread_lines(item):
    thread = (item.get("review") or {}).get("thread") or []
    return (["Thread:"] + [f"  {m['from']}: {m['text']}" for m in thread]) if thread else []


def review_lines(node):
    item = node["item"]
    lines = [f"Review: {state_of(node)}"]
    if (item.get("review") or {}).get("remove"):
        lines.append("The owner marked it for removal.")
    if item.get("proposal"):
        lines += proposal_lines(item["proposal"])
    return lines + thread_lines(item)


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
    needs = item.get("needs", [])
    return lines + [f"Status: {item['status']}", f"Needs: {'; '.join(needs) if needs else 'nothing'}"]


def group_lines(node):
    group = node["group"]
    if not group:
        name, title, _ = LISTS[node["kind"]]
        return [f"Group: {name} - {title}"]
    lines = [f"Group: {group['key']} - {group['item']['title']}"]
    return lines + ([f"  {group['item']['description']}"] if group["item"]["description"] else [])


def sibling_lines(spec, node):
    home = node["group"] and node["group"]["key"]
    siblings = [n for n in nodes(spec) if n["kind"] != "group" and (n["group"] and n["group"]["key"]) == home and (home or n["kind"] == node["kind"]) and n["key"] != node["key"]]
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
    lines = [node["key"], f"Kind: {node['kind']}"] + group_lines(node) + [f"Text: {item['text']}"]
    lines += definition_lines(spec, node) + test_lines(spec, item) + review_lines(node) + sibling_lines(spec, node)
    return "\n".join(lines)


def group_detail(spec, node):
    item = node["item"]
    lines = [node["key"], "Kind: group", f"Title: {item['title']}", f"Description: {item['description']}"]
    if node["group"]:
        lines.append(f"Inside: {node['group']['key']} - {node['group']['item']['title']}")
    lines += review_lines(node)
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
        ("Answer: the owner wrote last in the thread", [n for n in every if last_from(n["item"].get("review") or {}) == "owner"]),
        ("Open defects", [n for n in every if n["item"].get("status") == "open defect"]),
        ("Needs work", [n for n in every if n["item"].get("needs") and n["item"].get("status") != "open defect"]),
        ("Waiting for the owner", [n for n in every if n["item"].get("proposal") and not is_decided(n) and last_from(n["item"].get("review") or {}) != "owner"]),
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
        sys.exit(f"{node['key']} is a {node['kind']}. Only a behavior has a test, a status and needs.")
    return node


def set_fields(args):
    spec = load()
    node = behavior(spec, args.ref)
    if args.test is not None:
        node["item"]["test"] = test_value(args.test)
    if args.status is not None:
        node["item"]["status"] = args.status
    if args.needs is not None:
        node["item"]["needs"] = args.needs
    save(spec)
    print(detail(spec, node))


def undecided(node):
    proposal = node["item"].get("proposal")
    if proposal and proposal.get("decision"):
        sys.exit(f"{node['key']} has a {proposal_label(proposal)}. Apply it, then propose again.")
    return proposal


def place(spec, where):
    if where == ".":
        return None, spec["groups"]
    if where in ("principles", "definitions"):
        return where, spec.setdefault(where, [])
    node = find(spec, where)
    if node["kind"] != "group":
        sys.exit(f"{where} is not a group.")
    return node, node["item"]


def new_entry(args, kind):
    entry = {"id": args.id, "text": args.text}
    if kind == "behavior":
        entry.update({"test": test_value(args.test or []), "status": args.status or "not checked"})
        entry["needs"] = args.needs if args.needs is not None else ([] if args.test else ["write the test"])
    entry["proposal"] = {"op": "add", "reason": args.reason}
    return entry


def new_group(args):
    return {"id": args.id, "title": args.title, "description": args.description, "behaviors": [], "groups": [], "proposal": {"op": "add", "reason": args.reason}}


def taken(spec, args, container):
    if args.title is not None:
        listing = container if isinstance(container, list) else container["groups"]
        return any(g["id"] == args.id for g in listing)
    return any(n["kind"] != "group" and n["item"]["id"] == args.id for n in nodes(spec))


def check_links(spec, *texts):
    known = {d["id"] for d in spec.get("definitions", [])}
    missing = [i for i in linked_ids([t for t in texts if t]) if i not in known]
    if missing:
        sys.exit(f"No definition {', '.join(missing)}. Link a definition as [label](definition-id).")


def propose_add(spec, args):
    if (args.text is None) == (args.title is None):
        sys.exit("Give --text for an entry, or --title and --description for a group.")
    where, container = place(spec, args.where)
    if taken(spec, args, container):
        sys.exit(f"The id {args.id} is taken.")
    if where == "definitions":
        container.append(new_entry(args, "definition"))
        check_links(spec, args.text)
        return f"definitions.{args.id}"
    check_links(spec, args.text, args.description)
    if args.title is not None:
        if where == "principles":
            sys.exit("Principles hold no groups.")
        (container if isinstance(container, list) else container["groups"]).append(new_group(args))
        return f"{where['key']}.{args.id}" if where else args.id
    if where is None:
        sys.exit("An entry goes in a group. Name the group, or principles.")
    if where == "principles":
        container.append(new_entry(args, "principle"))
        return f"principles.{args.id}"
    kind = "guideline" if args.guideline else "behavior"
    container.setdefault(kind + "s", []).append(new_entry(args, kind))
    return f"{where['key']}.{args.id}"


def propose_update(spec, args):
    node = find(spec, args.ref)
    proposal = undecided(node)
    fields = {"text": args.text} if node["kind"] != "group" else {"title": args.title, "description": args.description}
    fields = {k: v for k, v in fields.items() if v is not None}
    if args.test is not None:
        if node["kind"] != "behavior":
            sys.exit(f"{node['key']} is a {node['kind']}. Only a behavior has tests.")
        fields["test"] = test_value(args.test)
    if not fields:
        sys.exit("Give --text or --test for an entry, or --title or --description for a group.")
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
    print("\n".join(f"Accepted {proposal_label(n['item']['proposal'])} on {n['key']}." for n in found) or "Nothing to accept.")


def reply(args):
    spec = load()
    node = find(spec, args.ref)
    review = node["item"].get("review") or {"decision": "open", "textHash": hash_of(text_of(node))}
    review["thread"] = (review.get("thread") or []) + [{"from": "claude", "text": args.text}]
    node["item"]["review"] = review
    save(spec)
    print(detail(spec, node))


def apply_node(node):
    item = node["item"]
    proposal = item.get("proposal")
    if not proposal:
        node["list"].remove(item)
        return f"Removed {node['key']}, which the owner marked for removal."
    accepted = proposal["decision"] == "accepted"
    if (proposal["op"], accepted) in (("add", False), ("remove", True)):
        node["list"].remove(item)
        return f"Removed {node['key']}: {proposal_label(proposal)}."
    del item["proposal"]
    if accepted:
        for field in ("text", "title", "description", "test"):
            if field in proposal:
                item[field] = proposal[field]
        item["review"] = {"decision": "accepted", "textHash": hash_of(text_of(node))}
    elif item.get("review"):
        item["review"].pop("thread", None)
    return f"Applied {proposal_label(proposal)} to {node['key']}."


def is_decided(node):
    item = node["item"]
    proposal = item.get("proposal")
    return bool(proposal.get("decision")) if proposal else bool((item.get("review") or {}).get("remove"))


def apply(args):
    spec = load()
    if args.ref:
        node = find(spec, args.ref)
        if not is_decided(node):
            sys.exit(f"{node['key']} has no decided proposal or removal mark.")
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
        return path.resolve().name, json.loads((path / RELATIVE).read_text())
    if path.is_file():
        return arg, json.loads(path.read_text())
    text = revision_text(arg)
    if text is None:
        sys.exit(f"{arg} is not a revision with a spec, a spec.json file or a checkout folder.")
    return arg, json.loads(text)


def defined(node):
    item = node["item"]
    if node["kind"] == "group":
        return {"title": item["title"], "description": item["description"]}
    return {"kind": node["kind"], "text": item["text"], "test": tests_of(item.get("test")), "status": item.get("status"), "needs": item.get("needs")}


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
        lines.append(f"    proposal now: {proposal_label(now['item']['proposal']) if now['item'].get('proposal') else 'none'}")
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


def init(_):
    root = top_of(Path.cwd()) or Path.cwd()
    target = root / RELATIVE
    if target.exists():
        sys.exit(f"{target} exists.")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(dump(EMPTY))
    print(f"Created {target}.")


def version_of(text):
    return hashlib.sha1(text.encode()).hexdigest()


def title():
    try:
        return (load().get("config") or {}).get("title") or ROOT.name
    except (OSError, ValueError):
        return ROOT.name


def working_side():
    text = SPEC.read_text()
    branch = (git("branch", "--show-current", check=False) or "").strip()
    detail = f"uncommitted, on {branch}" if branch else "the file on disk"
    return {"text": text, "version": version_of(text), "label": "working tree", "detail": detail}


def revision_side(revision):
    text = revision_text(revision)
    if text is None:
        return None
    commit = (git("log", "-1", "--format=%h %s", f"{revision}^{{commit}}", "--", check=False) or "").strip()
    return {"text": text, "version": version_of(text), "label": revision, "detail": commit}


def revisions():
    top, path = relative_spec()
    out = [{"rev": "", "label": "working tree", "detail": "the file on disk"}]
    if not top:
        return out
    seen = set()
    for line in (git("log", "-n", "40", "--format=%h%x09%s%x09%cr", "--", path, cwd=top, check=False) or "").splitlines():
        short, subject, age = (line.split("\t") + ["", ""])[:3]
        seen.add(short)
        out.append({"rev": short, "label": short, "detail": f"{subject} ({age})"})
    head = (git("log", "-1", "--format=%h%x09%s", cwd=top, check=False) or "").strip().split("\t")
    if head[0]:
        out.insert(1, {"rev": "HEAD", "label": "HEAD", "detail": " ".join(head)})
    for branch in (git("branch", "--format=%(refname:short)", cwd=top, check=False) or "").splitlines():
        out.append({"rev": branch, "label": branch, "detail": "branch"})
    return out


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
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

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
            self.send(200, {"root": str(ROOT), "name": ROOT.name, "title": title(), "file": RELATIVE.as_posix(), "git": bool(top_of(ROOT))})
        elif url.path == "/api/spec":
            revision = (parse_qs(url.query).get("rev") or [""])[0]
            try:
                found = revision_side(revision) if revision else working_side()
            except OSError:
                found = None
            self.send(200 if found else 404, found or {"error": "not found"})
        elif url.path == "/api/revisions":
            self.send(200, revisions())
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


def behavior_fields(parser):
    parser.add_argument("--test", nargs="*", metavar="TEST", help="every test that proves it, one per scenario, as path/to/file/test_name; --test alone clears it")
    parser.add_argument("--status", choices=STATUSES)
    parser.add_argument("--needs", nargs="*", metavar="NEED", help="what it still lacks; --needs alone clears it")


def propose_parser(commands):
    parser = commands.add_parser("propose", help="propose to add, update or remove a group or an entry")
    ops = parser.add_subparsers(dest="op", required=True)
    add = ops.add_parser("add", help="add an entry to a group, to principles or to definitions, or a group to a group or to the top (.)")
    add.add_argument("where")
    add.add_argument("id")
    add.add_argument("--text")
    add.add_argument("--guideline", action="store_true")
    add.add_argument("--title")
    add.add_argument("--description", default="")
    add.add_argument("--reason", required=True)
    behavior_fields(add)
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
    root = argparse.ArgumentParser(prog="spec", usage=USAGE)
    commands = root.add_subparsers(dest="command", required=True)
    commands.add_parser("read").add_argument("ref", nargs="?")
    commands.choices["read"].set_defaults(run=read)
    commands.add_parser("todo").set_defaults(run=todo)
    setter = commands.add_parser("set", help="change the test, status or needs of a behavior")
    setter.add_argument("ref")
    behavior_fields(setter)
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
    server = commands.add_parser("serve", help="serve the review page")
    server.add_argument("--port", type=int)
    server.add_argument("--no-open", action="store_true")
    server.set_defaults(run=serve)
    commands.add_parser("init").set_defaults(run=init)
    return root


def main():
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    args = sys.argv[1:]
    if args[:1] in (["-h"], ["--help"]):
        sys.exit(USAGE)
    if not args:
        args = ["serve"] if sys.stdout.isatty() else ["read"]
    elif args[0] not in COMMANDS:
        args = ["read"] + args
    parsed = parser().parse_args(args)
    if parsed.command == "diff" and len(parsed.sides) > 2:
        sys.exit("Give at most FROM and TO.")
    if parsed.command != "init":
        root = find_root()
        if not root:
            sys.exit("No docs/spec.json here or in a folder above. Run spec init.")
        use(root)
    parsed.run(parsed)


main()
