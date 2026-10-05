"""End-to-end setup check against Pi's RPC extension UI (no model calls)."""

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
        model = "gemini-3.1-flash-lite"
        big = "gemini-3.5-flash"
        with tempfile.TemporaryDirectory() as agent_dir:
            env = os.environ | {
                "PI_CODING_AGENT_DIR": agent_dir,
                "PI_OFFLINE": "1",
                "PI_SKIP_VERSION_CHECK": "1",
                **({} if live else {"VERTEX_ACCESS_TOKEN": "test-token"}),
            }
            config = Path(agent_dir) / "vertex-gemini-search.json"

            def start():
                return subprocess.Popen(
                    ["pi", "--mode", "rpc", "--no-session", "-e", str(PACKAGE)],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                    env=env,
                )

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

            def setup(proc, answers):
                send(proc, {"id": "setup", "type": "prompt", "message": "/setup-search"})
                prompts = []
                while True:
                    event = receive(proc)
                    if event.get("type") == "extension_ui_request" and event.get("method") in ("input", "select"):
                        prompts.append(event["title"])
                        answer = next(answers)
                        if event["method"] == "select" and answer is not None:
                            if answer.startswith("Keep"):
                                answer = event["options"][0]
                            self.assertIn(answer, event["options"])
                        send(proc, {"type": "extension_ui_response", "id": event["id"],
                                    **({"cancelled": True} if answer is None else {"value": answer})})
                    if event.get("type") == "response" and event.get("id") == "setup":
                        self.assertTrue(event["success"], event)
                        return prompts

            with start() as proc:
                send(proc, {"id": "commands", "type": "get_commands"})
                commands = receive(proc)
                self.assertIn("setup-search", [c["name"] for c in commands["data"]["commands"]])
                prompts = setup(proc, iter([project, region, model, big, "Keep"]))
                self.assertEqual(len(prompts), 5 if live else 2)
                expected = {"projectId": project, "region": region}
                if live:
                    expected["models"] = {"short": model, "long": big}
                self.assertEqual(json.loads(config.read_text()), expected)
                setup(proc, iter(["another-project", None]))
                self.assertEqual(json.loads(config.read_text()), expected)
                setup(proc, iter(["invalid/project"]))
                self.assertEqual(json.loads(config.read_text()), expected)

            with start() as proc:
                prompts = setup(proc, iter(["", "", "Keep", "Keep", big]))
                self.assertEqual(len(prompts), 5 if live else 2)
                if live:
                    expected["models"] = {"short": model, "long": big, "fetch": big}
                self.assertEqual(json.loads(config.read_text()), expected)


if __name__ == "__main__":
    unittest.main()
