(function (global) {
  "use strict";
  function tokenize(source) {
    if (typeof source !== "string" || source.length > 100000) throw new Error("Command is too long.");
    const words = [];
    let quote = "",
      escaped = false,
      word = "",
      active = false;
    const end = () => {
      if (active) {
        words.push(word);
        word = "";
        active = false;
      }
    };
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (escaped) {
        if (c !== "\n") word += c;
        escaped = false;
        active = true;
        continue;
      }
      if (c === "\\" && quote !== "'") {
        escaped = true;
        active = true;
        continue;
      }
      if (quote) {
        if (c === quote) quote = "";
        else word += c;
        active = true;
        continue;
      }
      if (c === "'" || c === '"') {
        quote = c;
        active = true;
        continue;
      }
      if (/\s/.test(c)) {
        end();
        continue;
      }
      if (/[;&|<>]/.test(c) || c.charCodeAt(0) === 96)
        throw new Error("Shell operators are unsupported; paste one docker run command.");
      active = true;
      word += c;
    }
    if (escaped || quote) throw new Error("Unterminated quote/escape.");
    end();
    if (words.length > 3000) throw new Error("Too many arguments.");
    return words;
  }
  const values = new Map([
    ["--name", "container_name"],
    ["-p", "ports"],
    ["--publish", "ports"],
    ["-v", "volumes"],
    ["--volume", "volumes"],
    ["-e", "environment"],
    ["--env", "environment"],
    ["--env-file", "env_file"],
    ["--network", "network_mode"],
    ["--restart", "restart"],
    ["-w", "working_dir"],
    ["--workdir", "working_dir"],
    ["-u", "user"],
    ["--user", "user"],
    ["--hostname", "hostname"],
    ["-h", "hostname"],
    ["--entrypoint", "entrypoint"],
    ["--cpus", "cpus"],
    ["-m", "mem_limit"],
    ["--memory", "mem_limit"],
    ["--add-host", "extra_hosts"],
    ["--dns", "dns"],
    ["-l", "labels"],
    ["--label", "labels"],
    ["--mount", "mounts"],
    ["--health-cmd", "health_cmd"],
    ["--health-interval", "health_interval"],
    ["--health-timeout", "health_timeout"],
    ["--health-retries", "health_retries"],
    ["--health-start-period", "health_start_period"]
  ]);
  const booleans = new Map([
    ["-d", null],
    ["--detach", null],
    ["-i", "stdin_open"],
    ["--interactive", "stdin_open"],
    ["-t", "tty"],
    ["--tty", "tty"],
    ["--rm", "remove"],
    ["--privileged", "privileged"],
    ["--read-only", "read_only"],
    ["--init", "init"]
  ]);
  const arrayKeys = new Set(["ports", "volumes", "environment", "env_file", "extra_hosts", "dns", "labels", "mounts"]);
  function convert(command) {
    const words = tokenize(command);
    if (words[0] === "sudo") words.shift();
    if (words.shift() !== "docker") throw new Error("Expected a docker run command.");
    if (words[0] === "container") words.shift();
    if (words.shift() !== "run") throw new Error("Only docker run is supported.");
    let image = null,
      runCommand = [];
    const cfg = {};
    const warnings = [];
    for (let i = 0; i < words.length;) {
      const item = words[i++];
      if (image !== null) {
        runCommand.push(item);
        continue;
      }
      if (item === "--") {
        if (i >= words.length) throw new Error("Missing image");
        image = words[i++];
        continue;
      }
      if (!item.startsWith("-") || item === "-") {
        image = item;
        continue;
      }
      if (/^-[dit]+$/.test(item)) {
        for (const ch of item.slice(1)) {
          const key = booleans.get("-" + ch);
          if (key) cfg[key] = true;
        }
        continue;
      }
      let flag = item,
        inline = null;
      if (item.startsWith("--") && item.includes("=")) {
        const n = item.indexOf("=");
        flag = item.slice(0, n);
        inline = item.slice(n + 1);
      } else if (/^-[pveuwlhm].+/.test(item) && !values.has(item)) {
        flag = item.slice(0, 2);
        inline = item.slice(2);
      }
      if (booleans.has(flag)) {
        if (inline !== null) throw new Error("Unexpected value for " + flag);
        const key = booleans.get(flag);
        if (key) cfg[key] = true;
        continue;
      }
      const key = values.get(flag);
      if (!key) throw new Error("Unsupported Docker option " + flag + "; no partial YAML produced.");
      const val = inline === null ? words[i++] : inline;
      if (val === undefined || val === "") throw new Error("Missing value for " + flag);
      if (arrayKeys.has(key)) (cfg[key] || (cfg[key] = [])).push(val);
      else cfg[key] = val;
    }
    if (!image || image.startsWith("-")) throw new Error("Docker image is missing.");
    for (const item of cfg.mounts || []) {
      const attrs = {},
        switches = new Set();
      for (const part of item.split(",")) {
        const n = part.indexOf("=");
        if (n < 0) switches.add(part.trim().toLowerCase());
        else attrs[part.slice(0, n).trim().toLowerCase()] = part.slice(n + 1);
      }
      const kind = attrs.type || "volume";
      const dest = attrs.target || attrs.dst || attrs.destination;
      const source = attrs.source || attrs.src;
      if (!dest) throw new Error("--mount missing target.");
      for (const k of Object.keys(attrs))
        if (!["type", "target", "dst", "destination", "source", "src"].includes(k))
          throw new Error("Unsupported mount property " + k);
      for (const k of switches) if (!["readonly", "ro"].includes(k)) throw new Error("Unsupported mount switch " + k);
      if (kind === "tmpfs") {
        if (source) throw new Error("tmpfs mount must not specify source.");
        (cfg.tmpfs || (cfg.tmpfs = [])).push(dest);
      } else if (["bind", "volume"].includes(kind)) {
        if (!source) throw new Error("--mount missing source.");
        (cfg.volumes || (cfg.volumes = [])).push(
          source + ":" + dest + (switches.has("ro") || switches.has("readonly") ? ":ro" : "")
        );
      } else throw new Error("Unsupported mount type " + kind);
    }
    if (cfg.remove) warnings.push("--rm has no Compose equivalent and was omitted.");
    if (cfg.privileged) warnings.push("Privileged mode grants host-level access; review before running.");
    if (command.includes("$"))
      warnings.push("Shell variable/command substitutions were NOT evaluated. Review values containing $.");
    const service =
      (cfg.container_name || image.split("/").pop().split(":")[0] || "app")
        .replace(/[^a-zA-Z0-9_-]/g, "-")
        .slice(0, 60) || "app";
    const quoted = v => JSON.stringify(String(v));
    const lines = ["services:", "  " + quoted(service) + ":", "    image: " + quoted(image)];
    for (const key of [
      "container_name",
      "restart",
      "network_mode",
      "working_dir",
      "user",
      "hostname",
      "entrypoint",
      "mem_limit",
      "cpus",
      "stdin_open",
      "tty",
      "privileged",
      "read_only",
      "init"
    ]) {
      if (cfg[key] === undefined) continue;
      if (key === "cpus") {
        const n = Number(cfg[key]);
        if (!Number.isFinite(n) || n <= 0) throw new Error("Invalid CPU quota.");
        lines.push("    cpus: " + n);
      } else lines.push("    " + key + ": " + (typeof cfg[key] === "boolean" ? String(cfg[key]) : quoted(cfg[key])));
    }
    for (const key of ["ports", "volumes", "environment", "env_file", "extra_hosts", "dns", "labels"]) {
      if (!cfg[key] || !cfg[key].length) continue;
      lines.push("    " + key + ":");
      for (const entry of cfg[key]) lines.push("      - " + quoted(entry));
    }
    if (cfg.tmpfs && cfg.tmpfs.length) {
      lines.push("    tmpfs:");
      for (const x of cfg.tmpfs) lines.push("      - " + quoted(x));
    }
    if (
      cfg.health_cmd !== undefined ||
      cfg.health_interval ||
      cfg.health_timeout ||
      cfg.health_retries ||
      cfg.health_start_period
    ) {
      if (cfg.health_cmd === undefined) throw new Error("Healthcheck options require --health-cmd.");
      lines.push("    healthcheck:");
      if (cfg.health_cmd === "none") lines.push("      disable: true");
      else {
        lines.push("      test:");
        lines.push('        - "CMD-SHELL"');
        lines.push("        - " + quoted(cfg.health_cmd));
      }
      for (const [from, to] of [
        ["health_interval", "interval"],
        ["health_timeout", "timeout"],
        ["health_start_period", "start_period"]
      ]) {
        if (cfg[from] !== undefined) lines.push("      " + to + ": " + quoted(cfg[from]));
      }
      if (cfg.health_retries !== undefined) {
        const retries = Number(cfg.health_retries);
        if (!Number.isInteger(retries) || retries <= 0) throw new Error("Invalid health retries.");
        lines.push("      retries: " + retries);
      }
    }
    if (runCommand.length) {
      lines.push("    command:");
      for (const item of runCommand) lines.push("      - " + quoted(item));
    }
    return { yaml: lines.join("\n") + "\n", warnings, service, image, options: cfg };
  }
  const api = { tokenize, convert };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.DeveloperToolboxDocker = api;
})(typeof globalThis === "object" ? globalThis : self);
