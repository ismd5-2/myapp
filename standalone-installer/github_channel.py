"""Publish verified Standalone bytes to GitHub without a distribution server."""

import json
from pathlib import Path
import subprocess
import tempfile
import zipfile

import oci_mirror
import online_install
from package import github_client

REPO = online_install.REPOSITORY
REPOSITORY_ID = online_install.REPOSITORY_ID
BRANCH = "gh-pages"
MARKER = ".ismd5-standalone"


class RolloutError(ValueError):
    pass


def gh(*args, data=None):
    try:
        return subprocess.run(["gh", *args], input=data, capture_output=True, check=True, timeout=180).stdout
    except (OSError, subprocess.SubprocessError) as error:
        raise RolloutError("GitHub operation failed: " + " ".join(args[:2])) from error


def api(path, *, method="GET", body=None):
    route = f"repos/{REPO}" + ("/" + path if path else "")
    if body is None:
        return json.loads(gh("api", route))
    return json.loads(gh("api", route, "--method", method, "--input", "-", data=json.dumps(body).encode()))


def require_public():
    repository = api("")
    if (repository.get("full_name") != REPO or str(repository.get("id")) != REPOSITORY_ID
            or repository.get("visibility") != "public" or repository.get("fork") is not False
            or repository.get("archived") is not False or repository.get("disabled") is not False):
        raise RolloutError("Public channel requires the verified, active public source repository")


def client_files(archive: Path, source: Path):
    folder = source / "standalone-installer"
    names = ("bootstrap.sh", "online_install.py")
    expected = github_client(*[(folder / name).read_bytes() for name in names], REPO, REPOSITORY_ID)
    with zipfile.ZipFile(archive) as bundle:
        if json.loads(bundle.read("manifest.json")).get("registryMirrors"):
            raise RolloutError("The GitHub release must not depend on a registry mirror")
        files = {name: bundle.read("payload/standalone-installer/" + name) for name in names}
    if tuple(files.values()) != expected:
        raise RolloutError("Signed client pair differs from the verified GitHub source")
    return files


def check_tag(tag, sha):
    if api(f"git/ref/tags/{tag}")["object"].get("sha") != sha:
        raise RolloutError("Standalone release tag does not point to the approved source")
    release = api("releases/tags/" + tag)
    names = [asset["name"] for asset in release["assets"]]
    if (release["draft"] or release["tag_name"] != tag or sorted(names) != sorted(online_install.RELEASE_FILES)):
        raise RolloutError("Unexpected GitHub release inventory")
    return release


def verify_public(sha, directory):
    """Read as an anonymous user. No private GHCR token or publisher cache."""
    with tempfile.TemporaryDirectory(prefix="standalone-public-") as temp:
        work = Path(temp)
        statement, _ = online_install.verified_release(work, sha)
        if (statement.get("repository") != REPO or statement.get("repositoryId") != REPOSITORY_ID
                or statement.get("provenanceProfile") != online_install.SIGSTORE_PROFILE):
            raise RolloutError("Unexpected signed GitHub release identity")
        for name in online_install.RELEASE_FILES:
            if online_install.sha(directory / name) != online_install.sha(work / name):
                raise RolloutError("Public GitHub assets differ from the sealed candidate")
        digest = statement["registryImages"]["app"].rsplit("@", 1)[1]
        oci_mirror.Registry().download("manifests", digest, work / "ghcr-manifest")
        return statement


def publish_assets(sha, directory):
    require_public()
    tag = "standalone-" + sha
    refs = api("git/matching-refs/tags/" + tag)
    if not any(item["ref"] == "refs/tags/" + tag for item in refs):
        gh("release", "create", tag, "--repo", REPO, "--target", sha, "--prerelease", "--latest=false",
           "--title", "Standalone " + sha, "--notes", "Signed installer candidate. Use the approved channel for installation.",
           *(str(directory / name) for name in online_install.RELEASE_FILES))
    # A retry can reuse exactly the same release, never overwrite assets or move a tag.
    check_tag(tag, sha)
    verify_public(sha, directory)


def channel_tree(sha, files):
    pointer = {"schemaVersion": 1, "status": "ready", "commit": sha,
               "repository": REPO, "repositoryId": REPOSITORY_ID}
    return {
        MARKER: REPOSITORY_ID + "\n",
        ".nojekyll": "",
        "install.sh": files["bootstrap.sh"].decode(),
        "ismd5-installer/client.py": files["online_install.py"].decode(),
        "ismd5-installer/latest.json": json.dumps(pointer, sort_keys=True) + "\n",
    }


def publish_channel(sha, files):
    """One fast-forward updates the bootstrap, pinned client and pointer together."""
    require_public()
    tag = "standalone-" + sha
    release = check_tag(tag, sha)
    entries = channel_tree(sha, files)
    ref = "refs/heads/" + BRANCH
    previous = next((r["object"]["sha"] for r in api("git/matching-refs/heads/" + BRANCH)
                     if r["ref"] == ref), None)
    if previous:
        tree = api(f"git/trees/{previous}?recursive=1")
        paths = {obj["path"] for obj in tree["tree"] if obj["type"] != "tree"}
        if tree.get("truncated") or paths != set(entries):
            raise RolloutError("Refusing to replace an unrelated Pages site")
        marker = gh("api", f"repos/{REPO}/contents/{MARKER}?ref={previous}", "-H", "Accept: application/vnd.github.raw+json")
        if marker != entries[MARKER].encode():
            raise RolloutError("Unexpected Pages channel owner")
    tree = api("git/trees", method="POST", body={"tree": [
        {"path": path, "mode": "100644", "type": "blob", "content": data} for path, data in entries.items()
    ]})
    if previous and api("git/commits/" + previous)["tree"]["sha"] == tree["sha"]:
        return previous
    commit = api("git/commits", method="POST", body={
        "message": "Activate signed Standalone " + sha, "tree": tree["sha"], "parents": [previous] if previous else []
    })["sha"]
    if api("branches/main")["commit"]["sha"] != sha:
        raise RolloutError("Main changed before channel publication")
    if release["prerelease"]:
        gh("release", "edit", tag, "--repo", REPO, "--prerelease=false", "--latest=false",
           "--notes", "Signed Standalone release for " + sha)
    if previous:
        result = api("git/refs/heads/" + BRANCH, method="PATCH", body={"sha": commit, "force": False})
    else:
        result = api("git/refs", method="POST", body={"ref": ref, "sha": commit})
    if result["object"]["sha"] != commit:
        raise RolloutError("Unexpected published channel commit")
    return commit
