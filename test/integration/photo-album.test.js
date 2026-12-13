const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const test = require("node:test");
const mongoose = require("mongoose");
const sharp = require("sharp");
const yauzl = require("yauzl");
const manager = require("../../services/addons/manager");
const example = require("../../services/addons/example");
const pkg = require("../../services/addons/package");
const governance = require("../../services/addons/governance");
const Config = require("../../models/Config");
const User = require("../../models/User");
const services = require("../../services");
const native = require("../../services/addons/native");

const uri = process.env.PHOTO_ALBUM_TEST_MONGO_URI;
const ownerPath = "/api/addons/photo-album/albums";
const sharePath = "/share/album/team-photos";
const photoId = randomBytes(12).toString("hex");
const photoPath = "/photos/" + photoId;
const password = "ảnh mùa đông";

function unzip(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      const files = new Map();
      zip.on("error", reject);
      zip.once("end", () => resolve(files));
      zip.on("entry", entry => {
        zip.openReadStream(entry, (error, stream) => {
          if (error) return reject(error);
          const chunks = [];
          stream.on("data", chunk => chunks.push(chunk));
          stream.on("error", reject);
          stream.once("end", () => {
            files.set(entry.fileName, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

test(
  "an installed Photo Album enforces ownership and password changes for every download route",
  {
    skip: !uri && "requires a disposable MongoDB replica set",
    timeout: 90000
  },
  async () => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:(?:27017|37186)\/app_ci_photo_album\?directConnection=true$/);
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "photo-album-test-"));
    const previous = process.env.ADDON_ROOT;
    process.env.ADDON_ROOT = directory;
    let server;
    try {
      await mongoose.connect(uri);
      await mongoose.connection.dropDatabase();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_language", value: "en", type: "string" }
      ]);
      await services.config.load();
      const actors = await Promise.all(
        ["admin", "owner", "guest"].map(role =>
          User.create({
            username: "album_" + role,
            name: "Album " + role,
            email: role + "@album.invalid",
            passwordHash: "unused",
            role: role === "admin" ? "admin" : "user"
          })
        )
      );
      const [, owner, other] = await Promise.all(
        actors.map(actor =>
          services.auth.createSession(actor, {
            get: () => "album integration",
            ip: "127.0.0.1"
          })
        )
      );
      const archive = await example("photo-album");
      const info = await pkg.inspect(archive);
      await manager.install(
        {
          archive: archive.toString("base64"),
          digest: info.digest,
          capabilityApproval: governance.capabilityDiff(null, info.manifest).fingerprint
        },
        actors[0]._id
      );
      await manager.enabled("photo-album", true);

      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      const call = (route, options = {}) =>
        fetch(base + route, {
          redirect: "manual",
          ...options,
          headers: { ...options.headers, ...(options.token && { Authorization: "Bearer " + options.token }) }
        });
      const json = (route, method, body, token = owner.token, headers = {}) =>
        call(route, {
          token,
          method,
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify(body)
        });
      const value = async (response, expected) => {
        const body = await response.json();
        assert.equal(response.status, expected, JSON.stringify(body));
        return body.data;
      };
      const album = await value(await json(ownerPath, "POST", { title: "Album mùa đông" }), 201);
      const own = ownerPath + "/" + album.id;
      const png = await sharp({ create: { width: 120, height: 80, channels: 3, background: "navy" } })
        .png()
        .toBuffer();
      const upload = bytes =>
        call(own + "/photos", {
          token: owner.token,
          method: "POST",
          body: bytes,
          headers: { "Content-Type": "application/octet-stream", "X-Photo-Name": "winter.png", "X-Photo-Id": photoId }
        });
      await value(await upload(Buffer.from("<svg/>")), 415);
      assert.equal((await value(await upload(png), 201)).count, 1);
      assert.equal((await value(await upload(png), 201)).count, 1);
      assert.equal((await call(own + photoPath + "/view", { token: other.token })).status, 404);
      assert.equal((await call(sharePath)).status, 404);
      await value(await json(own + "/share", "PUT", { slug: "team-photos", passwordMode: "set", password }), 200);

      const html = await call(sharePath);
      assert.equal(html.status, 200);
      assert.doesNotMatch(await html.text(), /Album mùa đông|winter\.png/);
      const csrf = html.headers
        .getSetCookie()
        .find(cookie => cookie.startsWith("csrf_token="))
        .split(";")[0];
      const unlock = password =>
        json(sharePath + "/unlock", "POST", { password }, "", {
          Cookie: csrf,
          "X-CSRF-Token": csrf.slice("csrf_token=".length)
        });
      const assets = ["/download", ...["thumbnail", "view", "download"].map(mode => photoPath + "/" + mode)];
      for (const asset of assets) assert.equal((await call(sharePath + asset)).status, 403);
      await value(await unlock("wrong"), 403);
      const permitted = await unlock(password);
      assert.equal((await value(permitted, 200)).photos[0].name, "winter.png");
      const cookie = permitted.headers.getSetCookie().find(cookie => cookie.startsWith("qit_album="));
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /Path=\/share\/album\/team-photos/);
      const grant = { headers: { Cookie: cookie.split(";")[0] } };
      const photo = await call(sharePath + photoPath + "/download", grant);
      assert.match(photo.headers.get("content-disposition"), /^attachment/);
      assert.match(photo.headers.get("cache-control"), /no-store/);
      assert.deepEqual(Buffer.from(await photo.arrayBuffer()), png);
      const zip = await call(sharePath + "/download", grant);
      assert.equal(zip.status, 200);
      assert.deepEqual((await unzip(Buffer.from(await zip.arrayBuffer()))).get("01-winter.png"), png);

      await value(
        await json(own + "/share", "PUT", { slug: "team-photos", passwordMode: "set", password: "changed" }),
        200
      );
      assert.equal((await call(sharePath + photoPath + "/view", grant)).status, 403);
      await value(await json(own + "/share", "PUT", { slug: "winter-trip", passwordMode: "remove" }), 200);
      assert.equal((await call(sharePath, grant)).status, 404);
      assert.equal((await call("/share/album/winter-trip" + photoPath + "/view")).status, 200);
      await value(await call(own + "/share", { token: owner.token, method: "DELETE" }), 200);
      assert.equal((await call("/share/album/winter-trip/download")).status, 404);
      await value(await call(own, { token: owner.token, method: "DELETE" }), 200);
      assert.equal(await mongoose.connection.collection("addon_photo-album_photo").countDocuments(), 0);
    } finally {
      if (server) await new Promise(resolve => server.close(resolve));
      await native.stop();
      if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(directory, { recursive: true, force: true });
      if (previous === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previous;
    }
  }
);
