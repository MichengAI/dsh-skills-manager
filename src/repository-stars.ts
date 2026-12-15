// GitHub 星标：技能扫描本身拿不到 stars，发现页仓库行又需要展示它。
// 只在宿主侧按 GitHub 仓库拉取一次并缓存到仓库状态，界面只读该字段。

const API_ROOT = "https://api.github.com/repos/";

export interface StarsSource {
  owner: string;
  name: string;
  url?: string;
}

/**
 * 返回 GitHub 的 owner/name；非 GitHub 来源返回 null。
 * 未填 url 的简写 owner/repo 按 GitHub 处理（与 repoHref 的默认链接一致）。
 */
export function githubSlugOf(source: StarsSource): string | null {
  let owner = source.owner.trim();
  let name = source.name.trim();
  const url = typeof source.url === "string" ? source.url.trim() : "";
  if (url) {
    let parsed: URL;
    try { parsed = new URL(url); } catch { return null; }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.hostname !== "github.com" && parsed.hostname !== "www.github.com") return null;
    const parts = parsed.pathname.split("/");
    owner = parts[1] || "";
    name = (parts[2] || "").replace(/\.git$/i, "");
  }
  // 与仓库输入规则一致，不对路径二次解码。
  if (!/^[a-z0-9][a-z0-9-]{0,38}$/i.test(owner) || !/^[a-z0-9_.-]{1,100}$/i.test(name) || name === "." || name === "..") return null;
  return owner + "/" + name;
}

export interface FetchStarsOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  token?: string;
  signal?: AbortSignal;
}

/** 拉一次 GitHub 星标；网络、限流、格式任何一环失败都返回 null，绝不抛出。 */
export async function fetchGitHubStars(slug: string, options: FetchStarsOptions = {}): Promise<number | null> {
  const fetchImpl = options.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!fetchImpl) return null;
  const timeoutMs = typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 8000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) controller.abort();
  try {
    const headers: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "dsh-skills-manager" };
    if (options.token) headers.authorization = "Bearer " + options.token;
    const response = await fetchImpl(API_ROOT + slug, { headers, signal: controller.signal });
    if (!response.ok) return null;
    const body = await response.json() as { stargazers_count?: unknown };
    const stars = body?.stargazers_count;
    return typeof stars === "number" && Number.isSafeInteger(stars) && stars >= 0 ? stars : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}
