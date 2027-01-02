"""One-time host provisioning for the automatic maintenance selector, never a request handler."""
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

SYSTEM = Path("/usr/sbin/nginx")
PANEL = Path("/www/server/nginx/sbin/nginx")
SELECTOR = Path(__file__).with_name("production-update.mjs")
TARGET = Path("/etc/nginx/ismd5-production-update.mjs")
APT = "/usr/bin/apt-get"
PACKAGE = "libnginx-mod-http-js"
MODULE = "ngx_http_js_module.so"


class SetupError(RuntimeError):
    pass


def run(args, cwd=None):
    try:
        return subprocess.run([str(item) for item in args], cwd=cwd, check=True, timeout=120,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                              env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL": "C",
                                   "DEBIAN_FRONTEND": "noninteractive", "NEEDRESTART_MODE": "l"}).stdout
    except (OSError, subprocess.SubprocessError) as exc:
        raise SetupError(f"njs: {Path(args[0]).name} {args[1]} failed") from exc


def trusted(path):
    if path.resolve(strict=True) != path or not path.is_file():
        raise SetupError("njs: expected regular host file")
    for part in (path, *path.parents):
        info = part.stat()
        if info.st_uid != 0 or info.st_mode & 0o022:
            raise SetupError("njs: unsafe host file or directory")
    return path


def probe(binary, module, script):
    # Check the ABI and the actual server-context directives used by Fleet.
    with tempfile.TemporaryDirectory(prefix="ismd5-njs-") as tmp:
        conf = Path(tmp) / "nginx.conf"
        conf.write_text(f"load_module {module};\npid {tmp}/pid; error_log stderr; events {{}}\n"
                        "http { access_log off; server { listen 127.0.0.1:18081;\n"
                        f"js_import ismd5_update from {script};\n"
                        "js_set $ismd5_update_active ismd5_update.active;\n"
                        "set $ismd5_update_root /; location / { return 200 $ismd5_update_active; } } }\n")
        run([binary, "-t", "-q", "-p", tmp + "/", "-c", conf])


def install_deb(binary, script, publish=None):
    # Do not replace the host's nginx or upgrade unrelated packages. Test the
    # exact candidate before dpkg's nginx-reload trigger can run.
    options = ["--no-remove", "--no-install-recommends", "--no-upgrade",
               "-o", "APT::Get::AllowUnauthenticated=false"]
    for attempt in range(2):
        try:
            plan = run([APT, "-s", *options, "install", PACKAGE])
            break
        except SetupError:
            if attempt:
                policy = run(["/usr/bin/apt-cache", "policy", PACKAGE])
                if not policy.strip() or "Candidate: (none)" in policy:
                    return False
                raise
            run([APT, "update"])
    changes = re.findall(r"^Inst (\S+) (.*)$", plan, re.M)
    libraries = []
    for name, action in changes:
        version = re.match(r"^\(([^ )]+)", action)
        if not version or not re.fullmatch(r"lib[a-z0-9.+-]+", name):
            raise SetupError("njs: package transaction would change other host software")
        if name not in (PACKAGE, "libnginx-mod-stream"):
            libraries.append(name + "=" + version[1])
    match = re.search(r"^Inst libnginx-mod-http-js \(([^ )]+)", plan, re.M)
    if not match:
        raise SetupError("njs: no compatible module candidate")
    spec = PACKAGE + "=" + match[1]
    with tempfile.TemporaryDirectory(prefix="ismd5-apt-") as tmp:
        run([APT, "-o", "APT::Get::AllowUnauthenticated=false", "download", spec], cwd=tmp)
        archives = list(Path(tmp).glob("*.deb"))
        if len(archives) != 1:
            raise SetupError("njs: missing module archive")
        run(["/usr/bin/dpkg-deb", "-x", archives[0], tmp])
        # Minimal images can lack libxml2/ICU. Make only the new shared
        # libraries available before asking nginx to dlopen the candidate.
        if libraries:
            run([APT, "-y", *options, "install", *libraries])
        probe(binary, Path(tmp) / "usr/lib/nginx/modules" / MODULE, script)
    if publish:
        publish()  # A restored vhost may import this script during the package reload.
    run([APT, "-y", *options, "install", spec])
    return True


def module_for(binary):
    roots = (Path("/usr/lib/nginx/modules"), Path("/usr/lib64/nginx/modules"))
    if binary != SYSTEM:
        roots = (binary.parent.parent / "modules",)
    for root in roots:
        path = root / MODULE
        if path.is_file():
            return trusted(path)
    return None


def provision(binary, *, online=True):
    binary = trusted(Path(binary))
    # Only publish our own checked-in script. An existing operator file belongs
    # to its owner and must not be silently replaced.
    data = SELECTOR.read_bytes()
    if os.path.lexists(TARGET):
        trusted(TARGET)
        if TARGET.read_bytes() != data:
            raise SetupError("njs: existing selector differs from the approved file")
    module = module_for(binary)
    # A copied vhost can already reference a missing module or selector.
    # Do not proceed through unrelated nginx configuration errors.
    repairing = False
    try:
        run([binary, "-t", "-q"])
    except SetupError as error:
        detail = getattr(error.__cause__, "stderr", "") or ""
        missing_script = not TARGET.exists() and str(TARGET) in detail and "Cannot find module" in detail
        missing_module = module is None and (
            ('unknown directive "js_import"' in detail or 'unknown directive "js_set"' in detail)
            or (MODULE in detail and "No such file" in detail))
        if not (missing_script or missing_module) or (module is None and (not online or binary != SYSTEM)):
            raise
        repairing = True
    if module is None and (not online or binary != SYSTEM):
        return "custom-or-offline"
    TARGET.parent.mkdir(mode=0o755, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=TARGET.parent, prefix=".ismd5-update-", suffix=".mjs",
                                     delete=False) as output:
        candidate = Path(output.name)
        output.write(data)
        os.fchmod(output.fileno(), 0o644)
    def publish():
        if not os.path.lexists(TARGET):
            os.link(candidate, TARGET)
        elif trusted(TARGET).read_bytes() != data:
            raise SetupError("njs: selector changed during installation")

    ready = False
    try:
        trusted(candidate)
        if module is None:
            if Path(APT).is_file():
                if not install_deb(binary, candidate, publish):
                    if repairing:
                        raise SetupError("njs: restored vhost requires an unavailable module")
                    return "no-package"
            elif Path("/usr/bin/dnf").is_file():
                # Use the configured signed repositories, never switch nginx streams.
                run(["/usr/bin/dnf", "install", "-y", "--setopt=gpgcheck=1",
                     "--setopt=install_weak_deps=False", "--exclude=nginx,nginx-core", "*/" + MODULE])
            else:
                if repairing:
                    raise SetupError("njs: restored vhost requires a supported package manager")
                return "unsupported"
            module = module_for(binary)
        if not module:
            raise SetupError("njs: package did not provide the HTTP module")
        probe(binary, module, candidate)
        publish()
        run([binary, "-t", "-q"])
        ready = True
        return "ready"
    finally:
        try:
            if not ready and os.path.lexists(TARGET) and os.path.samestat(candidate.lstat(), TARGET.lstat()):
                TARGET.unlink()
        finally:
            candidate.unlink(missing_ok=True)


def ensure(binary=None, *, online=True):
    if os.geteuid() != 0:
        return "requires-root"
    if binary is None:
        binary = SYSTEM if SYSTEM.is_file() else PANEL
        if not binary.is_file():
            return "no-nginx"
    try:
        result = provision(binary, online=online)
    except (SetupError, OSError) as exc:
        raise SetupError(f"Không thể chuẩn bị njs cho Nginx ({exc}). Kiểm tra gói và nginx -t.") from exc
    if result != "ready":
        print("Cảnh báo: Chưa có njs tương thích, dùng trang lỗi thông thường.", file=sys.stderr)
    return result


if __name__ == "__main__":
    try:
        print("Nginx njs:", ensure())
    except SetupError as error:
        sys.exit(str(error))
