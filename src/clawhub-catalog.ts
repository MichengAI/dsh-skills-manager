export type ClawHubListOptions = { limit?: unknown; cursor?: unknown; sort?: unknown };
export type ClawHubStats = { downloads?: number; installs?: number; stars?: number };
export type ClawHubItem = { ownerHandle: string; slug: string; displayName: string; summary: string; version?: string; stats?: ClawHubStats };
export type ClawHubPage = { items: ClawHubItem[]; nextCursor: string | null };

export type ClawHubSearchOptions = { limit?: unknown };
export type ClawHubSearchItem = ClawHubItem & { source: "clawhub"; id?: string; downloads?: number };
export type ClawHubSearchResponse = { results: ClawHubSearchItem[] };
export type ClawHubLatestVersion = { owner: string; slug: string; version: string; changelog?: string };

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SAFE_VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

export function parseClawHubVersion(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text && SAFE_VERSION.test(text) && !text.includes("..") ? text : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function skillItem(value: unknown): ClawHubItem | undefined {
  const candidate = record(value);
  if (!candidate) return undefined;
  const owner = candidate.ownerHandle ?? record(candidate.owner)?.handle;
  const slug = candidate.slug;
  if (typeof owner !== "string" || !IDENTIFIER.test(owner) || typeof slug !== "string" || !IDENTIFIER.test(slug)) return undefined;
  const version = parseClawHubVersion(record(candidate.latestVersion)?.version) ?? parseClawHubVersion(record(candidate.tags)?.latest);
  const item: ClawHubItem = {
    ownerHandle: owner, slug,
    displayName: typeof candidate.displayName === "string" && candidate.displayName && candidate.displayName.length <= 256 ? candidate.displayName : slug,
    summary: typeof candidate.summary === "string" && candidate.summary.length <= 8192 ? candidate.summary : "",
    ...(version ? { version } : {}),
  };
  const stats = record(candidate.stats) ?? record(record(record(candidate.native)?.skill)?.stats);
  if (stats) {
    item.stats = {};
    for (const key of ["downloads", "installs", "stars"] as const) {
      const number = count(stats[key]);
      if (number !== undefined) item.stats[key] = number;
    }
  }
  return item;
}

/** 固定官方搜索端点，query 仅作为编码后的 q 参数。 */
export async function searchClawHub(query: string, options: ClawHubSearchOptions = {}, fetchImpl: typeof fetch = fetch): Promise<ClawHubSearchResponse> {
  const normalized = typeof query === "string" ? query.trim() : "";
  if (!normalized || normalized.length > 100 || !record(options)) throw catalogError("目录搜索参数无效", 400, "error.catalog.query");
  const limit = requestLimit(options.limit, 100);
  const url = new URL("https://clawhub.ai/api/v1/search");
  url.searchParams.set("q", normalized);
  url.searchParams.set("limit", String(limit));
  const payload = await fetchJson(url, fetchImpl);
  if (!Array.isArray(payload.results)) throw catalogError("目录搜索响应无效", 502, "error.catalog.response");
  const results: ClawHubSearchItem[] = [];
  for (const value of payload.results) {
    const candidate = record(value);
    if (!candidate || candidate.source !== undefined && candidate.source !== "clawhub") continue;
    const item = skillItem(candidate);
    if (!item) continue;
    const result: ClawHubSearchItem = { ...item, source: "clawhub" };
    if (typeof candidate.id === "string" && candidate.id && candidate.id.length <= 768) result.id = candidate.id;
    const downloads = count(candidate.downloads);
    if (downloads !== undefined) result.downloads = downloads;
    results.push(result);
    if (results.length >= limit) break;
  }
  return { results };
}

function catalogError(message: string, statusCode: number, code: string) {
  return Object.assign(new Error(message), { statusCode, code });
}

async function fetchJson(url: URL, fetchImpl: typeof fetch, signal?: AbortSignal) {
  let response: Response;
  const timeoutSignal = AbortSignal.timeout(10_000);
  let combinedSignal: AbortSignal = timeoutSignal;
  if (signal) {
    if (typeof AbortSignal.any === "function") {
      combinedSignal = AbortSignal.any([timeoutSignal, signal]);
    } else {
      const controller = new AbortController();
      signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
      timeoutSignal.addEventListener("abort", () => controller.abort(timeoutSignal.reason), { once: true });
      combinedSignal = controller.signal;
    }
  }
  try {
    response = await fetchImpl(url, { headers: { accept: "application/json" }, redirect: "error", signal: combinedSignal });
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError" && !timeoutSignal.aborted)) {
      throw catalogError("目录技能请求已取消", 499, "error.catalog.cancelled");
    }
    throw catalogError("ClawHub 服务暂时不可用", 502, "error.catalog.upstream");
  }
  if (!response.ok) throw catalogError("ClawHub 服务暂时不可用", 502, "error.catalog.upstream");
  const maxBytes = 1 << 20;
  if (Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw catalogError("ClawHub 响应过大", 502, "error.catalog.response");
  }
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          throw catalogError("ClawHub 响应过大", 502, "error.catalog.response");
        }
        chunks.push(value);
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      if (signal?.aborted) {
        throw catalogError("目录技能请求已取消", 499, "error.catalog.cancelled");
      }
      if (error instanceof Error && "code" in error && error.code === "error.catalog.response" && "statusCode" in error && error.statusCode === 502) throw error;
      throw catalogError("ClawHub 响应无效或过大", 502, "error.catalog.response");
    } finally { reader.releaseLock(); }
  }
  let payload: unknown;
  try { payload = JSON.parse(Buffer.concat(chunks, size).toString("utf8")); }
  catch { throw catalogError("ClawHub 响应不是有效 JSON", 502, "error.catalog.response"); }
  const object = record(payload);
  if (!object) throw catalogError("ClawHub 响应结构无效", 502, "error.catalog.response");
  return object;
}

function requestLimit(value: unknown, max: number) {
  if (value === undefined) return max;
  const number = typeof value === "string" && /^[0-9]{1,3}$/.test(value) ? Number(value) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1 || number > max) throw catalogError("目录查询 limit 无效", 400, "error.catalog.query");
  return number;
}

/** 固定官方榜单端点；不接受调用方 URL。 */
export async function listClawHub(options: ClawHubListOptions = {}, fetchImpl: typeof fetch = fetch): Promise<ClawHubPage> {
  if (!options || typeof options !== "object" || Array.isArray(options)) throw catalogError("目录查询参数无效", 400, "error.catalog.query");
  const limit = requestLimit(options.limit, 10);
  const sort = options.sort === undefined ? "downloads" : options.sort;
  if (sort !== "downloads") throw catalogError("目录榜单排序无效", 400, "error.catalog.query");
  if (options.cursor !== undefined && (typeof options.cursor !== "string" || !options.cursor || options.cursor.length > 4096)) throw catalogError("目录分页标识无效", 400, "error.catalog.query");
  const url = new URL("https://clawhub.ai/api/v1/skills");
  url.searchParams.set("sort", sort);
  url.searchParams.set("limit", String(limit));
  if (options.cursor !== undefined) url.searchParams.set("cursor", options.cursor);
  const payload = await fetchJson(url, fetchImpl);
  if (!Array.isArray(payload.items)) throw catalogError("目录榜单响应无效", 502, "error.catalog.response");
  const nextCursor = payload.nextCursor;
  if (nextCursor !== undefined && nextCursor !== null && (typeof nextCursor !== "string" || nextCursor.length > 4096)) throw catalogError("目录分页响应无效", 502, "error.catalog.response");
  const items: ClawHubItem[] = [];
  for (const value of payload.items) {
    const item = skillItem(value);
    if (!item) continue;
    items.push(item);
    if (items.length >= limit) break;
  }
  return { items, nextCursor: typeof nextCursor === "string" && nextCursor ? nextCursor : null };
}

/** 固定官方技能详情端点，仅查询最新版本号并强校验 owner 归属。 */
export async function readClawHubLatestVersion(input: { owner?: unknown; slug?: unknown }, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<ClawHubLatestVersion> {
  if (signal?.aborted) throw catalogError("目录技能请求已取消", 499, "error.catalog.cancelled");
  const owner = typeof input?.owner === "string" && IDENTIFIER.test(input.owner) ? input.owner : undefined;
  const slug = typeof input?.slug === "string" && IDENTIFIER.test(input.slug) ? input.slug : undefined;
  if (!owner || !slug) throw catalogError("目录技能标识无效", 400, "error.catalog.identity");
  const url = new URL(`https://clawhub.ai/api/v1/skills/${encodeURIComponent(slug)}`);
  url.searchParams.set("owner", owner);
  const payload = await fetchJson(url, fetchImpl, signal);
  const responseOwner = record(payload.owner)?.handle;
  if (typeof responseOwner === "string" && responseOwner !== owner) {
    throw catalogError("ClawHub 返回的技能作者与请求不一致", 502, "error.catalog.response");
  }
  const latestObj = record(payload.latestVersion);
  const version = parseClawHubVersion(latestObj?.version) ?? parseClawHubVersion(record(record(payload.skill)?.tags)?.latest);
  if (!version) throw catalogError("ClawHub 未返回有效版本号", 502, "error.catalog.response");
  const rawChangelog = typeof latestObj?.changelog === "string" ? latestObj.changelog.trim() : "";
  const changelog = rawChangelog ? rawChangelog.slice(0, 4096) : undefined;
  return { owner, slug, version, ...(changelog ? { changelog } : {}) };
}
