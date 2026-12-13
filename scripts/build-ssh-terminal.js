"use strict";
// Build self-hosted xterm assets. No third-party CDN or runtime require in browser.
const path = require("node:path");
const fs = require("node:fs");
const esbuild = require("esbuild");
const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "public", "plugins", "ssh-terminal");
fs.mkdirSync(outDir, { recursive: true });
esbuild.buildSync({
  entryPoints: [path.join(__dirname, "ssh-terminal-vendor-entry.js")],
  outfile: path.join(outDir, "ssh-terminal.min.js"),
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "ISMD5TerminalVendor",
  minify: true,
  target: ["es2020"],
  legalComments: "none"
});
const css = require.resolve("@xterm/xterm/css/xterm.css");
const stylesheet = path.join(outDir, "xterm.css");
fs.copyFileSync(css, stylesheet);
fs.chmodSync(stylesheet, 0o644);
console.log("Built self-hosted SSH terminal vendor assets.");
