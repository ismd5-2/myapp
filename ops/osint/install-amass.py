import json, urllib.request, tempfile, pathlib, zipfile, tarfile, shutil, platform
version = "v4.2.0"
arch = {"x86_64": "amd64", "aarch64": "arm64"}.get(platform.machine())
if not arch: raise SystemExit("Unsupported architecture")
with urllib.request.urlopen("https://api.github.com/repos/owasp-amass/amass/releases/tags/" + version) as response:
    release = json.load(response)
asset = next(x for x in release["assets"] if "linux_" + arch in x["name"].lower() and x["name"].endswith((".zip", ".tar.gz")))
with tempfile.TemporaryDirectory() as directory:
    archive = pathlib.Path(directory) / asset["name"]
    urllib.request.urlretrieve(asset["browser_download_url"], archive)
    if archive.name.endswith(".zip"):
        with zipfile.ZipFile(archive) as package:
            name = next(n for n in package.namelist() if n.endswith("/amass") or n == "amass")
            pathlib.Path("/usr/local/bin/amass").write_bytes(package.read(name))
    else:
        with tarfile.open(archive) as package:
            member = next(n for n in package.getmembers() if n.name.endswith("/amass") or n.name == "amass")
            pathlib.Path("/usr/local/bin/amass").write_bytes(package.extractfile(member).read())
pathlib.Path("/usr/local/bin/amass").chmod(0o755)
