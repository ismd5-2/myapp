"use strict";
// Node.js 22+. Use a trusted server origin and the token manager for the selected channel.
// Stream bytes from the same descriptor used to check Content-Length. Do not follow redirects.
const { open } = require("node:fs/promises");
const publicCodes = new Set([
  "scanner_not_configured",
  "scanner_unavailable",
  "asset_rejected",
  "invalid_asset_format",
  "asset_not_allowed",
  "asset_unavailable",
  "invalid_metadata",
  "invalid_body",
  "file_too_large",
  "asset_quota",
  "upload_busy",
  "rate_limited"
]);
const maxBytes = 10 * 1024 * 1024;

async function uploadAsset({ channel, path, meta, getAccessToken, signal }) {
  if (!["zalo", "telegram", "facebook"].includes(channel)) throw Error("Invalid channel");
  const allowed =
    channel === "facebook"
      ? ["replyToMessageRef", "format", "fileName"]
      : ["groupRef", "replyToMessageRef", "alias", "format", "fileName"];
  if (
    !meta ||
    !meta.format ||
    !(meta.groupRef || meta.replyToMessageRef) ||
    Object.keys(meta).some(k => !allowed.includes(k))
  )
    throw Error("Invalid upload metadata");
  const header = Buffer.from(JSON.stringify(meta)).toString("base64url");
  if (header.length > 1800) throw Error("Metadata too long");
  const file = await open(path, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || !info.size || info.size > maxBytes) throw RangeError("Choose a file of 1 to 10485760 bytes");
    const token = await getAccessToken();
    if (!token) throw Error("OAuth access token required");
    const response = await fetch("https://quangit.pro/mcp/" + channel + "/assets", {
      method: "POST",
      redirect: "error",
      duplex: "half",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(300000)]) : AbortSignal.timeout(300000),
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/octet-stream",
        "Content-Length": String(info.size),
        "X-MCP-Meta": header
      },
      body: file.createReadStream({ autoClose: false, end: info.size - 1 })
    });
    if (response.status !== 201) {
      const error = Error("Upload failed (HTTP " + response.status + ")");
      if (response.headers.get("content-type")?.startsWith("application/json")) {
        const body = await response.json().catch(() => null);
        if (publicCodes.has(body?.error)) error.code = body.error;
      } else await response.body?.cancel();
      throw error;
    }
    const result = await response.json();
    if (!/^[\w-]{24}$/.test(result.assetRef) || !(Date.parse(result.expiresAt) > Date.now()))
      throw Error("Invalid or expired asset");
    return result;
  } finally {
    await file.close();
  }
}
module.exports = { uploadAsset };

if (require.main === module) {
  const [channel, path, metadata] = process.argv.slice(2);
  Promise.resolve()
    .then(() =>
      uploadAsset({ channel, path, meta: JSON.parse(metadata), getAccessToken: () => process.env.MCP_ACCESS_TOKEN })
    )
    .then(({ assetRef, format, expiresAt }) =>
      process.stdout.write(JSON.stringify({ assetRef, format, expiresAt }) + "\n")
    )
    .catch(err => {
      // Do not print file names, response bodies, headers or credentials.
      console.error(
        publicCodes.has(err.code)
          ? err.code
          : /^Upload failed \(HTTP \d{3}\)$/.test(err.message)
            ? err.message
            : "Check the file, metadata and OAuth access"
      );
      process.exitCode = 1;
    });
}
