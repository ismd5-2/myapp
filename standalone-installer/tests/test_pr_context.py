"""Exercise the actual pre-checkout PR predicate against GitHub API array responses."""

import copy
from pathlib import Path
import re
import subprocess
import unittest


class PullRequestContextTests(unittest.TestCase):
    def test_exact_open_pull_request_identity(self):
        import json

        workflow = (
            Path(__file__).resolve().parents[2] / ".github/workflows/standalone-install-acceptance.yml"
        ).read_text()
        predicate = re.search(r"'(length == 1 and .*?)' >/dev/null", workflow, re.S).group(1)
        sha = "a" * 40
        branch = "feat/standalone-private-release-permit"
        pull = {
            "head": {
                "repo": {"full_name": "isbase64/myapp", "id": 1414460988},
                "ref": branch,
                "sha": sha,
            }
        }

        def check(payload):
            result = subprocess.run(
                ["jq", "-e", "--arg", "repo", "isbase64/myapp", "--arg", "sha", sha, "--arg", "branch", branch, predicate],
                input=json.dumps(payload),
                text=True,
                capture_output=True,
                check=False,
                timeout=10,
            )
            self.assertNotIn(result.returncode, (2, 3, 5), result.stderr)
            return result.returncode == 0

        self.assertTrue(check([pull]))
        self.assertFalse(check([]))
        self.assertFalse(check([pull, pull]))
        for field, value in (
            ("sha", "b" * 40),
            ("ref", "main"),
            ("repo", {"full_name": "issha-1/myapp", "id": 1414460988}),
            ("repo", {"full_name": "isbase64/myapp", "id": 1414460989}),
            ("repo", {"full_name": "fork/myapp", "id": 1414460988}),
        ):
            with self.subTest(field=field, value=value):
                invalid = copy.deepcopy(pull)
                invalid["head"][field] = value
                self.assertFalse(check([invalid]))
