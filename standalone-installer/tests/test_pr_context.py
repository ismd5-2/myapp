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
                "repo": {"full_name": "example-dev/widget", "id": 78102345},
                "ref": branch,
                "sha": sha,
            }
        }

        def check(payload):
            result = subprocess.run(
                ["jq", "-e", "--argjson","repo_id","78102345","--arg", "repo", "example-dev/widget", "--arg", "sha", sha, "--arg", "branch", branch, predicate],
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
            ("repo", {"full_name": "prior-org/widget", "id": 78102345}),
            ("repo", {"full_name": "example-dev/widget", "id": 78102346}),
            ("repo", {"full_name": "fork/widget", "id": 78102345}),
        ):
            with self.subTest(field=field, value=value):
                invalid = copy.deepcopy(pull)
                invalid["head"][field] = value
                self.assertFalse(check([invalid]))
