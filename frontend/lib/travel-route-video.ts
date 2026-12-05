export function getTravelRouteEmbedUrl(value = "") {
  try {
    const url = new URL(value.trim());
    if (!["https:", "http:"].includes(url.protocol)) return "";
    const host = url.hostname.replace(/^www\./, "");
    const videoId = host === "youtu.be"
      ? url.pathname.split("/")[1]
      : ["youtube.com", "m.youtube.com", "youtube-nocookie.com"].includes(host)
        ? url.pathname === "/watch" ? url.searchParams.get("v")
          : /^\/(embed|shorts|live)\//.test(url.pathname) ? url.pathname.split("/")[2] : ""
        : "";
    return /^[A-Za-z0-9_-]{11}$/.test(videoId || "")
      ? `https://www.youtube-nocookie.com/embed/${videoId}`
      : "";
  } catch {
    return "";
  }
}
