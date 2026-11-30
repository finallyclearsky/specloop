import json
import os
import pty
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from specloop_cli import cli

REPO = Path(__file__).resolve().parent.parent
SPEC_BIN = str(REPO / "specloop")


def run_spec(*args, cwd=None, env=None):
    merged = os.environ.copy()
    if env:
        merged.update(env)
    return subprocess.run(
        [sys.executable, SPEC_BIN, *args],
        cwd=cwd,
        env=merged,
        capture_output=True,
        text=True,
    )


class TestSpecCLI(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def load_spec(self):
        return json.loads((self.root / "docs" / "spec.json").read_text())

    def save_spec(self, data):
        (self.root / "docs" / "spec.json").write_text(json.dumps(data, indent=2) + "\n")

    def test_bare_spec_prints_usage_even_in_pty(self):
        master, slave = pty.openpty()
        try:
            proc = subprocess.Popen(
                [sys.executable, SPEC_BIN],
                cwd=self.root,
                stdin=slave,
                stdout=slave,
                stderr=slave,
                close_fds=True,
            )
            os.close(slave)
            chunks = []
            while True:
                try:
                    data = os.read(master, 4096)
                except OSError:
                    break
                if not data:
                    break
                chunks.append(data)
            code = proc.wait(timeout=5)
            output = b"".join(chunks).decode(errors="replace")
        finally:
            os.close(master)
        self.assertEqual(code, 0)
        self.assertIn("usage: specloop COMMAND", output)
        self.assertIn("specloop ui", output)

    def test_version_and_prompt(self):
        res = run_spec("--version", cwd=self.root)
        self.assertEqual(res.returncode, 0)
        self.assertRegex(res.stdout, r"^specloop \d+\.\d+\.\d+\n$")

        prompt_res = run_spec("prompt", cwd=self.root)
        self.assertEqual(prompt_res.returncode, 0)
        self.assertIn("docs/spec.json", prompt_res.stdout)
        self.assertIn("specloop propose", prompt_res.stdout)

    def test_init_creates_spec_once(self):
        res = run_spec("init", cwd=self.root)
        self.assertEqual(res.returncode, 0)
        self.assertTrue((self.root / "docs" / "spec.json").is_file())

        again = run_spec("init", cwd=self.root)
        self.assertNotEqual(again.returncode, 0)

    def test_init_in_a_folder_scopes_the_spec_to_it(self):
        subprocess.run(["git", "init", "-q"], cwd=self.root, check=True)
        folder = self.root / "packages" / "foo"
        folder.mkdir(parents=True)

        res = run_spec("init", "packages/foo", cwd=self.root)
        self.assertEqual(res.returncode, 0)
        self.assertTrue((folder / "docs" / "spec.json").is_file())
        self.assertFalse((self.root / "docs" / "spec.json").exists())

        inside = run_spec("propose", "add", ".", "p1", "--guideline", "--text", "A rule.", "--reason", "Test.", cwd=folder)
        self.assertEqual(inside.returncode, 0, inside.stderr)
        self.assertIn("p1", (folder / "docs" / "spec.json").read_text())

        outside = run_spec("read", cwd=self.root)
        self.assertNotEqual(outside.returncode, 0)
        self.assertIn("Specs in this repository: packages/foo.", outside.stderr)

        sibling = self.root / "packages" / "bar"
        sibling.mkdir()
        beside = run_spec("read", cwd=sibling)
        self.assertNotEqual(beside.returncode, 0)
        self.assertIn("Specs in this repository: ../foo.", beside.stderr)

        other = sibling
        here = run_spec("init", cwd=other)
        self.assertEqual(here.returncode, 0)
        self.assertTrue((other / "docs" / "spec.json").is_file())
        self.assertFalse((self.root / "docs" / "spec.json").exists())

        missing = run_spec("init", "packages/none", cwd=self.root)
        self.assertNotEqual(missing.returncode, 0)
        self.assertFalse((self.root / "packages" / "none").exists())

    def test_spec_above_the_repository_is_not_used(self):
        run_spec("init", cwd=self.root)
        repo = self.root / "repo"
        deep = repo / "src" / "deep"
        deep.mkdir(parents=True)

        without_git = run_spec("read", cwd=deep)
        self.assertEqual(without_git.returncode, 0, without_git.stderr)

        subprocess.run(["git", "init", "-q"], cwd=repo, check=True)
        outside_spec = run_spec("read", cwd=deep)
        self.assertNotEqual(outside_spec.returncode, 0)
        self.assertIn("specloop init", outside_spec.stderr)

        run_spec("init", cwd=repo)
        inside_spec = run_spec("read", cwd=deep)
        self.assertEqual(inside_spec.returncode, 0, inside_spec.stderr)

    def test_definition_proposals_and_link_validation(self):
        run_spec("init", cwd=self.root)

        res = run_spec(
            "propose", "add", "definitions", "token",
            "--title", "Session Token",
            "--text", "An opaque bearer string issued on sign-in.",
            "--reason", "Used across auth behaviors",
            cwd=self.root,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("Term: Session Token", res.stdout)

        res = run_spec(
            "propose", "update", "definitions.token",
            "--title", "Access Token",
            "--text", "An opaque bearer token issued on sign-in.",
            "--reason", "Clarify term",
            cwd=self.root,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("Term: Access Token", res.stdout)

        run_spec(
            "propose", "add", ".", "auth",
            "--title", "Authentication",
            "--description", "Sign-in and sessions.",
            "--reason", "Initial auth group",
            cwd=self.root,
        )

        bad = run_spec(
            "propose", "add", "auth", "bad-link",
            "--text", "Uses a [missing](no-such-def).",
            "--reason", "Test validation",
            cwd=self.root,
        )
        self.assertNotEqual(bad.returncode, 0)
        self.assertIn("No definition no-such-def", bad.stderr)

        good = run_spec(
            "propose", "add", "auth", "expire-token",
            "--text", "An [access token](token) expires after 24 hours.",
            "--reason", "Limit session lifetime",
            cwd=self.root,
        )
        self.assertEqual(good.returncode, 0, good.stderr)
        self.assertIn("Definitions:", good.stdout)

    def test_proposal_lifecycle_set_reply_and_withdraw(self):
        run_spec("init", cwd=self.root)
        run_spec(
            "propose", "add", ".", "auth",
            "--title", "Authentication",
            "--description", "Sign-in and sessions.",
            "--reason", "Initial auth group",
            cwd=self.root,
        )
        run_spec(
            "propose", "add", "auth", "expire-token",
            "--text", "Tokens expire after 24 hours.",
            "--reason", "Limit session lifetime",
            cwd=self.root,
        )

        todo = run_spec("todo", cwd=self.root)
        self.assertEqual(todo.returncode, 0)
        self.assertIn("Waiting for the owner", todo.stdout)

        accepted = run_spec("accept", "auth", "auth.expire-token", cwd=self.root)
        self.assertEqual(accepted.returncode, 0, accepted.stderr)

        applied = run_spec("apply", cwd=self.root)
        self.assertEqual(applied.returncode, 0, applied.stderr)
        self.assertNotIn("proposal", self.load_spec()["groups"][0]["behaviors"][0])

        self.assertEqual(self.load_spec()["groups"][0]["behaviors"][0], {"id": "expire-token", "text": "Tokens expire after 24 hours.", "test": ""})

        updated = run_spec("set", "expire-token", "--test", "tests/auth_test.py/test_expiry", cwd=self.root)
        self.assertEqual(updated.returncode, 0, updated.stderr)
        self.assertIn("Test: tests/auth_test.py/test_expiry", updated.stdout)
        self.assertNotIn("Status", updated.stdout)
        self.assertNotIn("Needs", updated.stdout)
        self.assertEqual(run_spec("todo", cwd=self.root).stdout.strip(), "Nothing waits.")

        for flag in ("--status", "--needs"):
            refused = run_spec("set", "expire-token", "--test", "a/b", flag, "current", cwd=self.root)
            self.assertNotEqual(refused.returncode, 0)

        data = self.load_spec()
        data["groups"][0]["behaviors"][0]["thread"] = [{"from": "owner", "text": "Should it be configurable?"}]
        self.save_spec(data)

        self.assertIn("Answer: the owner commented", run_spec("todo", cwd=self.root).stdout)

        replied = run_spec("reply", "expire-token", "Yes, via AUTH_TTL_HOURS.", cwd=self.root)
        self.assertEqual(replied.returncode, 0, replied.stderr)
        self.assertEqual(self.load_spec()["groups"][0]["behaviors"][0]["thread"][-1]["from"], "agent")

        run_spec(
            "propose", "update", "expire-token",
            "--text", "Tokens expire after 12 hours.",
            "--reason", "Shorter TTL",
            cwd=self.root,
        )
        self.assertIn("[proposal to change]", run_spec("read", cwd=self.root).stdout)
        withdrawn = run_spec("withdraw", "expire-token", cwd=self.root)
        self.assertEqual(withdrawn.returncode, 0, withdrawn.stderr)
        self.assertEqual(withdrawn.stdout.strip(), "Withdrew the proposal to change on auth.expire-token.")
        self.assertNotIn("proposal", self.load_spec()["groups"][0]["behaviors"][0])

    def test_project_wide_guidelines(self):
        run_spec("init", cwd=self.root)
        added = run_spec("propose", "add", ".", "fast", "--guideline", "--text", "Stay fast.", "--reason", "Speed.", cwd=self.root)
        self.assertEqual(added.returncode, 0, added.stderr)
        self.assertIn("guidelines.fast", added.stdout)
        self.assertEqual(self.load_spec()["guidelines"][0]["id"], "fast")
        self.assertIn("# guidelines - Guidelines", run_spec("read", cwd=self.root).stdout)

        behavior = run_spec("propose", "add", ".", "loose", "--text", "A behavior.", "--reason", "Test.", cwd=self.root)
        self.assertNotEqual(behavior.returncode, 0)
        self.assertIn("--guideline", behavior.stderr)

    def test_old_spec_is_converted(self):
        run_spec("init", cwd=self.root)
        self.save_spec({
            "principles": [
                {
                    "id": "fast",
                    "text": "Stay fast.",
                    "thread": [
                        {"from": "owner", "text": "How fast?"},
                        {"from": "claude", "text": "Under 50ms."},
                    ],
                }
            ],
            "groups": [
                {
                    "id": "auth",
                    "title": "Authentication",
                    "description": "",
                    "behaviors": [{"id": "sign-in", "text": "Signs in.", "test": "", "status": "open defect", "needs": ["write the test"]}],
                    "groups": [],
                }
            ],
            "definitions": [],
        })
        self.assertEqual(run_spec("todo", cwd=self.root).stdout.strip(), "Nothing waits.")
        outline = run_spec("read", cwd=self.root).stdout
        self.assertIn("- fast: Stay fast.", outline)
        self.assertNotIn("open defect", outline)
        self.assertNotIn("needs", outline)
        self.assertIn("principles", self.load_spec())

        res = run_spec("reply", "guidelines.fast", "Under 40ms.", cwd=self.root)
        self.assertEqual(res.returncode, 0, res.stderr)
        data = self.load_spec()
        self.assertNotIn("principles", data)
        self.assertEqual([m["from"] for m in data["guidelines"][0]["thread"]], ["owner", "agent", "agent"])
        self.assertEqual(data["groups"][0]["behaviors"][0], {"id": "sign-in", "text": "Signs in.", "test": ""})

    def test_diff_two_files(self):
        run_spec("init", cwd=self.root)
        before = self.root / "before.json"
        after = self.root / "after.json"
        before.write_text(json.dumps({"principles": [{"id": "p1", "text": "Old rule."}], "groups": [], "definitions": []}))
        after.write_text(json.dumps({"guidelines": [{"id": "p1", "text": "New rule."}, {"id": "p2", "text": "Added."}], "groups": [], "definitions": []}))
        res = run_spec("diff", str(before), str(after), cwd=self.root)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("~ guidelines.p1", res.stdout)
        self.assertIn("+ guidelines.p2", res.stdout)

    def test_export_writes_a_read_only_page(self):
        run_spec("init", cwd=self.root)
        self.save_spec({
            "guidelines": [{"id": "fast", "text": "Stay </script> fast.", "thread": [{"from": "owner", "text": "How fast?"}]}],
            "definitions": [{"id": "token", "title": "Token", "text": "A bearer string.", "proposal": {"op": "update", "text": "Changed.", "reason": "Why."}}],
            "groups": [
                {
                    "id": "auth",
                    "title": "Authentication",
                    "description": "",
                    "behaviors": [
                        {"id": "sign-in", "text": "Signs in.", "test": ""},
                        {"id": "sign-out", "text": "Signs out.", "test": "", "proposal": {"op": "add", "reason": "New."}},
                    ],
                    "groups": [],
                }
            ],
            "config": {"title": "Demo"},
        })
        res = run_spec("export", cwd=self.root)
        self.assertEqual(res.returncode, 0, res.stderr)
        page = (self.root / "docs" / "spec.html").read_text()
        self.assertIn("<title>Demo spec</title>", page)
        self.assertNotIn('src="', page.split("</head>")[0])
        data = json.loads(page.split('id="spec-data">')[1].split("</script>")[0])
        self.assertEqual(data["title"], "Demo")
        self.assertEqual(data["spec"]["guidelines"], [{"id": "fast", "text": "Stay </script> fast."}])
        self.assertEqual(data["spec"]["definitions"], [{"id": "token", "title": "Token", "text": "A bearer string."}])
        self.assertEqual([b["id"] for b in data["spec"]["groups"][0]["behaviors"]], ["sign-in"])

        named = run_spec("export", "out.html", cwd=self.root)
        self.assertEqual(named.returncode, 0, named.stderr)
        self.assertTrue((self.root / "out.html").is_file())

    def test_http_api_and_static_assets(self):
        run_spec("init", cwd=self.root)
        cli.use(self.root)
        server, port = cli.bind(0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{port}"
        try:
            with urllib.request.urlopen(f"{base}/api/info") as resp:
                info = json.loads(resp.read())
                self.assertEqual(info["root"], str(self.root))
                self.assertNotIn("git", info)

            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(f"{base}/api/revisions")
            self.assertEqual(ctx.exception.code, 404)

            self.save_spec({"principles": [{"id": "old", "text": "Old rule.", "status": "current"}], "groups": [], "definitions": []})
            with urllib.request.urlopen(f"{base}/api/spec") as resp:
                side = json.loads(resp.read())
                self.assertIn("version", side)
                self.assertEqual(json.loads(side["text"]), {"guidelines": [{"id": "old", "text": "Old rule."}], "groups": [], "definitions": []})

            updated = json.loads(side["text"])
            updated["guidelines"].append({"id": "local", "text": "Works offline."})
            payload = json.dumps({"text": json.dumps(updated, indent=2) + "\n", "version": side["version"]}).encode()
            req = urllib.request.Request(f"{base}/api/spec", data=payload, method="PUT", headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req) as resp:
                self.assertEqual(resp.status, 200)

            stale = urllib.request.Request(f"{base}/api/spec", data=payload, method="PUT", headers={"Content-Type": "application/json"})
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(stale)
            self.assertEqual(ctx.exception.code, 409)

            foreign = urllib.request.Request(f"{base}/api/info", headers={"Origin": "https://evil.example"})
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(foreign)
            self.assertEqual(ctx.exception.code, 403)

            with urllib.request.urlopen(f"{base}/") as resp:
                self.assertIn('<div id="root"></div>', resp.read().decode())
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
