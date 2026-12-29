"""End-to-end setup check against Pi's RPC extension UI (no model calls)."""

from contextlib import contextmanager
import json
import os
import select
import subprocess
import tempfile
import unittest
from pathlib import Path

PACKAGE = Path(__file__).resolve().parents[1]


class SetupSearchTest(unittest.TestCase):
    def test_setup_persists_and_cancel_does_not_save(self):
        live = os.environ.get("PI_VERTEX_TEST_LIVE") == "1"
        project = os.environ["VERTEX_PROJECT_ID"] if live else "sample-project"
        region = os.environ.get("VERTEX_REGION", "eu") if live else "us-central1"
        model = "gemini-3.8-flash"
        big = "gemini-4-neon"
        with tempfile.TemporaryDirectory() as agent_dir:
            env = os.environ | {
                "PI_CODING_AGENT_DIR": agent_dir,
                "PI_OFFLINE": "1",
                "PI_SKIP_VERSION_CHECK": "1",
                **({} if live else {"VERTEX_ACCESS_TOKEN": "test-token"}),
            }
            config = Path(agent_dir) / "vertex-gemini-search.json"

            @contextmanager
            def start():
                proc = subprocess.Popen(
                    ["pi", "--mode", "rpc", "--offline", "--no-session", "--no-extensions",
                     "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files",
                     *([] if live else ["-e", str(PACKAGE / "tests/fixtures/vertex_setup_mock.mjs")]),
                     "-e", str(PACKAGE)],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                    env=env,
                )
                try:
                    yield proc
                finally:
                    proc.terminate()
                    proc.communicate(timeout=10)

            buffers = {}

            def send(proc, message):
                proc.stdin.write((json.dumps(message) + "\n").encode())
                proc.stdin.flush()

            def receive(proc):
                buffer = buffers.get(proc.pid, b"")
                while b"\n" not in buffer:
                    ready, _, _ = select.select([proc.stdout], [], [], 20)
                    self.assertTrue(ready, "Pi RPC response timed out")
                    chunk = os.read(proc.stdout.fileno(), 65536)
                    self.assertTrue(chunk, "Pi RPC exited unexpectedly")
                    buffer += chunk
                line, buffers[proc.pid] = buffer.split(b"\n", 1)
                return json.loads(line)

            def setup(proc, answers, command="/web-search"):
                send(proc, {"id": "setup", "type": "prompt", "message": command})
                prompts = []
                while True:
                    event = receive(proc)
                    if event.get("type") == "extension_ui_request" and event.get("method") in ("input", "select"):
                        prompts.append(event["title"])
                        answer = next(answers)
                        if event["method"] == "select" and answer is not None:
                            if answer not in event["options"]:
                                answer = next((opt for opt in event["options"] if opt.startswith(answer + " ")), answer)
                            self.assertIn(answer, event["options"])
                        send(proc, {"type": "extension_ui_response", "id": event["id"],
                                    **({"cancelled": True} if answer is None else {"value": answer})})
                    if event.get("method") == "notify" and event.get("message", "").startswith("Could not finish Vertex setup:"):
                        self.fail(event["message"])
                    if event.get("type") == "response" and event.get("id") == "setup":
                        self.assertTrue(event["success"], event)
                        return prompts

            with start() as proc:
                send(proc, {"id": "commands", "type": "get_commands"})
                commands = receive(proc)
                names = {c["name"] for c in commands["data"]["commands"]}
                self.assertTrue({"web-search", "setup-search"} <= names, names)
                self.assertFalse(names & {"search-setup", "search-thinking", "search-pricing", "search-model", "search-backend"})
                self.assertEqual(setup(proc, iter([None]), "/setup-search"), setup(proc, iter([None])))
                prompts = setup(proc, iter(["Backend", "Google Cloud", "Project", project,
                                            "Location", region, "Web Search", "Gemini", model, "low",
                                            "Web Research", "Gemini", big, "medium", "Web Fetch", big, "default",
                                            "Test connection", "Back to settings", None]))
                self.assertIn("Connection successful", prompts[-2])
                self.assertIn(f"Google Cloud ({region})", prompts[-2])
                self.assertEqual(prompts[-2].count("Listed ·"), 3)
                self.assertTrue(prompts[0].startswith("Web Search Settings"))
                self.assertIn("Model for web_fetch", prompts)
                expected = {"projectId": project, "region": region,
                            "models": {"short": model, "long": big, "fetch": big},
                            "thinking": {"short": "low", "long": "medium", "fetch": "default"}}
                self.assertEqual(json.loads(config.read_text()), expected)
                # Esc cancels only the unfinished field.
                setup(proc, iter(["Web Search", "Gemini", big, "high", "Web Fetch", "Keep", None, None]))
                expected["models"]["short"] = big
                expected["thinking"]["short"] = "high"
                self.assertEqual(json.loads(config.read_text()), expected)
                setup(proc, iter(["Project", None, None]))
                self.assertEqual(json.loads(config.read_text()), expected)
                setup(proc, iter(["Project", "invalid/project", None]))
                self.assertEqual(json.loads(config.read_text()), expected)

            with start() as proc:
                prompts = setup(proc, iter(["Web Fetch", model, "Keep", "Done"]))
                self.assertEqual(len(prompts), 4)
                expected["models"]["fetch"] = model
                expected["thinking"]["fetch"] = "default"
                self.assertEqual(json.loads(config.read_text()), expected)
                if not live:
                    setup(proc, iter(["Web Search", "Claude", "claude-haiku-5-5", None, None]))
                    self.assertEqual(json.loads(config.read_text()), expected)
                    prompts = setup(proc, iter(["Web Search", "Claude", "claude-haiku-5-5", "2",
                                                "Web Research", "Claude", "claude-opus-5-6", "3",
                                                "Test connection", "Back to settings", "Done"]))
                    self.assertIn("Search provider", prompts)
                    self.assertIn("Listed · claude-haiku-5-5", prompts[-2])
                    self.assertIn("Listed · claude-opus-5-6", prompts[-2])
                    expected["claude"] = {
                        "short": {"model": "claude-haiku-5-5", "maxUses": 2},
                        "long": {"model": "claude-opus-5-6", "maxUses": 3},
                    }
                    self.assertEqual(json.loads(config.read_text()), expected)

            if not live:
                with start() as proc:
                    setup(proc, iter(["Web Search", "Gemini", "Keep", "Keep", "Done"]))
                    del expected["claude"]["short"]
                    self.assertEqual(json.loads(config.read_text()), expected)


if __name__ == "__main__":
    unittest.main()
