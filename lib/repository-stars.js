const API_ROOT = "https://api.github.com/repos/";
function githubSlugOf(source) {
  let owner = source.owner.trim();
  let name = source.name.trim();
  const url = typeof source.url === "string" ? source.url.trim() : "";
  if (url) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.hostname !== "github.com" && parsed.hostname !== "www.github.com") return null;
    const parts = parsed.pathname.split("/");
    owner = parts[1] || "";
    name = (parts[2] || "").replace(/\.git$/i, "");
  }
  if (!/^[a-z0-9][a-z0-9-]{0,38}$/i.test(owner) || !/^[a-z0-9_.-]{1,100}$/i.test(name) || name === "." || name === "..") return null;
  return owner + "/" + name;
}
async function fetchGitHubStars(slug, options = {}) {
  const fetchImpl = options.fetchImpl ?? (typeof fetch === "function" ? fetch : void 0);
  if (!fetchImpl) return null;
  const timeoutMs = typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 8e3;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) controller.abort();
  try {
    const headers = { accept: "application/vnd.github+json", "user-agent": "dsh-skills-manager" };
    if (options.token) headers.authorization = "Bearer " + options.token;
    const response = await fetchImpl(API_ROOT + slug, { headers, signal: controller.signal });
    if (!response.ok) return null;
    const body = await response.json();
    const stars = body?.stargazers_count;
    return typeof stars === "number" && Number.isSafeInteger(stars) && stars >= 0 ? stars : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}
export {
  fetchGitHubStars,
  githubSlugOf
};
