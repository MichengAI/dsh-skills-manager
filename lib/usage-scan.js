import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { resolveDshHome } from "./core.js";
const MAX_LOG_BYTES = 64 * 1024 * 1024;
const ZSTD_MAGIC = Buffer.from([40, 181, 47, 253]);
const SKILL_HEAD_PATTERN = /^\s*<skill_content\b[^>]{0,400}?name="([^"]+)"/;
const CACHE_TTL_MS = 6e4;
const SESSION_DIRS = ["sessions", "archive-sessions"];
function decodeZstd(buffer) {
  const parts = [];
  let index = 0;
  while (index < buffer.length) {
    const next = buffer.indexOf(ZSTD_MAGIC, index + 1);
    const end = next === -1 ? buffer.length : next;
    try {
      parts.push(zstdDecompressSync(buffer.subarray(index, end)).toString("utf8"));
    } catch {
    }
    index = end;
  }
  if (parts.length) return parts.join("\n");
  try {
    return zstdDecompressSync(buffer).toString("utf8");
  } catch {
    return "";
  }
}
async function collectLogFiles(root, acc = []) {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) await collectLogFiles(path, acc);
    else if (entry.name.endsWith(".zstd") || entry.name.endsWith(".jsonl")) acc.push(path);
  }
  return acc;
}
function textsOf(record) {
  const texts = [];
  const data = record && record.data;
  if (!data) return texts;
  if (Array.isArray(data.content)) {
    for (const item of data.content) if (item && typeof item.text === "string") texts.push(item.text);
  }
  if (typeof data.text === "string") texts.push(data.text);
  return texts;
}
async function scanSkillUsage(options = {}) {
  const dshHome = options.dshHome || resolveDshHome();
  const now = options.now || Date.now();
  const lastUsed = {};
  const files = [];
  for (const dir of SESSION_DIRS) files.push(...await collectLogFiles(join(dshHome, dir)));
  let scanned = 0;
  for (const file of files) {
    let size = 0;
    try {
      size = (await stat(file)).size;
    } catch {
      continue;
    }
    if (size > MAX_LOG_BYTES) continue;
    let text = "";
    try {
      text = file.endsWith(".zstd") ? decodeZstd(await readFile(file)) : await readFile(file, "utf8");
    } catch {
      continue;
    }
    scanned++;
    for (const line of text.split(/\r?\n/)) {
      if (line.indexOf("skill_content") === -1) continue;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      if (record.type !== "user/message") continue;
      const time = typeof record.time === "number" ? record.time : 0;
      if (!time || time > now) continue;
      for (const body of textsOf(record)) {
        const match = SKILL_HEAD_PATTERN.exec(body);
        if (!match) continue;
        const name = match[1];
        if (!lastUsed[name] || lastUsed[name] < time) lastUsed[name] = time;
      }
    }
  }
  return { computedAt: now, files: scanned, lastUsed };
}
const cache = /* @__PURE__ */ new Map();
const pending = /* @__PURE__ */ new Map();
async function cachedSkillUsage(dshHome = resolveDshHome(), now = Date.now()) {
  const hit = cache.get(dshHome);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.data;
  const running = pending.get(dshHome);
  if (running) return running;
  const task = scanSkillUsage({ dshHome, now }).then((data) => {
    cache.set(dshHome, { at: now, data });
    pending.delete(dshHome);
    return data;
  }, (error) => {
    pending.delete(dshHome);
    throw error;
  });
  pending.set(dshHome, task);
  return task;
}
function clearSkillUsageCache() {
  cache.clear();
  pending.clear();
}
export {
  cachedSkillUsage,
  clearSkillUsageCache,
  scanSkillUsage
};
