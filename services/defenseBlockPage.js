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

function render(page, language, requestId, retryAfter, nonce, customDocument = "") {
  const { escapeHtml } = require("./errorPages");
  const vi = language !== "en";
  const lang = vi ? "vi" : "en";
  const title = escapeHtml(page.title[lang]);
  const selectedAccent = page.accentByLanguage?.[lang] || page.accent;
  const accent = /^#[0-9a-f]{6}$/i.test(selectedAccent) ? selectedAccent : defaults.accent;
  const retry = Number(retryAfter);
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>:root{color-scheme:light dark}body{margin:0;font:1rem/1.55 system-ui}
main{max-width:38rem;margin:12vh auto;padding:1.5rem;border-top:.4rem solid ${accent}}
h1{line-height:1.18}code{overflow-wrap:anywhere}button{font:inherit;padding:.5rem 1rem}iframe{width:100%;min-height:50vh;border:0}</style></head>
<body><main><strong>403</strong>
${customDocument ? `<iframe title="${title}" sandbox="" srcdoc="${escapeHtml(customDocument)}"></iframe>` : `<h1>${title}</h1><p>${escapeHtml(page.description[lang])}</p>`}
${Number.isSafeInteger(retry) && retry > 0 ? `<p>${vi ? "Thử lại sau" : "Retry in"} ${retry} ${vi ? "giây" : "seconds"}.</p>` : ""}
<p>${escapeHtml((page.support || defaults.support)[lang])}</p>
<p>${vi ? "Mã yêu cầu" : "Request ID"} <code id="request-id">${escapeHtml(requestId)}</code></p>
<button id="copy" type="button">${vi ? "Sao chép mã yêu cầu" : "Copy request ID"}</button>
<span role="status" id="status"></span></main>
<script nonce="${escapeHtml(nonce || "")}">document.getElementById("copy").onclick=async()=>{
const id=document.getElementById("request-id");try{await navigator.clipboard.writeText(id.textContent);
document.getElementById("status").textContent="${vi ? "Đã sao chép" : "Copied"}"}catch{
const range=document.createRange();range.selectNodeContents(id);const s=getSelection();s.removeAllRanges();s.addRange(range);
document.getElementById("status").textContent="${vi ? "Hãy sao chép đoạn đã chọn" : "Copy the selected text"}"}}</script></body></html>`;
}
module.exports = { defaults, render };
