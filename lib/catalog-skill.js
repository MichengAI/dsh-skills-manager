import { parseSkillDoc } from "./core.js";
import { estimateTokens, truncateCatalogDescription } from "./token-count.js";
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SAFE_VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/;
const MAX_TEXT_BYTES = 1 << 20;
const MAX_ARCHIVE_BYTES = 32 << 20;
const MAX_FILES = 1e3;
function catalogError(message, statusCode, code) {
  return Object.assign(new Error(message), { statusCode, code });
}
function identifier(value) {
  return typeof value === "string" && IDENTIFIER.test(value) ? value : void 0;
}
function skillshParts(input) {
  const source = typeof input.source === "string" ? input.source : "";
  const [owner, repo, extra] = source.split("/");
  const skillId = identifier(input.skillId);
  if (!identifier(owner) || !identifier(repo) || extra !== void 0 || !skillId) return void 0;
  return { owner, repo, skillId, source };
}
function catalogVersion(value) {
  if (value === void 0 || value === null || value === "") return void 0;
  if (typeof value !== "string" || !SAFE_VERSION.test(value) || value.includes("..")) {
    throw catalogError("\u76EE\u5F55\u6280\u80FD\u7248\u672C\u53F7\u65E0\u6548", 400, "error.catalog.identity");
  }
  return value;
}
function catalogUrls(input) {
  if (!input || input.catalog === "clawhub") {
    const owner = identifier(input?.owner);
    const slug = identifier(input?.slug);
    if (input?.catalog !== "clawhub" || !owner || !slug) throw catalogError("\u76EE\u5F55\u6280\u80FD\u6807\u8BC6\u65E0\u6548", 400, "error.catalog.identity");
    const version = catalogVersion(input?.version);
    const detail = new URL(`https://clawhub.ai/api/v1/skills/${encodeURIComponent(slug)}/file`);
    detail.searchParams.set("path", "SKILL.md");
    detail.searchParams.set("owner", owner);
    if (version) detail.searchParams.set("version", version);
    const download = new URL("https://clawhub.ai/api/v1/download");
    download.searchParams.set("slug", slug);
    download.searchParams.set("owner", owner);
    if (version) download.searchParams.set("version", version);
    return { detail: detail.toString(), download: download.toString(), origin: `${owner}/${slug}`, ...version ? { version } : {} };
  }
  if (input.catalog === "skillsh") {
    const parts = skillshParts(input);
    if (!parts) throw catalogError("\u76EE\u5F55\u6280\u80FD\u6807\u8BC6\u65E0\u6548", 400, "error.catalog.identity");
    const download = `https://skills.sh/api/download/${encodeURIComponent(parts.owner)}/${encodeURIComponent(parts.repo)}/${encodeURIComponent(parts.skillId)}`;
    return { detail: download, download, origin: `${parts.source}/${parts.skillId}` };
  }
  throw catalogError("\u76EE\u5F55\u6280\u80FD\u6807\u8BC6\u65E0\u6548", 400, "error.catalog.identity");
}
async function readBounded(response, limit, signal) {
  if (signal?.aborted) {
    await response.body?.cancel().catch(() => void 0);
    throw catalogError("\u76EE\u5F55\u6280\u80FD\u8BF7\u6C42\u5DF2\u53D6\u6D88", 499, "error.catalog.cancelled");
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel().catch(() => void 0);
    throw catalogError("\u76EE\u5F55\u6280\u80FD\u5185\u5BB9\u8FC7\u5927", 502, "error.catalog.response");
  }
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      if (signal?.aborted) {
        throw catalogError("\u76EE\u5F55\u6280\u80FD\u8BF7\u6C42\u5DF2\u53D6\u6D88", 499, "error.catalog.cancelled");
      }
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        throw catalogError("\u76EE\u5F55\u6280\u80FD\u5185\u5BB9\u8FC7\u5927", 502, "error.catalog.response");
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => void 0);
    if (signal?.aborted || error instanceof Error && "code" in error && error.code === "error.catalog.cancelled") {
      throw catalogError("\u76EE\u5F55\u6280\u80FD\u8BF7\u6C42\u5DF2\u53D6\u6D88", 499, "error.catalog.cancelled");
    }
    if (error instanceof Error && "code" in error && error.code === "error.catalog.response" && "statusCode" in error && error.statusCode === 502) throw error;
    throw catalogError("\u76EE\u5F55\u6280\u80FD\u54CD\u5E94\u65E0\u6548\u6216\u8BFB\u53D6\u4E2D\u65AD", 502, "error.catalog.response");
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}
function parseFilesJson(bytes) {
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw catalogError("\u76EE\u5F55\u6280\u80FD\u8FD4\u56DE\u4E86\u65E0\u6548 JSON", 502, "error.catalog.response");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw catalogError("\u76EE\u5F55\u6280\u80FD\u6587\u4EF6\u65E0\u6548", 502, "error.catalog.response");
  const files = payload.files;
  if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) throw catalogError("\u76EE\u5F55\u6280\u80FD\u6587\u4EF6\u65E0\u6548\u6216\u8FC7\u591A", 502, "error.catalog.response");
  for (const file of files) {
    if (!file || typeof file !== "object" || Array.isArray(file) || typeof file.path !== "string" || typeof file.contents !== "string") throw catalogError("\u76EE\u5F55\u6280\u80FD\u6587\u4EF6\u65E0\u6548", 502, "error.catalog.response");
  }
  return { files };
}
function skillDocSummary(markdown) {
  const parsed = parseSkillDoc(markdown);
  const name = parsed.map.name?.trim();
  const description = parsed.map.description?.trim();
  return {
    name,
    description,
    body: parsed.body,
    descriptionTokens: estimateTokens(truncateCatalogDescription(description || "")),
    bodyTokens: estimateTokens(parsed.body)
  };
}
async function fetchFixed(url, fetchImpl, accept, signal) {
  if (signal?.aborted) throw catalogError("\u76EE\u5F55\u6280\u80FD\u8BF7\u6C42\u5DF2\u53D6\u6D88", 499, "error.catalog.cancelled");
  let response;
  const timeoutSignal = AbortSignal.timeout(12e4);
  let combinedSignal = timeoutSignal;
  if (signal) {
    if (typeof AbortSignal.any === "function") {
      combinedSignal = AbortSignal.any([timeoutSignal, signal]);
    } else {
      const controller = new AbortController();
      const onAbort = () => controller.abort(signal.reason);
      const onTimeout = () => controller.abort(timeoutSignal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      timeoutSignal.addEventListener("abort", onTimeout, { once: true });
      combinedSignal = controller.signal;
    }
  }
  try {
    response = await fetchImpl(url, { headers: { accept }, redirect: "error", signal: combinedSignal });
  } catch (error) {
    if (signal?.aborted || error instanceof Error && error.name === "AbortError" && !timeoutSignal.aborted) {
      throw catalogError("\u76EE\u5F55\u6280\u80FD\u8BF7\u6C42\u5DF2\u53D6\u6D88", 499, "error.catalog.cancelled");
    }
    throw catalogError("\u76EE\u5F55\u6280\u80FD\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6", 502, "error.catalog.upstream");
  }
  if (!response.ok) throw catalogError("\u76EE\u5F55\u6280\u80FD\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6", 502, "error.catalog.upstream");
  return response;
}
function isJsonHandoff(contentType, bytes) {
  if (contentType.toLowerCase().includes("json")) return true;
  let offset = 0;
  if (bytes.length >= 3 && bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191) offset = 3;
  while (offset < bytes.length && (bytes[offset] === 32 || bytes[offset] === 9 || bytes[offset] === 10 || bytes[offset] === 13)) {
    offset++;
  }
  return offset < bytes.length && bytes[offset] === 123;
}
async function readCatalogSkill(input, fetchImpl = fetch, signal) {
  const urls = catalogUrls(input);
  if (input.catalog === "clawhub") {
    const response2 = await fetchFixed(urls.detail, fetchImpl, "text/markdown, text/plain", signal);
    const contentType = String(response2.headers.get("content-type") || "");
    const raw = await readBounded(response2, MAX_TEXT_BYTES, signal);
    if (isJsonHandoff(contentType, raw)) {
      throw catalogError("\u8BE5\u6280\u80FD\u4E3A\u5916\u90E8 GitHub \u5206\u53D1\uFF0C\u6682\u4E0D\u652F\u6301\u5E02\u573A\u5305\u5728\u7EBF\u66F4\u65B0", 409, "error.catalog.handoff");
    }
    const markdown = new TextDecoder().decode(raw);
    const parsed2 = skillDocSummary(markdown);
    if (!parsed2.name || !parsed2.description) throw catalogError("\u76EE\u5F55\u6280\u80FD\u8BF4\u660E\u65E0\u6548", 502, "error.catalog.response");
    return { name: parsed2.name, description: parsed2.description, body: parsed2.body, descriptionTokens: parsed2.descriptionTokens, bodyTokens: parsed2.bodyTokens, origin: urls.origin };
  }
  const response = await fetchFixed(urls.download, fetchImpl, "application/json", signal);
  const payload = parseFilesJson(await readBounded(response, MAX_ARCHIVE_BYTES, signal));
  const document = payload.files?.find((file) => file.path === "SKILL.md" && typeof file.contents === "string");
  if (!document || typeof document.contents !== "string") throw catalogError("\u76EE\u5F55\u6280\u80FD\u8BF4\u660E\u65E0\u6548", 502, "error.catalog.response");
  const parsed = skillDocSummary(document.contents);
  if (!parsed.name || !parsed.description) throw catalogError("\u76EE\u5F55\u6280\u80FD\u8BF4\u660E\u65E0\u6548", 502, "error.catalog.response");
  return { name: parsed.name, description: parsed.description, body: parsed.body, descriptionTokens: parsed.descriptionTokens, bodyTokens: parsed.bodyTokens, origin: urls.origin };
}
async function loadCatalogPackage(input, fetchImpl = fetch, signal) {
  const urls = catalogUrls(input);
  if (input.catalog === "clawhub") {
    const response2 = await fetchFixed(urls.download, fetchImpl, "application/zip", signal);
    const contentType = String(response2.headers.get("content-type") || "");
    const bytes = await readBounded(response2, MAX_ARCHIVE_BYTES, signal);
    if (isJsonHandoff(contentType, bytes)) {
      throw catalogError("\u8BE5\u6280\u80FD\u4E3A\u5916\u90E8 GitHub \u5206\u53D1\uFF0C\u6682\u4E0D\u652F\u6301\u5E02\u573A\u5305\u5728\u7EBF\u66F4\u65B0", 409, "error.catalog.handoff");
    }
    const detail2 = await readCatalogSkill(input, fetchImpl, signal);
    return { name: detail2.name, zip: Buffer.from(bytes).toString("base64"), ...urls.version ? { version: urls.version } : {} };
  }
  const response = await fetchFixed(urls.download, fetchImpl, "application/json", signal);
  const payload = parseFilesJson(await readBounded(response, MAX_ARCHIVE_BYTES, signal));
  if (!Array.isArray(payload.files) || !payload.files.length || payload.files.length > MAX_FILES) throw catalogError("\u76EE\u5F55\u6280\u80FD\u6587\u4EF6\u65E0\u6548\u6216\u8FC7\u591A", 502, "error.catalog.response");
  const entries = payload.files.map((file) => {
    if (typeof file.path !== "string" || !SAFE_PATH.test(file.path) || typeof file.contents !== "string") throw catalogError("\u76EE\u5F55\u6280\u80FD\u5305\u542B\u975E\u6CD5\u6587\u4EF6\u8DEF\u5F84", 502, "error.catalog.response");
    return { path: file.path, data: Buffer.from(file.contents, "utf8").toString("base64") };
  });
  if (!entries.some((entry) => entry.path === "SKILL.md")) throw catalogError("\u76EE\u5F55\u6280\u80FD\u7F3A\u5C11 SKILL.md", 502, "error.catalog.response");
  const detail = skillDocSummary(Buffer.from(entries.find((entry) => entry.path === "SKILL.md").data, "base64").toString("utf8"));
  if (!detail.name) throw catalogError("\u76EE\u5F55\u6280\u80FD\u8BF4\u660E\u65E0\u6548", 502, "error.catalog.response");
  return { name: detail.name, entries };
}
export {
  catalogUrls,
  loadCatalogPackage,
  readCatalogSkill
};
