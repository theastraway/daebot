// Static pieces of the public website widget: the embed script (/widget.js) and the chat panel page (/widget).
// Everything is a plain string so the widget needs no build step and no files besides the mascot PNG.

/** The embed script. It reads its own origin from the <script src>, so the same file works for any deployment. */
export const WIDGET_JS = String.raw`(function () {
  "use strict";
  var HOST_ID = "astra-daebot-widget";
  if (document.getElementById(HOST_ID)) return;
  var script = document.currentScript;
  var origin;
  try { origin = new URL(script && script.src).origin; } catch (e) { return; }

  var fallback = { key: "", name: "Daebot", title: "Daebot for Astra AI", color: "#000000" };
  var site = "";
  try { site = location.origin; } catch (e) {}

  function start(brand) {
  if (document.getElementById(HOST_ID)) return;
  var color = /^#[0-9a-fA-F]{6}$/.test(brand.color || "") ? brand.color : "#000000";
  var RING = "-2.5px 0 0 #F43F3F,2.5px 0 0 #397DA4";
  var host = document.createElement("div");
  host.id = HOST_ID;
  var root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    '<style>' +
    ':host{all:initial}' +
    '*{box-sizing:border-box}' +
    '.btn{position:fixed;right:24px;bottom:calc(24px + env(safe-area-inset-bottom,0px));width:60px;height:60px;border-radius:50%;border:2px solid #fff;background:' + color + ';padding:0;cursor:pointer;z-index:2147483000;box-shadow:' + RING + ',0 6px 24px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;overflow:hidden;isolation:isolate;transition:transform .15s ease,box-shadow .15s ease}' +
    '.btn:hover{transform:scale(1.06)}' +
    '.btn:focus-visible,.x:focus-visible{outline:3px solid #fff;outline-offset:2px;box-shadow:0 0 0 5px ' + color + '}' +
    '.btn img{position:relative;width:44px;height:44px;object-fit:contain;display:block;pointer-events:none}' +
    // The MIND "scratch / skip" split (the brand's signature edge, same look as m-i-n-d.ai's .mind-glitch): a red copy offset
    // left and a blue (#397DA4) copy offset right. At rest: a static edge on the ring and the mascot. On hover: the scratch
    // plays once (four hard frames, 280ms) and settles. Reduced motion keeps the static split only.
    '.g{position:absolute;left:50%;top:50%;width:44px;height:44px;margin:-22px 0 0 -22px;pointer-events:none;-webkit-mask:url("' + origin + '/brand/daebot-avatar.png") center/contain no-repeat;mask:url("' + origin + '/brand/daebot-avatar.png") center/contain no-repeat}' +
    '.g.r{background:#F43F3F;transform:translateX(-1.5px)}' +
    '.g.b{background:#397DA4;transform:translateX(1.5px)}' +
    '@media (prefers-reduced-motion:no-preference){' +
    '.btn:hover{animation:gring 280ms steps(1,end) 1}' +
    '.btn:hover .g.r{animation:gr 280ms steps(1,end) 1}' +
    '.btn:hover .g.b{animation:gb 280ms steps(1,end) 1}' +
    '.btn:hover img{animation:gm 280ms steps(1,end) 1}}' +
    '@keyframes gring{0%{box-shadow:-4px 0 0 #F43F3F,3.5px 0 0 #397DA4,0 6px 24px rgba(0,0,0,.35)}25%{box-shadow:-1.5px 0 0 #F43F3F,4px 0 0 #397DA4,0 6px 24px rgba(0,0,0,.35)}50%{box-shadow:-4px 0 0 #F43F3F,2px 0 0 #397DA4,0 6px 24px rgba(0,0,0,.35)}75%{box-shadow:-3px 0 0 #F43F3F,3px 0 0 #397DA4,0 6px 24px rgba(0,0,0,.35)}100%{box-shadow:' + RING + ',0 6px 24px rgba(0,0,0,.35)}}' +
    '@keyframes gr{0%{transform:translateX(-3.5px);clip-path:inset(8% 0 58% 0)}25%{transform:translateX(-1px);clip-path:inset(56% 0 10% 0)}50%{transform:translateX(-4px);clip-path:inset(30% 0 40% 0)}75%{transform:translateX(-2px);clip-path:inset(0)}100%{transform:translateX(-1.5px);clip-path:inset(0)}}' +
    '@keyframes gb{0%{transform:translateX(3.5px);clip-path:inset(48% 0 22% 0)}25%{transform:translateX(1px);clip-path:inset(4% 0 64% 0)}50%{transform:translateX(4px);clip-path:inset(66% 0 4% 0)}75%{transform:translateX(2px);clip-path:inset(0)}100%{transform:translateX(1.5px);clip-path:inset(0)}}' +
    '@keyframes gm{0%{transform:translateX(.75px)}25%{transform:translateX(-.5px)}50%{transform:translateX(1px)}75%,100%{transform:none}}' +
    '.panel{position:fixed;right:24px;bottom:calc(96px + env(safe-area-inset-bottom,0px));width:380px;height:min(560px,calc(100vh - 120px));background:#fff;border:1px solid ' + color + ';border-radius:16px;overflow:hidden;z-index:2147483001;box-shadow:0 18px 60px rgba(0,0,0,.4);display:none;flex-direction:column;opacity:0;transform:translateY(8px) scale(.98);transition:opacity .16s ease,transform .16s ease}' +
    '.panel.open{display:flex}' +
    '.panel.show{opacity:1;transform:none}' +
    '.bar{flex:none;height:44px;background:' + color + ';color:#fff;display:flex;align-items:center;justify-content:space-between;padding:0 8px 0 14px;font:600 14px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}' +
    '.x{width:36px;height:36px;border:0;border-radius:8px;background:transparent;color:#fff;font:400 24px/1 sans-serif;cursor:pointer}' +
    '.x:hover{background:rgba(255,255,255,.18)}' +
    'iframe{flex:1;width:100%;border:0;background:#fff}' +
    '@media (max-width:639px){.panel{inset:0;width:100%;height:100%;border:0;border-radius:0;box-shadow:none}.bar{height:52px;padding-top:env(safe-area-inset-top,0px)}}' +
    '@media (prefers-reduced-motion:reduce){.btn,.panel{transition:none}.btn:hover{transform:none}}' +
    '</style>' +
    '<button class="btn" type="button" aria-expanded="false" aria-controls="p"><span class="g r"></span><span class="g b"></span><img alt="" src="' + origin + '/brand/daebot-avatar.png"></button>' +
    '<div class="panel" id="p" role="dialog"><div class="bar"><span class="t"></span><button class="x" type="button" aria-label="Close chat">&times;</button></div></div>';
  var label = brand.name || "Daebot";
  root.querySelector(".t").textContent = brand.title || "Daebot for Astra AI";
  root.querySelector(".panel").setAttribute("aria-label", "Chat with " + label);
  root.querySelector(".btn").setAttribute("aria-label", "Open chat with " + label);

  var btn = root.querySelector(".btn");
  var panel = root.querySelector(".panel");
  var close = root.querySelector(".x");
  var frame = null;
  var isOpen = false;

  function open() {
    if (isOpen) return;
    isOpen = true;
    if (!frame) {
      frame = document.createElement("iframe");
      frame.title = label + " chat";
      frame.setAttribute("allow", "");
      frame.src = origin + "/widget" + (brand.key ? "?o=" + encodeURIComponent(brand.key) : "");
      panel.appendChild(frame);
    }
    panel.classList.add("open");
    requestAnimationFrame(function () { panel.classList.add("show"); });
    btn.setAttribute("aria-expanded", "true");
    btn.setAttribute("aria-label", "Close chat with " + label);
    try { frame.focus(); } catch (e) {}
  }
  function shut() {
    if (!isOpen) return;
    isOpen = false;
    panel.classList.remove("show");
    panel.classList.remove("open");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-label", "Open chat with " + label);
    try { btn.focus(); } catch (e) {}
  }

  btn.addEventListener("click", function () { if (isOpen) shut(); else open(); });
  close.addEventListener("click", shut);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && isOpen) shut(); });
  window.addEventListener("message", function (e) {
    if (e.origin === origin && frame && e.source === frame.contentWindow && e.data && e.data.type === "daebot-widget-close") shut();
  });

  document.body.appendChild(host);
  }

  // Ask the widget service how this site is branded, then draw. Any failure falls back to the default look.
  var done = false;
  function go(b) { if (done) return; done = true; start(b || fallback); }
  try {
    fetch(origin + "/api/widget/brand?o=" + encodeURIComponent(site), { credentials: "omit" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (b) { go(b && typeof b === "object" ? b : null); })
      .catch(function () { go(null); });
    setTimeout(function () { go(null); }, 4000);
  } catch (e) { go(null); }
})();
`;

/** The slice of a Brand the chat page needs (kept structural so assets.ts has no import cycle with index.ts). */
export interface PanelBrand { key: string; name: string; org: string; greeting: string; placeholder: string; footer: string; color: string }

function defaultPanelBrand(name: string): PanelBrand {
  return { key: "", name, org: "Astra AI", greeting: `Hi, I'm ${name} for Astra AI. Ask me about Astra AI or MIND.`, placeholder: "Ask about Astra AI or MIND", footer: "AI assistant. Answers come from Astra AI's knowledge base.", color: "#000000" };
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The chat panel page (shown in the iframe). Black and white; text is always inserted with textContent. */
export function panelHtml(nonce: string, brandOrName: PanelBrand | string, maxInput: number): string {
  const b: PanelBrand = typeof brandOrName === "string" ? defaultPanelBrand(brandOrName) : brandOrName;
  const personaName = b.name;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(personaName)} for ${esc(b.org)}</title>
<style nonce="${nonce}">
:root{--a:${/^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : "#000000"}}
*{box-sizing:border-box}html,body{height:100%;margin:0}
body{display:flex;flex-direction:column;background:#fff;color:#000;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
#log{flex:1;overflow-y:auto;padding:14px 14px 6px;display:flex;flex-direction:column;gap:10px}
.m{max-width:88%;padding:9px 12px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere}
.u{align-self:flex-end;background:var(--a);color:#fff;border-bottom-right-radius:4px}
.b{align-self:flex-start;background:#f2f2f2;color:#000;border-bottom-left-radius:4px}
.b a{color:#000;text-decoration:underline}
.b.err{background:#fff;border:1px solid var(--a)}
.dots::after{content:"...";animation:d 1s steps(4,end) infinite}@keyframes d{0%{content:""}33%{content:"."}66%{content:".."}100%{content:"..."}}
form{flex:none;display:flex;gap:8px;padding:10px 12px calc(10px + env(safe-area-inset-bottom,0px));border-top:1px solid var(--a);background:#fff}
textarea{flex:1;resize:none;border:1px solid var(--a);border-radius:12px;padding:9px 11px;font:inherit;max-height:96px;background:#fff;color:#000}
textarea:focus-visible,button:focus-visible{outline:3px solid var(--a);outline-offset:2px}
button{flex:none;border:0;border-radius:12px;background:var(--a);color:#fff;padding:0 16px;font:600 14px/1 inherit;cursor:pointer}
button:disabled{opacity:.45;cursor:default}
small{display:block;text-align:center;font-size:11px;color:#555;padding:0 12px 8px}
@media (prefers-reduced-motion:reduce){.dots::after{animation:none;content:"..."}}
</style></head>
<body data-name="${esc(personaName)}" data-greeting="${esc(b.greeting)}" data-max="${maxInput}" data-brand="${esc(b.key)}">
<div id="log" role="log" aria-live="polite"></div>
<form id="f" autocomplete="off"><textarea id="t" rows="1" maxlength="${maxInput}" placeholder="${esc(b.placeholder)}" aria-label="Your message"></textarea><button id="s" type="submit">Send</button></form>
<small>${esc(b.footer)}</small>
<script nonce="${nonce}">
(function(){
  var name=document.body.dataset.name, max=+document.body.dataset.max, brand=document.body.dataset.brand||"";
  var log=document.getElementById("log"), f=document.getElementById("f"), t=document.getElementById("t"), s=document.getElementById("s");
  var sid="", busy=false, urlRe=/(https?:\\/\\/[^\\s)]+)/g;
  function fill(el,text){
    el.textContent="";
    text.split(urlRe).forEach(function(p,i){
      if(i%2===1){var a=document.createElement("a");a.href=p;a.target="_blank";a.rel="noopener noreferrer";a.textContent=p;el.appendChild(a);}
      else if(p){el.appendChild(document.createTextNode(p));}
    });
  }
  function add(cls,text){var d=document.createElement("div");d.className="m "+cls;fill(d,text);log.appendChild(d);log.scrollTop=log.scrollHeight;return d;}
  add("b",document.body.dataset.greeting);
  t.addEventListener("input",function(){t.style.height="auto";t.style.height=Math.min(t.scrollHeight,96)+"px";});
  t.addEventListener("keydown",function(e){if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();f.requestSubmit();}});
  document.addEventListener("keydown",function(e){if(e.key==="Escape"){try{parent.postMessage({type:"daebot-widget-close"},"*");}catch(x){}}});
  f.addEventListener("submit",function(e){
    e.preventDefault();
    var text=t.value.trim();
    if(!text||busy)return;
    if(text.length>max){add("b err","Please keep messages under "+max+" characters.");return;}
    busy=true;s.disabled=true;t.value="";t.style.height="auto";
    add("u",text);
    var bot=add("b dots","");
    var got="";
    fetch("/api/widget/turn",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text:text,sessionId:sid||undefined,brand:brand||undefined})})
    .then(function(r){
      if(!r.ok){return r.json().catch(function(){return {};}).then(function(j){throw new Error(j.error||"Something went wrong. Please try again.");});}
      var rd=r.body.getReader(),dec=new TextDecoder(),buf="";
      function pump(){
        return rd.read().then(function(x){
          if(x.done)return;
          buf+=dec.decode(x.value,{stream:true});
          var i;
          while((i=buf.indexOf("\\n\\n"))>=0){
            var chunk=buf.slice(0,i);buf=buf.slice(i+2);
            chunk.split("\\n").forEach(function(line){
              if(line.indexOf("data:")!==0)return;
              var ev;try{ev=JSON.parse(line.slice(5));}catch(z){return;}
              if(ev.type==="session")sid=ev.sessionId;
              else if(ev.type==="text"){got+=ev.delta;bot.className="m b";fill(bot,got);log.scrollTop=log.scrollHeight;}
              else if(ev.type==="error"){throw new Error(ev.message);}
            });
          }
          return pump();
        });
      }
      return pump();
    })
    .catch(function(err){bot.className="m b err";fill(bot,got||String(err&&err.message||"Something went wrong. Please try again."));})
    .then(function(){if(bot.className.indexOf("dots")>=0){bot.className="m b err";fill(bot,"No answer came back. Please try again.");}busy=false;s.disabled=false;t.focus();});
  });
  t.focus();
})();
</script></body></html>`;
}
