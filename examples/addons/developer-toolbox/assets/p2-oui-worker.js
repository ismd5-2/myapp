/* OUI lookup in a dedicated same-origin worker; complete offline prefix index. */
"use strict";
importScripts("/api/addons/developer-toolbox/assets/assets/p2-oui-data.js");
let dataset;
async function load() {
  if (dataset) return dataset;
  if (typeof DecompressionStream !== "function") throw Error("Browser DecompressionStream(gzip) not supported.");
  const encoded = self.DeveloperToolboxP2OUIBase64;
  if (typeof encoded !== "string" || encoded.length > 2000000) throw Error("Offline OUI dataset missing or too large.");
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const text = await new Response(stream).text();
  dataset = JSON.parse(text);
  return dataset;
}
self.onmessage = async event => {
  try {
    const text = String(event.data?.mac || "")
      .toUpperCase()
      .replace(/[^A-F0-9]/g, "");
    if (!/^[A-F0-9]{12}$/.test(text)) throw Error("Enter 48-bit MAC (12 hex digits).");
    const prefixes = await load();
    const localAdmin = (parseInt(text.slice(0, 2), 16) & 2) !== 0;
    let match = null;
    if (!localAdmin)
      for (const n of [9, 7, 6]) {
        if (Object.hasOwn(prefixes, text.slice(0, n))) {
          match = { prefix: text.slice(0, n), vendor: prefixes[text.slice(0, n)] };
          break;
        }
      }
    self.postMessage({
      ok: true,
      result: {
        mac: text.match(/../g).join(":"),
        locallyAdministered: localAdmin,
        lookup: match,
        registryEntries: Object.keys(prefixes).length,
        warning: localAdmin
          ? "Locally administered MAC; no IEEE OUI vendor identification."
          : match
            ? "OUI registration, not proof of device manufacturer or ownership."
            : "No matching prefix in this offline snapshot."
      }
    });
  } catch (err) {
    self.postMessage({ ok: false, error: String(err?.message || err) });
  }
};
