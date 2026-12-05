"use strict";

const defaults = {
  enabled: true,
  accent: "#b54765",
  accentByLanguage: { vi: "#b54765", en: "#b54765" },
  title: {
    vi: "Trung tâm phòng thủ đã chặn yêu cầu này",
    en: "Request blocked by Security Defense Center"
  },
  description: { vi: "Yêu cầu đã bị chặn tạm thời.", en: "This request is temporarily blocked." },
  support: {
    vi: "Nếu cần hỗ trợ, hãy gửi mã yêu cầu bên dưới.",
    en: "Send the request ID below when contacting support."
  }
};

const styles = `
  :root{color-scheme:light dark;--ink:#192444;--muted:#626e8a;--bg:#f5f7fc;--card:#fff;--line:#e7eafb;--shadow:0 24px 80px #19235013}
  @media(prefers-color-scheme:dark){:root{--ink:#f1f3ff;--muted:#b8c1db;--bg:#0d1226;--card:#181e35;--line:#333b60;--shadow:0 24px 75px #0005}}
  *{box-sizing:border-box}
  body{margin:0;background:radial-gradient(ellipse at top left,color-mix(in srgb,var(--accent) 12%,transparent),transparent 48%),var(--bg);color:var(--ink);font:1rem/1.6 system-ui,sans-serif}
  .defense-shell{display:grid;min-height:100vh;place-items:center;padding:clamp(16px,4vw,50px)}
  .defense-card{width:100%;max-width:1010px;overflow:hidden;border:1px solid var(--line);border-top:5px solid var(--accent);border-radius:28px;background:var(--card);box-shadow:var(--shadow);padding:clamp(22px,5vw,64px)}
  .defense-layout{display:grid;grid-template-columns:minmax(0,1.18fr) minmax(0,1fr);gap:clamp(12px,4vw,40px);align-items:center}
  .defense-copy,.defense-visual{min-width:0}
  .defense-tag,#request-id{display:inline-block;padding:5px 12px;border-radius:12px;background:color-mix(in srgb,var(--accent) 10%,var(--card))}
  .defense-tag{font-size:.8rem;font-weight:750}
  .defense-code{margin-top:.6rem;color:var(--accent);font-weight:800;font-size:clamp(1.65rem,4vw,2.6rem);line-height:1.1}
  .defense-code small{color:var(--muted);font-size:.9rem;letter-spacing:.04em}
  h1{font-size:clamp(1.6rem,4vw,2.7rem);line-height:1.16;letter-spacing:-.03em;margin:.55em 0 .35em;overflow-wrap:anywhere}
  p{margin:.45em 0;color:var(--muted);overflow-wrap:anywhere}
  .defense-help{margin-top:1.2rem;font-size:.9rem}
  #request-id{max-width:100%;overflow-wrap:anywhere;color:var(--ink)}
  .defense-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;margin-top:12px}
  button{min-height:44px;padding:8px 16px;border:1px solid var(--accent);border-radius:12px;background:color-mix(in srgb,var(--accent) 12%,var(--card));color:var(--ink);font:inherit;font-weight:700;cursor:pointer}
  button:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
  .defense-visual{display:grid;place-items:center;border-radius:36% 36% 48% 48%;background:color-mix(in srgb,var(--accent) 8%,var(--card))}
  .defense-visual svg{display:block;width:100%;height:auto;max-height:300px}
  iframe{display:block;width:100%;min-height:50vh;border:0}
  @media(max-width:700px){.defense-card{border-radius:22px}.defense-layout{grid-template-columns:1fr}.defense-visual{grid-row:1;justify-self:center;width:min(190px,80%)}}
`.trim();

function layout(lang, title, description, help = "") {
  return `<div class="defense-layout">
    <div class="defense-copy">
      <span class="defense-tag">${lang === "en" ? "Security Defense Center" : "Trung tâm phòng thủ"}</span>
      <div class="defense-code">403 <small>HTTP</small></div>
      <h1 id="defense-heading">${title}</h1>
      <p>${description}</p>
      ${help}
    </div>
    <div class="defense-visual" aria-hidden="true">
      <svg viewBox="0 0 360 280" aria-hidden="true">
        <ellipse cx="180" cy="260" rx="115" ry="12" fill="var(--accent)" opacity=".13"/>
        <path d="M180 18C128 47 81 46 81 46v88c0 66 41 105 99 124 58-19 99-58 99-124V46s-47 1-99-28" fill="var(--accent)" fill-opacity=".2" stroke="var(--accent)" stroke-width="6"/>
        <path d="M180 54c-32 18-68 20-68 20v60c0 44 28 73 68 90 40-17 68-46 68-90V74s-36-2-68-20" fill="var(--accent)"/>
        <path d="m153 124 54 54m0-54-54 54" stroke="#fff" stroke-width="14" stroke-linecap="round"/>
      </svg>
    </div>
  </div>`;
}

function starterHtml(lang) {
  return `<style>:root{--accent:${defaults.accent}}
${styles}</style>
<main class="defense-shell"><section class="defense-card" aria-labelledby="defense-heading">
${layout(lang, "{{title}}", "{{description}}")}
</section></main>`;
}

function render(page, language, requestId, retryAfter, nonce, customDocument = "") {
  const { escapeHtml } = require("./errorPages");
  const vi = language !== "en";
  const lang = vi ? "vi" : "en";
  const title = escapeHtml(page.title[lang]);
  const selectedAccent = page.accentByLanguage?.[lang] || page.accent;
  const accent = /^#[0-9a-f]{6}$/i.test(selectedAccent) ? selectedAccent : defaults.accent;
  const retry = Number(retryAfter);
  const retryHint =
    Number.isSafeInteger(retry) && retry > 0
      ? `<p>${vi ? "Thử lại sau" : "Retry in"} ${retry} ${vi ? "giây" : "seconds"}.</p>`
      : "";
  const help = `<div class="defense-help">
    ${retryHint}
    <p>${escapeHtml((page.support || defaults.support)[lang])}</p>
    <p>${vi ? "Mã yêu cầu" : "Request ID"} <code id="request-id">${escapeHtml(requestId)}</code></p>
    <div class="defense-actions"><button id="copy" type="button">${vi ? "Sao chép mã yêu cầu" : "Copy request ID"}</button>
    <span role="status" id="status"></span></div>
  </div>`;
  const content = customDocument
    ? `<iframe title="${title}" sandbox="" srcdoc="${escapeHtml(customDocument)}"></iframe>${help}`
    : layout(lang, title, escapeHtml(page.description[lang]), help);
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>403 · ${title}</title>
<style>:root{--accent:${accent}}
${styles}</style></head>
<body><main class="defense-shell"><section class="defense-card" ${customDocument ? `aria-label="${title}"` : 'aria-labelledby="defense-heading"'}>${content}</section></main>
<script nonce="${escapeHtml(nonce || "")}">document.getElementById("copy").onclick=async()=>{
const id=document.getElementById("request-id");try{await navigator.clipboard.writeText(id.textContent);
document.getElementById("status").textContent="${vi ? "Đã sao chép" : "Copied"}"}catch{
const range=document.createRange();range.selectNodeContents(id);const s=getSelection();s.removeAllRanges();s.addRange(range);
document.getElementById("status").textContent="${vi ? "Hãy sao chép đoạn đã chọn" : "Copy the selected text"}"}}</script></body></html>`;
}
module.exports = { defaults, render, starterHtml };
