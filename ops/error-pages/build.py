#!/usr/bin/env python3
"""Build standalone Nginx error pages. No Python dependencies or runtime templating."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "deploy" / "error-pages"

PAGES = {
    502: dict(accent="#6554f1", accent2="#3c96f4",
              vi="Mất kết nối máy chủ", en="Unable to reach the server",
              vi_desc="Máy chủ ứng dụng hiện không phản hồi. Chúng tôi đang cố gắng khôi phục kết nối. Vui lòng thử lại sau ít phút.",
              en_desc="The application server is not responding. We are working to restore the connection. Please try again shortly.",
              icon="broken"),
    503: dict(accent="#e58a13", accent2="#f5bd54",
              vi="Dịch vụ tạm gián đoạn", en="Service temporarily unavailable",
              vi_desc="Dịch vụ đang bận hoặc được bảo trì. Vui lòng quay lại sau ít phút.",
              en_desc="The service is busy or undergoing maintenance. Please come back in a few minutes.",
              icon="tools"),
    504: dict(accent="#804ced", accent2="#bf69e8",
              vi="Máy chủ phản hồi quá chậm", en="Server response timed out",
              vi_desc="Yêu cầu mất nhiều thời gian hơn dự kiến. Bạn có thể thử lại sau ít phút.",
              en_desc="Your request is taking longer than expected. Please try again in a few minutes.",
              icon="clock"),
}

SVG = {
    "broken": """<svg viewBox="0 0 410 300" role="img" aria-label="Hai máy chủ mất kết nối"><defs><linearGradient id="srv" x2="1" y2="1"><stop stop-color="#8076fb"/><stop offset="1" stop-color="#395ada"/></linearGradient></defs><ellipse cx="205" cy="266" rx="155" ry="18" fill="#8e81e5" opacity=".14"/><g fill="url(#srv)" stroke="#a9aaff" stroke-width="2"><rect x="32" y="93" width="124" height="149" rx="18"/><rect x="252" y="93" width="124" height="149" rx="18"/></g><g stroke="#c9d5ff" stroke-width="9" stroke-linecap="round"><path d="M53 128h76m-76 36h76m-76 36h76M273 128h76m-76 36h76m-76 36h76"/></g><g fill="#5ef0d5"><circle cx="140" cy="128" r="5"/><circle cx="140" cy="164" r="5"/><circle cx="360" cy="128" r="5"/><circle cx="360" cy="164" r="5"/></g><path d="M161 163h52m34 0h-30" stroke="#ad99fa" stroke-width="9" stroke-linecap="round" stroke-dasharray="9 14"/><circle cx="205" cy="163" r="36" fill="#fa577f"/><path d="m190 148 30 30m0-30-30 30" stroke="#fff" stroke-width="8" stroke-linecap="round"/><path d="m171 97 14-20m32 19 17-18" stroke="#aa9dff" stroke-width="5" stroke-linecap="round"/></svg>""",
    "tools": """<svg viewBox="0 0 410 300" role="img" aria-label="Máy chủ đang bảo trì"><ellipse cx="208" cy="266" rx="148" ry="18" fill="#f4bd6a" opacity=".15"/><rect x="66" y="91" width="277" height="153" rx="22" fill="#767b9f"/><rect x="84" y="108" width="238" height="37" rx="11" fill="#d2d8ef"/><rect x="84" y="154" width="238" height="37" rx="11" fill="#d2d8ef"/><rect x="84" y="200" width="238" height="26" rx="11" fill="#d2d8ef"/><g fill="#45ca9b"><circle cx="110" cy="126" r="6"/><circle cx="110" cy="172" r="6"/><circle cx="110" cy="212" r="5"/></g><rect x="154" y="73" width="123" height="125" rx="25" fill="#fdb447" stroke="#ffe2a2" stroke-width="5"/><path d="m193 116 30 30m-25 0 26-29" stroke="#86470c" stroke-width="9" stroke-linecap="round"/><circle cx="182" cy="105" r="11" fill="#ffd78a"/><path d="m65 252 18-37h26l18 37z" fill="#ef8b3d"/><path d="M79 228h36m-44 16h52" stroke="#fff" stroke-width="7"/></svg>""",
    "clock": """<svg viewBox="0 0 410 300" role="img" aria-label="Đồng hồ báo hết thời gian"><ellipse cx="202" cy="267" rx="155" ry="18" fill="#a794f5" opacity=".14"/><rect x="45" y="126" width="95" height="118" rx="16" fill="#7d84b0"/><path d="M65 163h55m-55 29h55" stroke="#cbd4fa" stroke-width="9" stroke-linecap="round"/><circle cx="124" cy="148" r="5" fill="#52dfc3"/><circle cx="230" cy="143" r="114" fill="#8f68ea" stroke="#c9aafa" stroke-width="10"/><circle cx="230" cy="143" r="88" fill="#f8f5ff"/><g stroke="#8f68ea" stroke-width="5" stroke-linecap="round"><path d="M230 66v12m0 129v12m-77-76h12m130 0h12"/></g><path d="M230 96v52l41 23" stroke="#5d4e99" stroke-width="10" stroke-linecap="round" fill="none"/><circle cx="230" cy="143" r="10" fill="#5d4e99"/><path d="M324 211h38l-19-35z" fill="#fa5c87"/><path d="M343 188v11" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>""",
}

TEMPLATE = r"""<!doctype html>
<html lang="vi" data-error-code="__STATUS__">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="color-scheme" content="light dark">
<title>__STATUS__ · __TITLE_VI__ · ISMD5</title>
<style>
:root{--accent:__ACCENT__;--accent2:__ACCENT2__;--bg:#f6f7fd;--paper:#fff;--ink:#161d39;--muted:#64708e;--line:#e7e9f4;--shadow:0 24px 66px #34365b12}
*{box-sizing:border-box}html{font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 95% 0%,#a3a8ff25,transparent 42%),var(--bg);color:var(--ink)}
.wrap{min-height:100vh;max-width:1160px;margin:auto;display:flex;flex-direction:column;padding:clamp(18px,4vw,44px)}
.header{display:flex;justify-content:space-between;align-items:center;gap:14px}.brand{display:flex;gap:10px;align-items:center;text-decoration:none;color:inherit;font-size:21px;font-weight:800;letter-spacing:-.6px}.mark{display:grid;place-items:center;background:linear-gradient(135deg,#3f9dfd,#8847e4);color:#fff;border-radius:11px;width:38px;height:38px;font-size:25px}.tools{display:flex;gap:8px}
.small-btn{border:1px solid var(--line);border-radius:12px;background:var(--paper);color:var(--ink);padding:9px 12px;font-size:13px;cursor:pointer;min-height:42px}
.main{flex:1;display:flex;align-items:center;justify-content:center;padding:28px 0}.panel{width:100%;background:var(--paper);border:1px solid var(--line);border-radius:30px;box-shadow:var(--shadow);display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:clamp(10px,4vw,48px);padding:clamp(25px,5vw,75px)}
.graphic{width:100%;max-width:420px;margin:auto;order:1}.graphic svg{display:block;width:100%;height:auto;filter:drop-shadow(0 14px 19px #5356af20)}
.content{order:2}.eyebrow{display:inline-flex;color:var(--accent);background:color-mix(in srgb,var(--accent) 10%,var(--paper));border-radius:999px;padding:8px 14px;font-size:13px;font-weight:750}
.code{font-size:clamp(76px,11vw,116px);line-height:1;margin:19px 0 8px;letter-spacing:-6px;background:linear-gradient(125deg,var(--accent),var(--accent2));color:transparent;background-clip:text;font-weight:850}
h1{font-size:clamp(23px,3vw,37px);line-height:1.2;letter-spacing:-1px;margin:14px 0}p{font-size:16px;line-height:1.7;color:var(--muted);max-width:480px}
.actions{display:flex;flex-wrap:wrap;gap:11px;margin-top:25px}.btn{display:inline-flex;justify-content:center;align-items:center;min-height:47px;border-radius:12px;padding:12px 20px;font-size:15px;font-weight:680;cursor:pointer;text-decoration:none;border:1px solid var(--line);background:var(--paper);color:var(--ink)}.primary{background:linear-gradient(120deg,var(--accent),var(--accent2));color:white;border-color:transparent}
button:focus-visible,a:focus-visible{outline:3px solid var(--accent2);outline-offset:3px}
.status{min-height:24px;margin-top:17px;color:var(--muted);font-size:13px;line-height:1.4}.footer{display:flex;justify-content:space-between;gap:12px;color:var(--muted);font-size:12px}
@media(max-width:700px){.wrap{padding:17px}.panel{grid-template-columns:1fr;padding:25px 23px 28px;gap:5px;border-radius:24px;text-align:center}.graphic{max-width:260px}.content{order:2}.graphic{order:1}.code{margin-top:5px}.actions{flex-direction:column}.btn{width:100%}p{margin-left:auto;margin-right:auto}.main{padding:18px 0}.footer{justify-content:center;text-align:center}.footer span:last-child{display:none}}
@media(prefers-color-scheme:dark){:root{--bg:#0c1025;--paper:#171d38;--ink:#f6f5ff;--muted:#b7c0d6;--line:#333b60;--shadow:0 24px 66px #03061655}}
html[data-theme=light]{--bg:#f6f7fd;--paper:#fff;--ink:#161d39;--muted:#64708e;--line:#e7e9f4;--shadow:0 24px 66px #34365b12}
html[data-theme=dark]{--bg:#0c1025;--paper:#171d38;--ink:#f6f5ff;--muted:#b7c0d6;--line:#333b60;--shadow:0 24px 66px #03061655}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{scroll-behavior:auto!important;animation:none!important;transition:none!important}}
</style>
</head>
<body>
<div class="wrap">
  <header class="header"><a href="/" class="brand"><span class="mark" aria-hidden="true">I</span><span>ISMD5</span></a><div class="tools"><button class="small-btn" id="lang" type="button" aria-label="Change language">EN</button><button class="small-btn" id="theme" type="button" aria-label="Đổi giao diện">◐</button></div></header>
  <main class="main"><section class="panel" aria-labelledby="headline">
    <div class="graphic">__SVG__</div>
    <div class="content">
      <span class="eyebrow">HTTP __STATUS__</span>
      <div class="code" aria-hidden="true">__STATUS__</div>
      <h1 id="headline" data-i18n="title">__TITLE_VI__</h1>
      <p data-i18n="description">__DESCRIPTION_VI__</p>
      <div class="actions"><button type="button" id="retry" class="btn primary" data-i18n="retry">↻ Thử lại</button><a class="btn" href="/" data-i18n="home">⌂ Về trang chủ</a></div>
      <div class="status" id="status" role="status" aria-live="polite" data-i18n="checking">Hệ thống sẽ kiểm tra kết nối định kỳ.</div>
    </div>
  </section></main>
  <footer class="footer"><span data-i18n="footer">ISMD5 · Đã xảy ra lỗi kết nối tạm thời</span><span>HTTP __STATUS__</span></footer>
</div>
<script>
(function(){
"use strict";
var messages={
 vi:{title:"__TITLE_VI__",description:"__DESCRIPTION_VI__",retry:"↻ Thử lại",home:"⌂ Về trang chủ",checking:"Hệ thống sẽ kiểm tra kết nối định kỳ.",restored:"Kết nối có vẻ đã phục hồi. Bạn có thể thử lại.",waiting:"Máy chủ chưa phản hồi. Vui lòng thử lại sau.",footer:"ISMD5 · Dịch vụ tạm thời gián đoạn"},
 en:{title:"__TITLE_EN__",description:"__DESCRIPTION_EN__",retry:"↻ Try again",home:"⌂ Back to home",checking:"Checking the server periodically.",restored:"Connection appears to be restored. You can try again.",waiting:"The server is not responding yet. Please try again later.",footer:"ISMD5 · Temporary service interruption"}
};
var lang=(navigator.language||"vi").toLowerCase().indexOf("en")===0?"en":"vi";
var status=document.getElementById("status");var langBtn=document.getElementById("lang");
var statusKey="checking";
function translate(){document.documentElement.lang=lang;document.querySelectorAll("[data-i18n]").forEach(function(el){el.textContent=messages[lang][el.getAttribute("data-i18n")]});status.textContent=messages[lang][statusKey];langBtn.textContent=lang==="vi"?"EN":"VI";document.title="__STATUS__ · "+messages[lang].title+" · ISMD5";}
document.getElementById("lang").addEventListener("click",function(){lang=lang==="vi"?"en":"vi";translate()});
var theme="system";try{theme=localStorage.getItem("ismd5_error_theme")||localStorage.getItem("quangit_error_theme")||"system"}catch(e){}
if(theme!=="system"){document.documentElement.dataset.theme=theme}
document.getElementById("theme").addEventListener("click",function(){var dark=document.documentElement.dataset.theme==="dark"||(!document.documentElement.dataset.theme&&matchMedia("(prefers-color-scheme: dark)").matches);theme=dark?"light":"dark";document.documentElement.dataset.theme=theme;try{localStorage.setItem("ismd5_error_theme",theme)}catch(e){}});
document.getElementById("retry").addEventListener("click",function(){location.reload()});
translate();
var attempts=0,maxAttempts=12,period=15000;
function probe(){
 if(document.hidden||attempts>=maxAttempts)return;
 attempts++;
 var controller=typeof AbortController!=="undefined"?new AbortController():null;
 var abort=controller?setTimeout(function(){controller.abort()},5000):null;
 fetch("/?error_page_probe=1",{method:"HEAD",cache:"no-store",credentials:"omit",signal:controller?controller.signal:undefined}).then(function(response){statusKey=response.ok?"restored":"waiting";status.textContent=messages[lang][statusKey]}).catch(function(){statusKey="waiting";status.textContent=messages[lang][statusKey]}).finally(function(){if(abort)clearTimeout(abort)});
}
if(typeof fetch==="function"){setInterval(probe,period)}
})();
</script>
</body></html>
"""

def build():
    OUT.mkdir(parents=True, exist_ok=True)
    for code, page in PAGES.items():
        vals = {
            "__STATUS__": str(code),
            "__ACCENT__": page["accent"],
            "__ACCENT2__": page["accent2"],
            "__TITLE_VI__": page["vi"],
            "__TITLE_EN__": page["en"],
            "__DESCRIPTION_VI__": page["vi_desc"],
            "__DESCRIPTION_EN__": page["en_desc"],
            "__SVG__": SVG[page["icon"]],
        }
        html = TEMPLATE
        for key, value in vals.items():
            html = html.replace(key, value)
        assert "__STATUS__" not in html and "__SVG__" not in html
        target = OUT / f"{code}.html"
        target.write_text(html.rstrip("\n") + "\n", encoding="utf-8")
        print(f"generated {target.relative_to(ROOT)} ({target.stat().st_size} bytes)")


if __name__ == "__main__":
    build()
