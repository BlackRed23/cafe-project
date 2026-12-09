"""Offline checks for required production-to-Azure CI gates."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")


def job(name, next_name=None):
    block = WORKFLOW.split(f"\n  {name}:\n", 1)[1]
    return block.split(f"\n  {next_name}:\n", 1)[0] if next_name else block


class CIPolicyTests(unittest.TestCase):
    def test_all_branch_ci_and_parallel_quality_gates(self):
        self.assertEqual(re.findall(r"branches: \[([^]]+)\]", WORKFLOW), ["'**'", "main, production"])
        for name, following in (("build", "lint"), ("lint", "test"),
                                ("test", "security"), ("security", "production-release-gate")):
            with self.subTest(job=name):
                self.assertNotIn("needs:", job(name, following))
        self.assertEqual(set(re.findall(r"refs/heads/[\w/-]+", WORKFLOW)), set())
        self.assertEqual(set(re.findall(r"ref_name == '([^']+)'", WORKFLOW)), {"production"})
        self.assertEqual(set(re.findall(r"vars\.([A-Z_]+)", WORKFLOW)),
                         {"CI_ENABLE_AZURE_DEPLOY", "CI_PUBLIC_API_URL"})
        self.assertNotIn("reuse-check", WORKFLOW)

    def test_full_regression_and_security_gate(self):
        regression = job("test", "security")
        security = job("security", "production-release-gate")
        gate = job("production-release-gate", "docker")
        docker = job("docker", "azure-deploy")
        self.assertIn('if [[ "$EVENT" == push && ( "$REF_NAME" == main || "$REF_NAME" == production ) ]]; then tier=full; fi', regression)
        self.assertIn('node scripts/ci/run-regression.cjs "$tier"', regression)
        self.assertIn("scanners: vuln,secret,misconfig", security)
        self.assertIn("exit-code: '1'", security)
        self.assertIn("needs: [build, lint, test, security]", gate)
        self.assertIn('run: test "$TIER" = full', gate)
        self.assertIn("needs: [build, lint, test, security]", docker)
        self.assertIn("push: ${{ github.event_name == 'push' && github.ref_name == 'production' }}", docker)
        self.assertIn("steps.image-build.outputs.digest", docker)

    def test_azure_deploy(self):
        deploy = job("azure-deploy")
        self.assertIn("needs: [docker, production-release-gate]", deploy)
        self.assertIn("github.event_name == 'push'", deploy)
        self.assertIn("github.ref_name == 'production'", deploy)
        self.assertIn("git fetch origin production", deploy)
        self.assertIn("git rev-parse origin/production", deploy)
        deploy_script = (ROOT / "deploy/deploy-azure.sh").read_text(encoding="utf-8")
        self.assertIn("git rev-parse origin/production", deploy_script)
        self.assertNotIn("origin/main", deploy_script)
        self.assertIn("vars.CI_ENABLE_AZURE_DEPLOY == 'true'", deploy)
        self.assertIn("environment: Production", deploy)
        self.assertIn("pattern: image-*", deploy)
        self.assertIn("bash deploy/deploy-azure.sh", deploy)
        for field, secret in (("host", "VPS_HOST"), ("username", "VPS_USERNAME"),
                              ("key", "VPS_SSH_KEY")):
            self.assertIn(f"{field}: ${{{{ secrets.{secret} }}}}", deploy)
        self.assertNotIn("fingerprint", deploy.lower())
        self.assertNotIn("docker compose up", deploy)


if __name__ == "__main__":
    unittest.main()
