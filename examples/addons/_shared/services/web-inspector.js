/** Safe web inspection primitives for metadata, robots/sitemap and technology addons. */
module.exports = host => {
  const dns = require("node:dns/promises");
  const http = require("node:http");
  const https = require("node:https");
  const net = require("node:net");
  const { AppError } = host.services;

  const TIMEOUT_MS = 10000;
  const limitMaxHtmlBytes = () => host.limits?.upper("htmlBytes", 1048576) ?? 1048576;
  const limitMaxTextBytes = () => host.limits?.upper("remoteTextBytes", 1048576) ?? 1048576;

  function fail(key = "errors.validation", status = 400) {
    throw new AppError(status, key);
  }

  function publicIpv4(ip) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return false;
    const [a, b, c] = parts;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    )
      return false;
    return true;
  }

  function publicIpv6(ip) {
    const value = ip.toLowerCase();
    if (
      value === "::" ||
      value === "::1" ||
      value.startsWith("fc") ||
      value.startsWith("fd") ||
      /^fe[89ab]/.test(value) ||
      value.startsWith("ff") ||
      value.startsWith("2001:db8:")
    )
      return false;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
    return mapped ? publicIpv4(mapped[1]) : true;
  }

  function publicIp(ip) {
    const version = net.isIP(ip);
    return version === 4 ? publicIpv4(ip) : version === 6 ? publicIpv6(ip) : false;
  }

  function safeUrl(value) {
    let parsed;
    try {
      parsed = new URL(String(value || "").trim());
    } catch {
      fail("internet_tools.invalid_url");
    }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password)
      fail("internet_tools.invalid_url");
    parsed.hash = "";
    return parsed;
  }

  async function resolvePublicHost(hostname) {
    if (net.isIP(hostname)) {
      if (!publicIp(hostname)) fail("internet_tools.private_target", 403);
      return [{ address: hostname, family: net.isIP(hostname) }];
    }
    const lower = hostname.toLowerCase();
    if (lower === "localhost" || lower.endsWith(".localhost") || lower.endsWith(".local"))
      fail("internet_tools.private_target", 403);
    let addresses;
    try {
      addresses = await dns.lookup(lower, { all: true, verbatim: true });
    } catch {
      throw new AppError(502, "internet_tools.resolve_failed");
    }
    if (!addresses.length) throw new AppError(502, "internet_tools.resolve_failed");
    if (addresses.some(item => !publicIp(item.address))) fail("internet_tools.private_target", 403);
    return addresses;
  }

  function responseHeaders(headers) {
    return Object.fromEntries(
      Object.entries(headers)
        .filter(([, value]) => typeof value === "string" || Array.isArray(value))
        .slice(0, 100)
        .map(([key, value]) => [key.toLowerCase(), Array.isArray(value) ? value.join(", ") : value])
    );
  }

  async function requestOnce(parsed, maxBytes, signal) {
    let aborted;
    let addresses;
    try {
      addresses = await new Promise((resolve, reject) => {
        aborted = () => reject(signal.reason);
        signal.addEventListener("abort", aborted, { once: true });
        if (signal.aborted) aborted();
        else resolvePublicHost(parsed.hostname).then(resolve, reject);
      });
    } finally {
      signal.removeEventListener("abort", aborted);
    }
    const target = addresses[0];
    const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail("internet_tools.invalid_port");
    const transport = parsed.protocol === "https:" ? https : http;

    return new Promise((resolve, reject) => {
      const request = transport.request(
        {
          signal,
          protocol: parsed.protocol,
          hostname: target.address,
          family: target.family,
          port,
          servername: parsed.protocol === "https:" ? parsed.hostname : undefined,
          rejectUnauthorized: true,
          method: "GET",
          path: parsed.pathname + parsed.search,
          headers: {
            host: parsed.host,
            accept: "text/html,application/xhtml+xml,text/plain,application/xml,text/xml;q=0.9,*/*;q=0.5",
            "user-agent": "WebInspector/1.0"
          }
        },
        response => {
          const chunks = [];
          let bytes = 0;
          let truncated = false;
          const result = () => ({
            statusCode: response.statusCode || 0,
            statusMessage: response.statusMessage || "",
            headers: responseHeaders(response.headers),
            body: Buffer.concat(chunks).toString("utf8"),
            truncated,
            resolvedAddress: target.address
          });
          response.on("error", reject);
          response.on("aborted", () => reject(new AppError(502, "internet_tools.resolve_failed")));
          response.on("data", chunk => {
            const piece = chunk.subarray(0, Math.max(0, maxBytes - bytes));
            bytes += piece.length;
            chunks.push(piece);
            if (bytes >= maxBytes) {
              truncated = true;
              resolve(result());
              response.destroy();
            }
          });
          response.on("end", () => resolve(result()));
        }
      );
      request.setTimeout(TIMEOUT_MS, () => request.destroy(new AppError(504, "internet_tools.timeout")));
      request.once("error", reject);
      request.end();
    });
  }

  async function fetchText(value, { maxBytes = limitMaxHtmlBytes(), redirects = 5, signal: parentSignal } = {}) {
    const requested = safeUrl(value);
    let current = requested;
    const chain = [];
    const started = process.hrtime.bigint();
    const controller = new AbortController();
    const signal = parentSignal ? AbortSignal.any([parentSignal, controller.signal]) : controller.signal;
    const deadline = setTimeout(() => controller.abort(new AppError(504, "internet_tools.timeout")), TIMEOUT_MS);
    try {
      for (let index = 0; index <= redirects; index++) {
        signal.throwIfAborted();
        const response = await requestOnce(current, maxBytes, signal);
        const location = response.headers.location;
        if (response.statusCode >= 300 && response.statusCode < 400 && location) {
          if (index >= redirects) throw new AppError(508, "internet_tools.too_many_redirects");
          const next = safeUrl(new URL(location, current).toString());
          chain.push({ from: current.toString(), statusCode: response.statusCode, to: next.toString() });
          current = next;
          continue;
        }
        return {
          requestedUrl: requested.toString(),
          finalUrl: current.toString(),
          redirects: chain,
          ...response,
          durationMs: Math.round((Number(process.hrtime.bigint() - started) / 1e6) * 10) / 10
        };
      }
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw error;
    } finally {
      clearTimeout(deadline);
    }
  }

  function decodeEntities(value) {
    return String(value || "")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
      .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)));
  }

  function stripTags(value) {
    return decodeEntities(
      String(value || "")
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    );
  }

  function attributes(tag) {
    const output = {};
    const source = String(tag || "").replace(/^<\/?[a-z0-9:-]+/i, "");
    const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/g;
    let match;
    while ((match = pattern.exec(source))) {
      const key = String(match[1] || "").toLowerCase();
      if (!key || key === "/") continue;
      output[key] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
      if (Object.keys(output).length >= 30) break;
    }
    return output;
  }

  function resolveReference(base, value) {
    if (!value) return "";
    try {
      return new URL(value, base).toString();
    } catch {
      return String(value).slice(0, 3000);
    }
  }

  function htmlMetadata(html, baseUrl) {
    const source = String(html || "");
    const titleMatch = source.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const htmlMatch = source.match(/<html\b[^>]*>/i);
    const meta = {};
    const links = [];

    for (const match of source.matchAll(/<meta\b[^>]*>/gi)) {
      const attr = attributes(match[0]);
      const key = String(attr.property || attr.name || attr["http-equiv"] || "").toLowerCase();
      if (!key || !attr.content) continue;
      if (!(key in meta)) meta[key] = attr.content.slice(0, 5000);
      if (Object.keys(meta).length >= 150) break;
    }
    for (const match of source.matchAll(/<link\b[^>]*>/gi)) {
      const attr = attributes(match[0]);
      if (!attr.rel || !attr.href) continue;
      links.push({
        rel: attr.rel.toLowerCase(),
        href: resolveReference(baseUrl, attr.href),
        type: attr.type || "",
        sizes: attr.sizes || ""
      });
      if (links.length >= 100) break;
    }

    const canonical = links.find(item => item.rel.split(/\s+/).includes("canonical"))?.href || "";
    const icon =
      links.find(item => item.rel.split(/\s+/).some(rel => ["icon", "shortcut", "apple-touch-icon"].includes(rel)))
        ?.href || "";
    const image = resolveReference(baseUrl, meta["og:image"] || meta["twitter:image"] || "");
    return {
      title: stripTags(titleMatch?.[1] || ""),
      description: meta.description || "",
      canonical,
      favicon: icon,
      language: attributes(htmlMatch?.[0] || "").lang || "",
      charset:
        attributes(source.match(/<meta\b[^>]*charset[^>]*>/i)?.[0] || "").charset ||
        (meta["content-type"] || "").match(/charset=([^;\s]+)/i)?.[1] ||
        "",
      robots: meta.robots || "",
      viewport: meta.viewport || "",
      generator: meta.generator || "",
      openGraph: {
        title: meta["og:title"] || "",
        description: meta["og:description"] || "",
        image,
        url: resolveReference(baseUrl, meta["og:url"] || ""),
        type: meta["og:type"] || "",
        siteName: meta["og:site_name"] || ""
      },
      twitter: {
        card: meta["twitter:card"] || "",
        title: meta["twitter:title"] || "",
        description: meta["twitter:description"] || "",
        image: resolveReference(baseUrl, meta["twitter:image"] || "")
      },
      metaCount: Object.keys(meta).length,
      linkCount: links.length
    };
  }

  async function metaCheck(value) {
    const response = await fetchText(value, { maxBytes: limitMaxHtmlBytes() });
    return {
      url: response.finalUrl,
      requestedUrl: response.requestedUrl,
      statusCode: response.statusCode,
      durationMs: response.durationMs,
      resolvedAddress: response.resolvedAddress,
      contentType: response.headers["content-type"] || "",
      truncated: response.truncated,
      headers: {
        server: response.headers.server || "",
        contentSecurityPolicy: response.headers["content-security-policy"] || "",
        strictTransportSecurity: response.headers["strict-transport-security"] || "",
        xRobotsTag: response.headers["x-robots-tag"] || ""
      },
      ...htmlMetadata(response.body, response.finalUrl)
    };
  }

  function parseRobots(text) {
    const groups = [];
    const sitemaps = [];
    let current = null;
    for (const raw of String(text || "").split(/\r?\n/)) {
      const line = raw.replace(/\s+#.*$/, "").trim();
      if (!line || line.startsWith("#")) continue;
      const separator = line.indexOf(":");
      if (separator < 0) continue;
      const key = line.slice(0, separator).trim().toLowerCase();
      const value = line.slice(separator + 1).trim();
      if (key === "sitemap") {
        if (value) sitemaps.push(value.slice(0, 3000));
        continue;
      }
      if (key === "user-agent") {
        if (!current || current.rules.length) {
          current = { agents: [], rules: [] };
          groups.push(current);
        }
        current.agents.push(value || "*");
        continue;
      }
      if (!current) continue;
      if (["allow", "disallow", "crawl-delay"].includes(key))
        current.rules.push({ directive: key, value: value.slice(0, 2000) });
    }
    return { groups: groups.slice(0, 100), sitemaps: [...new Set(sitemaps)].slice(0, 50) };
  }

  function parseSitemapXml(xml) {
    const source = String(xml || "");
    const urlCount = (source.match(/<url\b/gi) || []).length;
    const sitemapCount = (source.match(/<sitemap\b/gi) || []).length;
    const locations = [];
    for (const match of source.matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc>/gi)) {
      locations.push(stripTags(match[1]).slice(0, 3000));
      if (locations.length >= 50) break;
    }
    return {
      kind: sitemapCount > 0 ? "index" : urlCount > 0 ? "urlset" : "unknown",
      urlCount,
      sitemapCount,
      locations
    };
  }

  async function robotsSitemap(value) {
    const parsed = safeUrl(value);
    const origin = parsed.origin;
    const robotsUrl = new URL("/robots.txt", origin).toString();
    const robots = await fetchText(robotsUrl, { maxBytes: limitMaxTextBytes() });
    const parsedRobots = parseRobots(robots.body);
    const firstSitemap = parsedRobots.sitemaps[0] || new URL("/sitemap.xml", origin).toString();

    let sitemap = null;
    try {
      const response = await fetchText(firstSitemap, { maxBytes: limitMaxTextBytes() });
      sitemap = {
        url: response.finalUrl,
        statusCode: response.statusCode,
        contentType: response.headers["content-type"] || "",
        truncated: response.truncated,
        ...parseSitemapXml(response.body)
      };
    } catch (error) {
      sitemap = {
        url: firstSitemap,
        statusCode: null,
        error: error.i18nKey || String(error.message || "failed"),
        kind: "unknown",
        urlCount: 0,
        sitemapCount: 0,
        locations: []
      };
    }

    return {
      origin,
      robots: {
        url: robots.finalUrl,
        statusCode: robots.statusCode,
        contentType: robots.headers["content-type"] || "",
        truncated: robots.truncated,
        groups: parsedRobots.groups,
        sitemaps: parsedRobots.sitemaps,
        text: robots.body.slice(0, 100000)
      },
      sitemap
    };
  }

  function detectTechnologies(html, headers = {}) {
    const source = String(html || "");
    const lower = source.toLowerCase();
    const hits = [];
    const add = (name, category, evidence, confidence = "medium") => {
      if (hits.some(item => item.name === name)) return;
      hits.push({ name, category, evidence: String(evidence).slice(0, 500), confidence });
    };

    const server = headers.server || "";
    const powered = headers["x-powered-by"] || "";
    if (/cloudflare/i.test(server) || headers["cf-ray"])
      add("Cloudflare", "CDN / Proxy", headers["cf-ray"] ? "cf-ray header" : server, "high");
    if (/nginx/i.test(server)) add("nginx", "Web server", server, "high");
    if (/apache/i.test(server)) add("Apache", "Web server", server, "high");
    if (/litespeed/i.test(server)) add("LiteSpeed", "Web server", server, "high");
    if (/express/i.test(powered)) add("Express", "Backend", powered, "high");
    if (/php/i.test(powered)) add("PHP", "Backend", powered, "high");

    const generator = htmlMetadata(source, "https://example.invalid/").generator;
    if (/wordpress/i.test(generator) || /wp-content|wp-includes/i.test(source))
      add("WordPress", "CMS", generator || "wp-content/wp-includes asset", "high");
    if (/cdn\.shopify\.com|shopify\.theme/i.test(lower)) add("Shopify", "Commerce", "Shopify asset/global", "high");
    if (/__next_data__|\/_next\//i.test(lower)) add("Next.js", "Framework", "__NEXT_DATA__ or /_next/ asset", "high");
    if (/__nuxt__|\/_nuxt\//i.test(lower)) add("Nuxt", "Framework", "__NUXT__ or /_nuxt/ asset", "high");
    if (/ng-version\s*=|angular\.min\.js/i.test(lower))
      add("Angular", "Frontend", "ng-version or Angular asset", "high");
    if (/vue(?:\.runtime)?(?:\.global)?(?:\.prod)?\.js|__vue__/i.test(lower))
      add("Vue", "Frontend", "Vue asset/global", "medium");
    if (/react(?:\.production\.min)?\.js|react-dom/i.test(lower)) add("React", "Frontend", "React asset", "medium");
    if (/bootstrap(?:\.bundle)?(?:\.min)?\.js|bootstrap(?:\.min)?\.css/i.test(lower))
      add("Bootstrap", "UI", "Bootstrap asset", "high");
    if (/jquery(?:-\d+(?:\.\d+)*)?(?:\.min)?\.js/i.test(lower)) add("jQuery", "JavaScript", "jQuery asset", "high");
    if (/googletagmanager\.com\/gtag|google-analytics\.com/i.test(lower))
      add("Google Analytics", "Analytics", "Google Analytics script", "high");

    return hits.slice(0, 50);
  }

  async function technologyDetect(value) {
    const response = await fetchText(value, { maxBytes: limitMaxHtmlBytes() });
    return {
      url: response.finalUrl,
      statusCode: response.statusCode,
      durationMs: response.durationMs,
      resolvedAddress: response.resolvedAddress,
      truncated: response.truncated,
      headers: {
        server: response.headers.server || "",
        xPoweredBy: response.headers["x-powered-by"] || "",
        via: response.headers.via || "",
        cfRay: response.headers["cf-ray"] || ""
      },
      technologies: detectTechnologies(response.body, response.headers)
    };
  }

  return {
    get MAX_HTML_BYTES() {
      return limitMaxHtmlBytes();
    },
    safeUrl,
    fetchText,
    htmlMetadata,
    parseRobots,
    parseSitemapXml,
    detectTechnologies,
    metaCheck,
    robotsSitemap,
    technologyDetect
  };
};
