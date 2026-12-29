"""Exercise saved thinking commands in real Pi RPC processes, without model calls."""

import json
import os
import select
import subprocess
import tempfile
import unittest
from pathlib import Path

PACKAGE = Path(__file__).resolve().parents[1]


class ThinkingCommandTest(unittest.TestCase):
    def test_all_tools_persist_and_reload(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "vertex-gemini-search.json"
            original = {"projectId": "sample-project", "region": "eu"}
            config.write_text(json.dumps(original))
            env = os.environ | {"PI_CODING_AGENT_DIR": directory, "PI_OFFLINE": "1"}

            def run_commands(commands):
                proc = subprocess.Popen(
                    ["pi", "--mode", "rpc", "--offline", "--no-session", "--no-extensions",
                     "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files",
                     "-e", str(PACKAGE)],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
                )
                buffer = b""
                notifications = []
                try:
                    for index, command in enumerate(commands):
                        message = {"id": str(index), "type": "prompt", "message": command}
                        proc.stdin.write((json.dumps(message) + "\n").encode())
                        proc.stdin.flush()
                        while True:
                            while b"\n" not in buffer:
                                ready, _, _ = select.select([proc.stdout], [], [], 20)
                                self.assertTrue(ready, "Pi RPC response timed out")
                                chunk = os.read(proc.stdout.fileno(), 65536)
                                self.assertTrue(chunk, "Pi RPC exited unexpectedly")
                                buffer += chunk
                            line, buffer = buffer.split(b"\n", 1)
                            event = json.loads(line)
                            if event.get("type") == "extension_ui_request" and event.get("method") == "notify":
                                notifications.append(event)
                            if event.get("type") == "response" and event.get("id") == str(index):
                                self.assertTrue(event["success"], event)
                                break
                    return notifications
                finally:
                    proc.terminate()
                    proc.communicate(timeout=10)

            notices = run_commands([
                "/web-search thinking web_search low",
                "/web-search thinking web_research medium",
                "/web-search thinking web_fetch minimal",
                "/web-search thinking status",
            ])
            expected_status = "web_search: low, web_research: medium, web_fetch: minimal"
            self.assertEqual(notices[-1]["message"], expected_status)
            self.assertEqual(json.loads(config.read_text()), original | {
                "thinking": {"short": "low", "long": "medium", "fetch": "minimal"},
            })
            notices = run_commands(["/web-search thinking", "/web-search thinking web_fetch default"])
            self.assertEqual(notices[0]["message"], expected_status)
            self.assertEqual(json.loads(config.read_text())["thinking"]["fetch"], "default")


if __name__ == "__main__":
    unittest.main()
