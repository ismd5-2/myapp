"use strict";
// Declarative SDK. Addons select a core-owned projection and never supply
// code, endpoints, arguments, permissions, display HTML or output schemas.
const { z } = require("zod");
const AppError = require("../appError");
const tool = z.strictObject({
  name: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,31}$/)
    .refine(name => !["constructor", "prototype"].includes(name)),
  projection: z.enum(["health", "release", "capabilities"])
});
const declaration = z.strictObject({
  version: z.literal(1),
  tools: z
    .array(tool)
    .min(1)
    .max(3)
    .refine(rows => new Set(rows.map(row => row.name)).size === rows.length)
});
function parse(value) {
  const data = declaration.safeParse(value);
  if (!data.success) throw new AppError(400, "addons.invalid_package");
  return data.data;
}
function defineTools(tools) {
  return parse({ version: 1, tools });
}
module.exports = { parse, defineTools };
