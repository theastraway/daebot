// Videos Dae made (video_generate): the reply carries ![alt](/sessions/<id>/videos/<job>[/<n>]) and web/photos.js swaps that line for this player.
// The clip is fetched with the chat's own auth (a <video src> cannot send the bearer token), then played from a blob: URL. The page CSP allows
// blob: for media only (media-src 'self' blob:), never for images, so this lives apart from the photo code.
export function createVideoBox({ h, api }) {
  const urls = new Map();
  return function videoBox(sid, job, n, name) {
    const box = h("div", "msg-photos msg-generated msg-video");
    box.style.justifyContent = "flex-start"; box.style.margin = "8px 0";
    const v = document.createElement("video");
    v.controls = true; v.playsInline = true; v.preload = "metadata";
    v.setAttribute("aria-label", name || "Generated video");
    v.style.maxWidth = "min(560px, 86vw)"; v.style.maxHeight = "420px"; v.style.borderRadius = "10px"; v.style.background = "#000";
    const note = h("span", "msg-doc-name", "Loading video...");
    box.append(note);
    const path = `/sessions/${encodeURIComponent(sid)}/videos/${job}${n ? `/${n}` : ""}`;
    const show = (url, why) => { if (url) { v.src = url; note.replaceWith(v); } else note.textContent = why || "This video is no longer available"; };
    const hit = urls.get(path);
    if (hit) show(hit);
    else (async () => {
      try {
        const res = await api(path);
        if (res.status === 410) return show("", "This file has expired.");
        if (!res.ok) return show("");
        const url = URL.createObjectURL(await res.blob());
        urls.set(path, url);
        show(url);
      } catch { show(""); }
    })();
    return box;
  };
}
