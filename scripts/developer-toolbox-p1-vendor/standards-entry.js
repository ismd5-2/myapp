/* Build-only entry: compiled by esbuild into assets/p1-standards.js. */
import * as YAML from "yaml";
import { parse as tomlParse, stringify as tomlStringify } from "smol-toml";
import { format as formatSql } from "sql-formatter";

function ensure(text, max = 2097152) {
  if (typeof text !== "string" || new TextEncoder().encode(text).length > max)
    throw new Error("Input exceeds the 2 MiB limit.");
  return text;
}
function yamlValue(text) {
  ensure(text);
  const doc = YAML.parseDocument(text, {
    version: "1.2",
    strict: true,
    uniqueKeys: true,
    maxAliasCount: 50,
    schema: "core"
  });
  if (doc.errors.length) throw new Error(doc.errors[0].message);
  if (doc.warnings.length) throw new Error("Unsupported YAML feature: " + doc.warnings[0].message);
  return doc.toJS({ maxAliasCount: 50 });
}
function yamlOutput(value) {
  return YAML.stringify(value, { indent: 2, lineWidth: 0, aliasDuplicateObjects: false });
}
function tomlValue(text) {
  return tomlParse(ensure(text));
}
function tomlOutput(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("TOML root must be a table/object.");
  const seen = new WeakSet();
  function preflight(v, path = "$", depth = 0) {
    if (depth > 80) throw new Error("TOML depth limit exceeded at " + path);
    if (v === null || v === undefined) throw new Error("TOML has no null type (at " + path + "); refusing data loss.");
    if (typeof v === "number" && !Number.isFinite(v))
      throw new Error("TOML input contains an invalid non-finite number at " + path);
    if (typeof v === "object") {
      if (seen.has(v)) throw new Error("Circular or reused object at " + path);
      seen.add(v);
      for (const [key, entry] of Object.entries(v)) preflight(entry, path + "." + key, depth + 1);
    }
  }
  preflight(value);
  const output = tomlStringify(value);
  const roundtrip = tomlParse(output);
  function normalize(v) {
    return JSON.stringify(v, Object.keys(v && typeof v === "object" && !Array.isArray(v) ? v : {}).sort());
  }
  function canon(v) {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === "object") {
      const obj = Object.create(null);
      for (const key of Object.keys(v).sort()) obj[key] = canon(v[key]);
      return obj;
    }
    return v;
  }
  if (JSON.stringify(canon(roundtrip)) !== JSON.stringify(canon(value)))
    throw new Error("TOML serialization would change data; refusing lossy conversion.");
  return output;
}
const dialects = [
  "sql",
  "postgresql",
  "mysql",
  "mariadb",
  "sqlite",
  "tsql",
  "plsql",
  "bigquery",
  "db2",
  "snowflake",
  "spark",
  "redshift",
  "trino"
];
function sqlOutput(text, dialect = "sql") {
  ensure(text, 200000);
  if (!dialects.includes(dialect)) throw new Error("Unsupported SQL dialect.");
  return formatSql(text, { language: dialect, tabWidth: 2, keywordCase: "upper", linesBetweenQueries: 2 });
}
function typedToml(value, depth = 0) {
  if (depth > 80) throw new Error("TOML nesting exceeds 80 levels.");
  if (value && typeof value === "object") {
    if (value instanceof Date || Object.prototype.toString.call(value).includes("TomlDate")) return true;
    if (Array.isArray(value)) return value.some(x => typedToml(x, depth + 1));
    return Object.values(value).some(x => typedToml(x, depth + 1));
  }
  return false;
}
const api = {
  yamlValue,
  yamlOutput,
  tomlValue,
  tomlOutput,
  sqlOutput,
  typedToml,
  dialects,
  versions: { yaml: "2.9.1", toml: "1.9.1", sqlFormatter: "15.9.0" }
};
globalThis.DeveloperToolboxP1Standards = api;
