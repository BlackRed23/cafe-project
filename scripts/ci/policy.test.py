"""Offline checks for required production-to-Azure CI gates."""

from pathlib import Path
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import re
import runpy
import unittest


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
RELEASE = runpy.run_path(str(ROOT / "scripts/ci/release-evidence.py"))


def job(name, next_name=None):
    block = WORKFLOW.split(f"\n  {name}:\n", 1)[1]
    return block.split(f"\n  {next_name}:\n", 1)[0] if next_name else block


class CIPolicyTests(unittest.TestCase):
    def test_all_branch_ci_and_parallel_quality_gates(self):
        self.assertEqual(re.findall(r"branches: \[([^]]+)\]", WORKFLOW), ["'**'", "main, production"])
        for name, following in (("build", "lint"), ("lint", "test"),
                                ("test", "security"), ("security", "docker")):
            with self.subTest(job=name):
                self.assertNotIn("needs:", job(name, following))
                self.assertIn("if: ${{ !(github.event_name == 'push' && github.ref_name == 'production') }}", job(name, following))
        self.assertEqual(set(re.findall(r"refs/heads/[\w/-]+", WORKFLOW)), {"refs/heads/main"})
        self.assertEqual(set(re.findall(r"ref_name == '([^']+)'", WORKFLOW)), {"production"})
        self.assertEqual(set(re.findall(r"vars\.([A-Z_]+)", WORKFLOW)),
                         {"CI_ENABLE_AZURE_DEPLOY", "CI_PUBLIC_API_URL"})

    def test_full_regression_and_security_gate(self):
        steps = job("test", "security")
        self.assertLess(steps.index("actions/checkout"), steps.index("npm run test:manifest:check"))
        self.assertLess(steps.index("npm run test:manifest:check"), steps.index("npm ci"))
        self.assertNotIn("test:manifest:sync", WORKFLOW)
        regression = job("test", "security")
        security = job("security", "docker")
        evidence = job("main-release-evidence", "production-release-gate")
        docker = job("docker", "main-release-evidence")
        self.assertIn('if [[ "$EVENT" == push && "$REF_NAME" == main ]]; then tier=full; fi', regression)
        self.assertIn('node scripts/ci/run-regression.cjs "$tier"', regression)
        self.assertIn("scanners: vuln,secret,misconfig", security)
        self.assertIn("exit-code: '1'", security)
        self.assertIn("needs: [build, lint, test, security, docker]", evidence)
        self.assertIn("TIER: ${{ needs.test.outputs.tier }}", evidence)
        self.assertIn("release-evidence.py record", evidence)
        self.assertIn("name: release-evidence-${{ github.run_attempt }}", evidence)
        self.assertIn("needs: [build, lint, test, security]", docker)
        self.assertIn("if: ${{ !(github.event_name == 'push' && github.ref_name == 'production') }}", docker)
        self.assertIn("push: ${{ github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch') }}", docker)
        self.assertIn("steps.image-build.outputs.digest", docker)

    def test_production_promotion_gate(self):
        gate = job("production-release-gate", "staging-integration")
        self.assertIn("github.event_name == 'push' && github.ref_name == 'production'", gate)
        self.assertIn("actions: read", gate)
        self.assertIn("release-evidence.py promote", gate)
        self.assertIn("name: promoted-release-${{ github.run_attempt }}", gate)
        self.assertNotIn("needs:", gate)
        self.assertNotIn("npm ci", gate)
        self.assertNotIn("build-push-action", gate)

    def test_staging_integration(self):
        staging = job("staging-integration", "azure-deploy")
        self.assertIn("needs: [production-release-gate]", staging)
        self.assertIn("github.event_name == 'push' && github.ref_name == 'production'", staging)
        self.assertIn("name: promoted-release-${{ github.run_attempt }}", staging)
        self.assertIn("packages: read", staging)
        self.assertIn("bash scripts/ci/staging-integration.sh", staging)
        self.assertNotIn("VPS_", staging)

    def test_azure_deploy(self):
        deploy = job("azure-deploy")
        self.assertIn("needs: [production-release-gate, staging-integration]", deploy)
        self.assertIn("github.event_name == 'push'", deploy)
        self.assertIn("github.ref_name == 'production'", deploy)
        self.assertIn("git fetch origin production", deploy)
        self.assertIn("git rev-parse origin/production", deploy)
        deploy_script = (ROOT / "deploy/deploy-azure.sh").read_text(encoding="utf-8")
        self.assertIn("git rev-parse origin/production", deploy_script)
        self.assertNotIn("origin/main", deploy_script)
        self.assertIn("vars.CI_ENABLE_AZURE_DEPLOY == 'true'", deploy)
        self.assertIn("environment: Production", deploy)
        self.assertIn("name: promoted-release-${{ github.run_attempt }}", deploy)
        self.assertIn("bash deploy/deploy-azure.sh", deploy)
        for field, secret in (("host", "VPS_HOST"), ("username", "VPS_USERNAME"),
                              ("key", "VPS_SSH_KEY")):
            self.assertIn(f"{field}: ${{{{ secrets.{secret} }}}}", deploy)
        self.assertNotIn("fingerprint", deploy.lower())
        self.assertNotIn("docker compose up", deploy)


class ReleaseEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime.now(timezone.utc)
        self.source = "a" * 40
        self.tree = "b" * 40
        self.config = "c" * 64
        self.run = {"id": 123, "run_attempt": 2, "event": "push", "head_branch": "main",
                    "head_sha": self.source, "path": ".github/workflows/ci.yml",
                    "head_repository": {"full_name": "Owner/Repo"}, "status": "completed",
                    "conclusion": "success", "created_at": self.now.isoformat(),
                    "updated_at": self.now.isoformat()}
        self.proof = {"schema": 1, "tier": "full", "source_sha": self.source,
                      "source_tree": self.tree, "run_id": 123, "run_attempt": 2,
                      "build_config": self.config, "recorded_at": self.now.isoformat(),
                      "images": {app: f"ghcr.io/owner/cafe-{app}@sha256:" + "d" * 64
                                 for app in ("api", "agent", "web")}}

    def validate(self, proof):
        RELEASE["validate_proof"](proof, self.run, self.source, self.tree,
                                 self.config, "Owner", self.now)

    def select(self, runs):
        return RELEASE["select_run"](runs, "Owner/Repo", self.source, self.now)

    def test_valid_release(self):
        self.assertEqual(self.select([self.run]), self.run)
        self.validate(self.proof)

    def test_reject_wrong_run_source_or_status(self):
        for key, value in (("head_sha", "e" * 40), ("head_branch", "production"),
                           ("path", ".github/workflows/other.yml"), ("event", "pull_request"),
                           ("head_repository", {"full_name": "Other/Repo"}),
                           ("conclusion", "failure"), ("status", "in_progress"),
                           ("updated_at", (self.now - timedelta(days=8)).isoformat())):
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.select([{**self.run, key: value}])
        with self.assertRaises(ValueError):
            self.select([])

    def test_latest_failure_does_not_fallback(self):
        latest = {**self.run, "id": 124, "conclusion": "failure"}
        with self.assertRaises(ValueError):
            self.select([self.run, latest])

    def test_reject_mismatched_or_expired_evidence(self):
        for key, value in (("tier", "smoke"), ("source_sha", "e" * 40),
                           ("source_tree", "e" * 40), ("run_id", 124), ("run_attempt", 1),
                           ("build_config", "e" * 64),
                           ("recorded_at", (self.now - timedelta(days=8)).isoformat())):
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.validate({**self.proof, key: value})

    def test_reject_missing_wrong_or_mutable_image(self):
        for ref in ("ghcr.io/owner/cafe-api:latest",
                    "ghcr.io/other/cafe-api@sha256:" + "d" * 64,
                    "ghcr.io/owner/cafe-agent@sha256:" + "d" * 64):
            proof = deepcopy(self.proof)
            proof["images"]["api"] = ref
            with self.assertRaises(ValueError):
                self.validate(proof)
        proof = deepcopy(self.proof)
        del proof["images"]["web"]
        with self.assertRaises(ValueError):
            self.validate(proof)


if __name__ == "__main__":
    unittest.main()
