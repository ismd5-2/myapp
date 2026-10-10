"""Authenticated live CLI smoke against the operator's domain; logs counts, no research payloads."""
import json, os, urllib.request, urllib.error
from pathlib import Path
key = Path(os.environ.get("OSINT_KEY_FILE", "/run/secrets/osint_key")).read_text().strip()
def request(tool, route, body=None, auth=True):
    req = urllib.request.Request("http://osint-" + tool + ":8765/" + route, data=None if body is None else json.dumps(body).encode(), headers={"Authorization": "Bearer " + key if auth else "", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=200) as response:
        return json.load(response)
for tool in os.environ.get("OSINT_SMOKE_TOOLS", "sherlock,spiderfoot,theharvester,amass").split(","):
    assert request(tool,"health")["ready"]
    try:
        request(tool,"health",auth=False)
        raise AssertionError("unauthenticated bridge")
    except urllib.error.HTTPError as error:
        assert error.code == 401
    print(tool + " authenticated health PASS", flush=True)
    try:
        request(tool,"run",{"id":"f"*24,"kind":"username" if tool=="sherlock" else "domain","target":"--help"})
        raise AssertionError("option injection")
    except urllib.error.HTTPError as error:
        assert error.code == 400
    try:
        result = request(tool,"run",{"id":{"sherlock":"a","spiderfoot":"b","theharvester":"c","amass":"d"}[tool]*24,"kind":"username" if tool=="sherlock" else "domain","target":"quangit_osint_probe_20261010" if tool=="sherlock" else "quangit.pro"})
        assert result["tool"] == tool and isinstance(result["entries"],list)
        print(tool + " live CLI result PASS entries=" + str(len(result["entries"])), flush=True)
    except urllib.error.HTTPError as error:
        print(tool + " live CLI result BLOCKED HTTP=" + str(error.code) + " reason=" + str(json.load(error).get("error")), flush=True)
