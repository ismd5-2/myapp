#!/usr/bin/env python3
"""Re-fetch exact pinned public toolchain archives. No install or execution.
The reviewed SHA-256 is the trust anchor; TLS and allowed redirects supplement it.
This is byte verification, not vendor-signature or runtime certification.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import ssl
import tempfile
import time
import urllib.request
from urllib.parse import urlsplit

spec=importlib.util.spec_from_file_location("toolchain",Path(__file__).with_name("ci-lab-toolchain.py"))
tool=importlib.util.module_from_spec(spec);spec.loader.exec_module(tool)
# Also used as a standalone tool in an offline guest.
_repository_id = os.environ.get("GITHUB_REPOSITORY_ID") or os.environ.get("UPDATE_GITHUB_REPOSITORY_ID", "")
if not (_repository_id.isascii() and _repository_id.isdecimal() and 0 < len(_repository_id) <= 16 and not _repository_id.startswith("0")):
    raise ValueError("ldr_repository_context_required")
REPO = int(_repository_id)
MAX=512*1024**2
HOSTS={"github.com","release-assets.githubusercontent.com","objects.githubusercontent.com","nodejs.org","storage.googleapis.com"}
def check(ok,code):
    if not ok:raise ValueError(code)
def safe_url(url):
    p=urlsplit(url)
    check(p.scheme=="https" and p.hostname in HOSTS and p.port in (None,443) and not p.username and not p.password and not p.fragment,"ldr_archive_origin")
    return url
class Redirect(urllib.request.HTTPRedirectHandler):
    max_redirections=4
    max_repeats=2
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        return super().redirect_request(req,fp,code,msg,headers,safe_url(newurl))
def download(url,target,expected,limit=MAX):
    safe_url(url)
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),Redirect(),urllib.request.HTTPSHandler(context=ssl.create_default_context()))
    request=urllib.request.Request(url,headers={"User-Agent":"ISMD5-LDR/1","Accept-Encoding":"identity"})
    started=time.monotonic();n=0;h=hashlib.sha256()
    with opener.open(request,timeout=30) as response,target.open("xb") as out:
        safe_url(response.geturl())
        check(response.status==200 and response.headers.get("Content-Encoding","identity")=="identity","ldr_archive_response")
        declared=response.headers.get("Content-Length")
        check(declared is None or (declared.isdigit() and 0<int(declared)<=limit),"ldr_archive_size")
        while True:
            check(time.monotonic()-started<=180,"ldr_archive_timeout")
            block=response.read(1024*1024)
            if not block:break
            n+=len(block);check(n<=limit,"ldr_archive_size")
            h.update(block);out.write(block)
        check(n>0 and (declared is None or n==int(declared)) and h.hexdigest()==expected,"ldr_archive_digest")
        out.flush();os.fsync(out.fileno())
    return n
def rows(lock,expected):
    pins=tool.lock_rows(lock,expected)
    check(set(lock)=={"schema","repositoryId","sourceSha","inputs"},"ldr_archive_lock")
    check(len(lock["inputs"]) in (3,4),"ldr_archive_lock")
    for r in lock["inputs"]:
        check(set(r)=={"id","version","sha256","source"} and r["id"] in ("runner","node","gh","browser"),"ldr_archive_lock")
    result=[{**r,"file":tool.FILES[r["id"]]} for r in pins]
    browser=[r for r in lock["inputs"] if r["id"]=="browser"]
    if browser:
        r=browser[0];v=r["version"]
        check(re.fullmatch(r"\d+\.\d+\.\d+\.\d+",v) and re.fullmatch(r"[a-f0-9]{64}",r["sha256"]) and r["source"]==f"https://storage.googleapis.com/chrome-for-testing-public/{v}/linux64/chrome-headless-shell-linux64.zip","ldr_archive_browser_pin")
        result.append({**r,"file":"chrome.zip"})
    return result
def run(lock,expected,out,apply=False):
    root=tool.private_dir(out);pins=rows(lock,expected)
    check(not any(root.iterdir()),"ldr_archive_workspace")
    if not apply:return {"status":"archive-fetch-plan-only","files":len(pins),"readinessAuthorized":False}
    check(shutil.disk_usage(root).free>=3*1024**3,"ldr_archive_capacity")
    with tempfile.TemporaryDirectory(prefix=".fetch-",dir=root) as tmp:
        stage=Path(tmp);artifacts=[]
        for r in pins:
            n=download(r["source"],stage/r["file"],r["sha256"])
            artifacts.append({**r,"bytes":n})
        receipt={"schema":1,"repositoryId":REPO,"sourceSha":expected,"status":"archive-pins-verified-not-approved-lock","artifacts":artifacts,"readinessAuthorized":False}
        (stage/"receipt.json").write_text(json.dumps(receipt,indent=2)+"\n")
        os.rename(stage,root/"verified")
    return {"status":"archive-pins-verified","files":len(artifacts),"bytes":sum(r["bytes"] for r in artifacts),"readinessAuthorized":False}
def main():
    os.umask(0o077);p=argparse.ArgumentParser(description=__doc__)
    for k in ("lock","source-sha","out"):p.add_argument("--"+k,required=True)
    p.add_argument("--apply",action="store_true");a=p.parse_args()
    try:
        f=Path(a.lock);check(f.is_file() and not f.is_symlink() and f.stat().st_size<=1024**2,"ldr_archive_lock")
        print(json.dumps(run(json.loads(f.read_text()),a.source_sha,a.out,a.apply)));return 0
    except (OSError,ValueError,KeyError,TypeError) as e:
        print(json.dumps({"status":"blocked","code":str(e) if re.fullmatch(r"ldr_[a-z_]+",str(e)) else "ldr_archive_fetch_failed","readinessAuthorized":False}));return 2
if __name__=="__main__":raise SystemExit(main())
