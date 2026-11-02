"use strict";
// Build self-hosted xterm assets. No third-party CDN or runtime require in browser.
const path = require("node:path");
const fs = require("node:fs");
const esbuild = require("esbuild");
const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "public", "js", "vendor");
fs.mkdirSync(outDir, { recursive: true });
esbuild.buildSync({
  entryPoints: [path.join(__dirname, "ssh-terminal-vendor-entry.js")],
  outfile: path.join(outDir, "ssh-terminal.min.js"),
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "QuangitTerminalVendor",
  minify: true,
  target: ["es2020"],
  legalComments: "none"
});
const css = require.resolve("@xterm/xterm/css/xterm.css");
fs.copyFileSync(css, path.join(root, "public", "css", "ssh-terminal-vendor.css"));
console.log("Built self-hosted SSH terminal vendor assets.");
