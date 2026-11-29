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

from spec_cli import cli

REPO = Path(__file__).resolve().parent.parent
SPEC_BIN = str(REPO / "spec")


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

    def test_bare_spec_prints_usage_even_in_pty(self):
        # Simulate an agent running bare `spec` inside a PTY: must exit 0 with usage, never launch a server/browser.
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
        self.assertIn("usage: spec COMMAND", output)
        self.assertIn("spec ui", output)

    def test_version_and_prompt(self):
        res = run_spec("--version", cwd=self.root)
        self.assertEqual(res.returncode, 0)
        self.assertTrue(res.stdout.startswith("spec "))

        prompt_res = run_spec("prompt", cwd=self.root)
        self.assertEqual(prompt_res.returncode, 0)
        self.assertIn("docs/spec.json", prompt_res.stdout)
        self.assertIn("spec propose", prompt_res.stdout)
        self.assertIn("never run `spec ui`", prompt_res.stdout)

    def test_full_workflow_and_definitions(self):
        # init
        res = run_spec("init", cwd=self.root)
        self.assertEqual(res.returncode, 0)
        self.assertTrue((self.root / "docs" / "spec.json").is_file())

        # init twice fails
        res2 = run_spec("init", cwd=self.root)
        self.assertNotEqual(res2.returncode, 0)

        # propose definition with both --title and --text
        res = run_spec(
            "propose", "add", "definitions", "token",
            "--title", "Session Token",
            "--text", "An opaque bearer string issued on sign-in.",
            "--reason", "Used across auth behaviors",
            cwd=self.root,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("Term: Session Token", res.stdout)

        # update definition term & text while p-add is undecided
        res = run_spec(
            "propose", "update", "definitions.token",
            "--title", "Access Token",
            "--text", "An opaque bearer token issued on sign-in.",
            "--reason", "Clarify term",
            cwd=self.root,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("Term: Access Token", res.stdout)

        # propose group and behavior referencing the definition
        res = run_spec(
            "propose", "add", ".", "auth",
            "--title", "Authentication",
            "--description", "Sign-in and sessions.",
            "--reason", "Initial auth group",
            cwd=self.root,
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        # broken definition link fails
        bad = run_spec(
            "propose", "add", "auth", "bad-link",
            "--text", "Uses a [missing](no-such-def).",
            "--reason", "Test validation",
            cwd=self.root,
        )
        self.assertNotEqual(bad.returncode, 0)
        self.assertIn("No definition no-such-def", bad.stderr)

        res = run_spec(
            "propose", "add", "auth", "expire-token",
            "--text", "An [access token](token) expires after 24 hours.",
            "--reason", "Limit session lifetime",
            cwd=self.root,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("Definitions:", res.stdout)

        # todo lists waiting proposals
        res = run_spec("todo", cwd=self.root)
        self.assertEqual(res.returncode, 0)
        self.assertIn("Waiting for the owner", res.stdout)

        # accept and apply
        res = run_spec("accept", "definitions.token", "auth", "auth.expire-token", cwd=self.root)
        self.assertEqual(res.returncode, 0, res.stderr)

        res = run_spec("apply", cwd=self.root)
        self.assertEqual(res.returncode, 0, res.stderr)
        data = self.load_spec()
        self.assertNotIn("proposal", data["definitions"][0])
        self.assertNotIn("proposal", data["groups"][0]["behaviors"][0])

        # set behavior fields
        res = run_spec(
            "set", "expire-token",
            "--test", "tests/auth_test.py/test_expiry",
            "--status", "current",
            "--needs",
            cwd=self.root,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("Status: current", res.stdout)
        self.assertIn("Needs: nothing", res.stdout)

        # owner comment + agent reply uses from="agent"
        data = self.load_spec()
        data["groups"][0]["behaviors"][0]["thread"] = [{"from": "owner", "text": "Should it be configurable?"}]
        (self.root / "docs" / "spec.json").write_text(json.dumps(data, indent=2) + "\n")

        res = run_spec("todo", cwd=self.root)
        self.assertIn("Answer: the owner commented", res.stdout)

        res = run_spec("reply", "expire-token", "Yes, via AUTH_TTL_HOURS.", cwd=self.root)
        self.assertEqual(res.returncode, 0, res.stderr)
        data = self.load_spec()
        self.assertEqual(data["groups"][0]["behaviors"][0]["thread"][-1]["from"], "agent")

        # withdraw undecided update
        res = run_spec(
            "propose", "update", "expire-token",
            "--text", "An [access token](token) expires after 12 hours.",
            "--reason", "Shorter TTL",
            cwd=self.root,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        res = run_spec("withdraw", "expire-token", cwd=self.root)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertNotIn("proposal", self.load_spec()["groups"][0]["behaviors"][0])

    def test_legacy_claude_thread_compat(self):
        run_spec("init", cwd=self.root)
        spec_data = {
            "principles": [{"id": "fast", "text": "Stay fast.", "thread": [{"from": "owner", "text": "How fast?"}, {"from": "claude", "text": "Under 50ms."}]}],
            "groups": [],
            "definitions": [],
        }
        (self.root / "docs" / "spec.json").write_text(json.dumps(spec_data, indent=2) + "\n")
        res = run_spec("todo", cwd=self.root)
        self.assertEqual(res.returncode, 0)
        self.assertEqual(res.stdout.strip(), "Nothing waits.")

    def test_diff_two_files(self):
        run_spec("init", cwd=self.root)
        before = self.root / "before.json"
        after = self.root / "after.json"
        before.write_text(json.dumps({"principles": [{"id": "p1", "text": "Old rule."}], "groups": [], "definitions": []}))
        after.write_text(json.dumps({"principles": [{"id": "p1", "text": "New rule."}, {"id": "p2", "text": "Added."}], "groups": [], "definitions": []}))
        res = run_spec("diff", str(before), str(after), cwd=self.root)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("~ principles.p1", res.stdout)
        self.assertIn("+ principles.p2", res.stdout)

    def test_http_api_and_static_assets(self):
        run_spec("init", cwd=self.root)
        cli.use(self.root)
        server, port = cli.bind(0)
        # bind(0) chooses deterministic port from ROOT; start server in background thread
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{port}"
        try:
            # GET /api/info
            with urllib.request.urlopen(f"{base}/api/info") as resp:
                info = json.loads(resp.read())
                self.assertEqual(info["root"], str(self.root))
                self.assertNotIn("git", info)

            # GET /api/revisions should be 404 (removed)
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(f"{base}/api/revisions")
            self.assertEqual(ctx.exception.code, 404)

            # GET /api/spec and PUT /api/spec
            with urllib.request.urlopen(f"{base}/api/spec") as resp:
                side = json.loads(resp.read())
                self.assertIn("text", side)
                self.assertIn("version", side)

            updated = json.loads(side["text"])
            updated["principles"].append({"id": "local", "text": "Works offline."})
            payload = json.dumps({"text": json.dumps(updated, indent=2) + "\n", "version": side["version"]}).encode()
            req = urllib.request.Request(f"{base}/api/spec", data=payload, method="PUT", headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req) as resp:
                self.assertEqual(resp.status, 200)

            # Stale version PUT returns 409
            req2 = urllib.request.Request(f"{base}/api/spec", data=payload, method="PUT", headers={"Content-Type": "application/json"})
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(req2)
            self.assertEqual(ctx.exception.code, 409)

            # Non-local Origin rejected with 403
            req3 = urllib.request.Request(f"{base}/api/info", headers={"Origin": "https://evil.example"})
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(req3)
            self.assertEqual(ctx.exception.code, 403)

            # Static index.html is served from spec_cli/dist
            with urllib.request.urlopen(f"{base}/") as resp:
                html = resp.read().decode()
                self.assertIn('<div id="root"></div>', html)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
