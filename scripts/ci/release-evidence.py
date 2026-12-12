"""Build once: record and promote only a successful, identical Main release."""
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

APPS = ("api", "agent", "web")
MAX_AGE = timedelta(days=7)
WORKFLOW = ".github/workflows/ci.yml"
EVENTS = {"push", "workflow_dispatch"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def command(*args):
    return subprocess.check_output(args, text=True).strip()


def git(*args):
    return command("git", *args)


def gh_json(*args):
    return json.loads(command("gh", "api", *args))


def sha(value):
    require(isinstance(value, str) and re.fullmatch(r"[a-f0-9]{40}", value), "Invalid Git SHA")
    return value


def tree(commit):
    return sha(git("rev-parse", sha(commit) + "^{tree}"))


def build_config():
    return hashlib.sha256(os.environ.get("PUBLIC_API_URL", "").encode()).hexdigest()


def validate_images(images, owner):
    require(isinstance(images, dict) and set(images) == set(APPS), "Incomplete image set")
    for app in APPS:
        prefix = f"ghcr.io/{owner.lower()}/cafe-{app}@sha256:"
        ref = images[app]
        require(isinstance(ref, str) and ref.startswith(prefix)
                and re.fullmatch(r"[a-f0-9]{64}", ref[len(prefix):]), f"Invalid {app} digest")


def recent(timestamp, now):
    date = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    require(timezone.utc.utcoffset(date) == date.utcoffset(), "Timestamp must be UTC")
    require(timedelta(0) <= now - date <= MAX_AGE, "CI evidence expired or invalid date")


def select_run(runs, repo, main_sha, now):
    candidates = [run for run in runs if run.get("event") in EVENTS]
    require(candidates, "No eligible Main workflow run; run CI on Main first")
    latest = max(candidates, key=lambda run: (run["created_at"], run["id"]))
    require(latest.get("head_branch") == "main" and latest.get("head_sha") == main_sha
            and latest.get("path") == WORKFLOW
            and (latest.get("head_repository") or {}).get("full_name", "").lower() == repo.lower(),
            "CI run source is not the expected Main workflow")
    require(latest.get("status") == "completed" and latest.get("conclusion") == "success",
            "Latest eligible Main CI is not successful")
    require(type(latest.get("id")) is int and latest["id"] > 0
            and type(latest.get("run_attempt")) is int and latest["run_attempt"] > 0,
            "Invalid CI run identity")
    recent(latest["updated_at"], now)
    return latest


def validate_proof(proof, run, main_sha, source_tree, config, owner, now):
    require(proof.get("schema") == 1 and proof.get("tier") == "full", "Full CI evidence missing")
    require(proof.get("source_sha") == main_sha and proof.get("source_tree") == source_tree,
            "Release source does not match Production tree")
    require(proof.get("run_id") == run["id"] and proof.get("run_attempt") == run["run_attempt"],
            "Evidence belongs to a different run or attempt")
    require(proof.get("build_config") == config, "Build configuration changed; rebuild on Main")
    recent(proof["recorded_at"], now)
    validate_images(proof["images"], owner)


def record(images_dir, output):
    require(os.environ["GITHUB_REF"] == "refs/heads/main"
            and os.environ["GITHUB_EVENT_NAME"] in EVENTS, "Only Main CI may record a release")
    require(os.environ["TIER"] == "full", "Full regression required")
    source = sha(os.environ["GITHUB_SHA"])
    require(git("rev-parse", "HEAD") == source, "Checkout source mismatch")
    images = {app: (images_dir / f"image-{app}.txt").read_text().strip() for app in APPS}
    validate_images(images, os.environ["GITHUB_REPOSITORY_OWNER"])
    config = build_config()
    for app in APPS:
        require((images_dir / f"config-{app}.txt").read_text().strip() == config,
                "Build configuration changed during Main CI")
    proof = {
        "schema": 1, "tier": "full", "source_sha": source, "source_tree": tree(source),
        "run_id": int(os.environ["GITHUB_RUN_ID"]),
        "run_attempt": int(os.environ["GITHUB_RUN_ATTEMPT"]),
        "build_config": config, "images": images,
        "recorded_at": datetime.now(timezone.utc).isoformat(),
    }
    output.mkdir(parents=True, exist_ok=False)
    (output / "release-evidence.json").write_text(json.dumps(proof, indent=2) + "\n")
    print("MAIN_RELEASE_EVIDENCE_PASS", source)


def promote(output):
    require(os.environ["GITHUB_REF"] == "refs/heads/production"
            and os.environ["GITHUB_EVENT_NAME"] == "push", "Only Production pushes may promote")
    repo = os.environ["GITHUB_REPOSITORY"]
    owner = os.environ["GITHUB_REPOSITORY_OWNER"]
    production = sha(os.environ["GITHUB_SHA"])
    require(git("rev-parse", "HEAD") == production, "Checkout source mismatch")
    main = sha(gh_json(f"repos/{repo}/branches/main")["commit"]["sha"])
    source_tree = tree(production)
    require(tree(main) == source_tree, "Production tree differs from current Main; merge and verify Main first")
    now = datetime.now(timezone.utc)
    runs = gh_json(f"repos/{repo}/actions/workflows/ci.yml/runs", "--method", "GET",
                   "-f", "branch=main", "-f", f"head_sha={main}", "-f", "per_page=100")["workflow_runs"]
    run = select_run(runs, repo, main, now)
    with tempfile.TemporaryDirectory() as temp:
        command("gh", "run", "download", str(run["id"]), "--repo", repo,
                "--name", f"release-evidence-{run['run_attempt']}", "--dir", temp)
        proof = json.loads((Path(temp) / "release-evidence.json").read_text())
    validate_proof(proof, run, main, source_tree, build_config(), owner, now)
    # Check Main did not move while we retrieved its evidence.
    require(gh_json(f"repos/{repo}/branches/main")["commit"]["sha"] == main, "Main changed during promotion")
    refreshed = gh_json(f"repos/{repo}/actions/workflows/ci.yml/runs", "--method", "GET",
                        "-f", "branch=main", "-f", f"head_sha={main}", "-f", "per_page=100")["workflow_runs"]
    current = select_run(refreshed, repo, main, datetime.now(timezone.utc))
    require((current["id"], current["run_attempt"]) == (run["id"], run["run_attempt"]),
            "Main CI changed during promotion")
    output.mkdir(parents=True, exist_ok=False)
    for app, ref in proof["images"].items():
        (output / f"image-{app}.txt").write_text(ref + "\n")
    (output / "image-source-sha.txt").write_text(main + "\n")
    (output / "release-evidence.json").write_text(json.dumps(proof, indent=2) + "\n")
    print(f"PRODUCTION_PROMOTION_PASS: main={main} production={production} run={run['id']} attempt={run['run_attempt']}")


if __name__ == "__main__":
    try:
        if len(sys.argv) == 4 and sys.argv[1] == "record":
            record(Path(sys.argv[2]), Path(sys.argv[3]))
        elif len(sys.argv) == 3 and sys.argv[1] == "promote":
            promote(Path(sys.argv[2]))
        else:
            raise ValueError("Expected record IMAGES OUTPUT or promote OUTPUT")
    except (ValueError, OSError, KeyError, TypeError, subprocess.CalledProcessError) as error:
        print(f"RELEASE_BLOCKED: {error}", file=sys.stderr)
        sys.exit(1)
