/** Bounded code formatting/minifying service owned by the Code Formatter addon. */
module.exports = host => {
  const prettier = host.libraries.prettier;
  const { AppError } = host.services;

  const limitMaxCodeBytes = () => host.limits?.upper("codeBytes", 524288) ?? 524288;
  const TYPES = new Set(["html", "css", "javascript"]);

  function input(value) {
    if (typeof value !== "string" || Buffer.byteLength(value) > limitMaxCodeBytes())
      throw new AppError(400, "errors.validation");
    return value;
  }

  function type(value) {
    if (!TYPES.has(value)) throw new AppError(400, "errors.validation");
    return value;
  }

  async function format(codeValue, typeValue) {
    const code = input(codeValue);
    const kind = type(typeValue);
    const parser = kind === "javascript" ? "babel" : kind;
    return prettier.format(code, {
      parser,
      printWidth: 100,
      tabWidth: 2,
      useTabs: false,
      semi: true,
      singleQuote: false
    });
  }

  function stripBlockComments(code) {
    let output = "";
    let quote = "";
    let escaped = false;
    let block = false;

    for (let i = 0; i < code.length; i++) {
      const char = code[i];
      const next = code[i + 1];

      if (block) {
        if (char === "*" && next === "/") {
          block = false;
          i++;
        }
        continue;
      }

      if (quote) {
        output += char;
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = "";
        continue;
      }

      if (char === '"' || char === "'" || char === "`") {
        quote = char;
        output += char;
        continue;
      }

      if (char === "/" && next === "*") {
        block = true;
        i++;
        continue;
      }

      output += char;
    }

    return output;
  }

  function minifyCss(code) {
    return stripBlockComments(code)
      .replace(/\s+/g, " ")
      .replace(/\s*([{}:;,>+~])\s*/g, "$1")
      .replace(/;}/g, "}")
      .trim();
  }

  function minifyHtml(code) {
    const protectedBlocks = [];
    const protectedCode = code.replace(
      /<(pre|textarea|script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,
      match => `___HTML_BLOCK_${protectedBlocks.push(match) - 1}___`
    );
    let compact = protectedCode
      .replace(/<!--(?!\[if)[\s\S]*?-->/gi, "")
      .replace(/>\s+</g, "><")
      .replace(/\s{2,}/g, " ")
      .trim();
    compact = compact.replace(/___HTML_BLOCK_(\d+)___/g, (_, index) => protectedBlocks[Number(index)] || "");
    return compact;
  }

  function minifyJavascript(code) {
    return code
      .split("\n")
      .map(line => line.trim())
      .filter(Boolean)
      .join("\n");
  }

  async function minify(codeValue, typeValue) {
    const code = input(codeValue);
    const kind = type(typeValue);
    if (kind === "css") return minifyCss(code);
    if (kind === "html") return minifyHtml(code);
    return minifyJavascript(await format(code, kind));
  }

  return {
    get MAX_CODE_BYTES() {
      return limitMaxCodeBytes();
    },
    TYPES,
    format,
    minify,
    minifyCss,
    minifyHtml,
    minifyJavascript
  };
};
