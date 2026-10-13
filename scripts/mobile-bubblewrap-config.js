"use strict";

/**
 * Bubblewrap's first-run updateConfig prompts for a JDK, even when paths are
 * supplied. The Android GitHub runner is non-interactive, so seed its standard
 * config file before running "bubblewrap update".
 */
const fs = require("node:fs");
const path = require("node:path");

function configure(env = process.env) {
  const jdkPath = env.JAVA_HOME;
  const androidSdkPath = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
  const home = env.HOME;
  if (!home || !jdkPath || !androidSdkPath) throw new Error("HOME, JAVA_HOME and ANDROID_HOME are required");
  if (!fs.existsSync(path.join(jdkPath, "bin/java"))) throw new Error("JDK executable not found");
  if (!fs.existsSync(path.join(androidSdkPath, "platform-tools"))) throw new Error("Android platform-tools not found");

  const dir = path.join(home, ".bubblewrap");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, "config.json");
  fs.writeFileSync(file, JSON.stringify({ jdkPath, androidSdkPath }) + "\n", { mode: 0o600 });
  return file;
}

if (require.main === module) {
  try {
    configure();
    console.log("Bubblewrap paths configured for non-interactive Android build");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { configure };
