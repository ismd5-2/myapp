"use strict";
// Exercise the real signed child socket without a provider, network or installed SDK.
const cp = require("node:child_process");
const assert = require("node:assert/strict");
const script = String.raw`
import sys, types, os
from pathlib import Path
sys.path.insert(0,str(Path(sys.argv[1]).parent))
class FakeLogin:
    def __init__(self,username,password):
        self.username = username
        self.passwordFacebook = password
        assert password and all(password not in x for x in list(os.environ.values())+sys.argv)
    async def main(self, *, otp_prompt):
        if self.username == "reject":
            return {"error":{"description":self.passwordFacebook,"error_code":401}}
        if "@" in self.username and otp_prompt() not in ("012345", "A"*32):
            return {"error":{"error_code":401}}
        uid = self.username.split("@")[0].lstrip("+")
        return {"success":{"accessTokenFB":"discard", "cookiesKey-ValueList":[
           {"name":"xs","value":"synthetic-session-"+uid},{"name":"c_user","value":uid},
           {"name":"presence","value":"discard"}]}}
async def identify(account,cookie):
    if "rejected" in cookie: return None,"auth"
    assert cookie.startswith("c_user="+account+"; xs=")
    return {"FacebookID":account},None
sys.modules["fbchat_v2._core._facebookLogin"] = types.SimpleNamespace(loginFacebook=FakeLogin)
sys.modules["bridge"]=types.SimpleNamespace(identify=identify)
import signin
signin.main()
`;
module.exports = function stubSignIn(t) {
  const original = cp.spawn;
  t.mock.method(cp, "spawn", (binary, args, options) => {
    if (binary !== "python3" || !args.at(-1)?.endsWith("/signin.py")) return original(binary, args, options);
    assert.deepEqual(Object.keys(options.env).sort(), ["LANG", "PATH"]);
    assert.deepEqual(options.stdio, ["ignore", "ignore", "ignore", "pipe"]);
    assert.deepEqual(args.slice(0, -1), ["-I", "-B", "-u"]);
    return original(binary, [...args.slice(0, -1), "-c", script, args.at(-1)], options);
  });
};
