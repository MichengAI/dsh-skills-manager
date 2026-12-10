import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { cachedSkillUsage, clearSkillUsageCache, scanSkillUsage } from "../lib/usage-scan.js";

const DAY = 86_400_000;
const now = 1_700_000_000_000;

function record(name, time, extra = {}) {
  return JSON.stringify({
    type: "user/message",
    time,
    data: { content: [{ type: "text", text: `<skill_content name="${name}">\n# ${name}\n` }] },
    ...extra,
  });
}

const home = await mkdtemp(join(tmpdir(), "dssm-usage-"));
try {
  await mkdir(join(home, "sessions", "session-a"), { recursive: true });
  await mkdir(join(home, "sessions", "session-b", "nested"), { recursive: true });
  await mkdir(join(home, "archive-sessions"), { recursive: true });

  // 普通日志：alpha 有两次记录，取较新的那次
  await writeFile(join(home, "sessions", "session-a", "log.jsonl"), [
    record("alpha", now - 20 * DAY),
    record("beta", now - 40 * DAY),
    record("alpha", now - 3 * DAY),
  ].join("\n"), "utf8");

  // 压缩日志：多帧拼接，逐帧解码才拿得到第二条
  const frameOne = zstdCompressSync(Buffer.from(record("beta", now - 2 * DAY) + "\n", "utf8"));
  const frameTwo = zstdCompressSync(Buffer.from(record("gamma", now - 5 * DAY) + "\n", "utf8"));
  await writeFile(join(home, "sessions", "session-b", "nested", "log.zstd"), Buffer.concat([frameOne, frameTwo]));

  // 干扰项：同样正文但类型不对 / 正文不是以注入块开头 / 没有时间戳
  await writeFile(join(home, "archive-sessions", "decoy.jsonl"), [
    JSON.stringify({ type: "tool/result", time: now, data: { content: [{ text: `<skill_content name="delta">` }] } }),
    JSON.stringify({ type: "user/message", time: now, data: { content: [{ text: `2026-01-01 <skill_content name="epsilon">` }] } }),
    JSON.stringify({ type: "user/message", data: { content: [{ text: `<skill_content name="zeta">` }] } }),
  ].join("\n"), "utf8");

  const scan = await scanSkillUsage({ dshHome: home, now });
  assert.equal(scan.lastUsed.alpha, now - 3 * DAY, "取同一技能最近一次记录");
  assert.equal(scan.lastUsed.beta, now - 2 * DAY, "zstd 多帧里的记录也要读到");
  assert.equal(scan.lastUsed.gamma, now - 5 * DAY, "第二帧不能被吞掉");
  assert.equal(scan.lastUsed.delta, undefined, "tool/result 里的同名字样不算使用");
  assert.equal(scan.lastUsed.epsilon, undefined, "正文不是以注入块开头的引用不算使用");
  assert.equal(scan.lastUsed.zeta, undefined, "没有时间戳的记录无法定位时间，跳过");
  assert.ok(scan.files >= 3, "统计已扫描文件数");
  assert.equal(scan.computedAt, now);

  // 日志目录缺失时返回空表而不是抛错
  const empty = await scanSkillUsage({ dshHome: join(home, "does-not-exist"), now });
  assert.deepEqual(empty.lastUsed, {});

  // 缓存：一分钟内重复调用复用同一份结果，清缓存后才重新扫描
  clearSkillUsageCache();
  const first = await cachedSkillUsage(home, now);
  const second = await cachedSkillUsage(home, now + 1000);
  assert.equal(first, second, "TTL 内命中同一个缓存对象");
  clearSkillUsageCache();
  const third = await cachedSkillUsage(home, now);
  assert.notEqual(first, third, "清缓存后重新扫描");

  console.log("usage-scan tests passed");
} finally {
  await rm(home, { recursive: true, force: true });
}