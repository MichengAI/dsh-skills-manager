// 发现页仓库行：分支名去前缀、GitHub 星标识别与按 TTL 缓存。
import assert from "node:assert/strict";
import { mock } from "node:test";
import { mkdtemp, mkdir, writeFile, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const sandbox = await mkdtemp(join(tmpdir(), "dssm-stars-test-"));
process.env.DSH_HOME = join(sandbox, "home");
process.env.USERPROFILE = join(sandbox, "user");
process.env.HOME = join(sandbox, "user");

const { githubSlugOf, fetchGitHubStars } = await import("../lib/repository-stars.js");
const { repositoryBranchName, repositoryStars, repositoryVersionParts } = await import("../src/repository-ui.ts");
const { createRepositoryManager } = await import("../lib/repositories.js");

let passed = 0, failed = 0;
function ok(condition, message) {
  if (condition) { passed++; return; }
  failed++;
  console.error("✗ " + message);
}
function eq(actual, expected, message) {
  ok(actual === expected, message + " (got " + JSON.stringify(actual) + ", want " + JSON.stringify(expected) + ")");
}

// 1. GitHub 来源识别：简写默认 GitHub，其他 host 一律不认。
eq(githubSlugOf({ owner: "mattpocock", name: "skills" }), "mattpocock/skills", "简写 owner/repo 默认按 GitHub");
eq(githubSlugOf({ owner: "a", name: "b", url: "https://github.com/a/b" }), "a/b", "GitHub 完整 URL");
eq(githubSlugOf({ owner: "a", name: "b", url: "https://github.com/a/b.git" }), "a/b", "去掉 .git 后缀");
eq(githubSlugOf({ owner: "a", name: "b", url: "https://github.com/a/b/tree/main/skills" }), "a/b", "带子目录的 tree URL");
eq(githubSlugOf({ owner: "a", name: "b", url: "https://gitlab.com/a/b" }), null, "非 GitHub 不显示星标");
eq(githubSlugOf({ owner: "a", name: "b", url: "not a url" }), null, "坏 URL 不抛错");
eq(githubSlugOf({ owner: "a", name: "b", url: "https://github.com/a/%zz" }), null, "地址编码错误不抛异常");
eq(githubSlugOf({ owner: "a", name: "b", url: "https://github.com/a/b%2Fextra" }), null, "仓库名不能包含编码后的斜杠");
eq(githubSlugOf({ owner: "a", name: "b", url: "file://github.com/a/b" }), null, "非网页来源不请求星标");
eq(githubSlugOf({ owner: "", name: "" }), null, "缺少 owner/name 返回 null");

// 2. 拉取：成功、404、异常、非法字段一律安全退化。
const respond = (body, init) => async () => ({ ok: init?.ok ?? true, status: init?.status ?? 200, json: async () => body });
eq(await fetchGitHubStars("a/b", { fetchImpl: respond({ stargazers_count: 1234 }) }), 1234, "正常返回星标数");
eq(await fetchGitHubStars("a/b", { fetchImpl: respond({ stargazers_count: 0 }) }), 0, "0 星合法");
eq(await fetchGitHubStars("a/b", { fetchImpl: respond({}, { ok: false, status: 404 }) }), null, "404 返回 null");
eq(await fetchGitHubStars("a/b", { fetchImpl: respond({ stargazers_count: -1 }) }), null, "负数不采信");
eq(await fetchGitHubStars("a/b", { fetchImpl: respond({ stargazers_count: "12" }) }), null, "字符串不采信");
eq(await fetchGitHubStars("a/b", { fetchImpl: async () => { throw new Error("boom"); } }), null, "网络异常返回 null 不抛出");

// 3. 纯展示辅助：分支不加密前缀，星标只认合法整数。
eq(repositoryBranchName({ ref: "dev", defaultBranch: "main" }), "dev", "显式 ref 优先");
eq(repositoryBranchName({ defaultBranch: "main" }), "main", "无 ref 用默认分支名");
eq(repositoryBranchName({}), "", "都没有时为空串");
eq(repositoryStars({ stars: 7 }), 7, "合法星标");
eq(repositoryStars({ stars: null }), null, "null 视为无星标");
eq(repositoryStars({}), null, "缺失视为无星标");
eq(repositoryStars({ stars: 1.5 }), null, "非整数不渲染");
assert.deepEqual(repositoryVersionParts({ defaultBranch: "main", commit: "a".repeat(40), subdirectory: "skills" }, "未扫描"), ["main", "aaaaaaa", "skills"], "默认分支不再加前缀：main / hash / 子目录");
assert.deepEqual(repositoryVersionParts({ ref: "dev", defaultBranch: "main", commit: "b".repeat(40) }, "未扫描"), ["dev", "bbbbbbb"], "显式 ref 优先且不带子目录");
assert.deepEqual(repositoryVersionParts({ commit: null }, "未扫描"), ["未扫描"], "分支与提交都未知时只留占位文案");
ok(!repositoryVersionParts({ defaultBranch: "main", commit: "c".repeat(40) }, "未扫描").join(" ").includes("默认分支"), "分段里不再出现「默认分支」字样");

// 4. 刷新链路：星标写入状态、TTL 内复用、拉取失败不影响刷新。
const tree = { "skills/pdf/SKILL.md": "---\nname: pdf\ndescription: PDF 文档\n---\n正文\n" };
const materialize = async (destination) => {
  for (const [relative, body] of Object.entries(tree)) {
    const target = join(destination, relative);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, body, "utf8");
  }
};
const gitFetch = async (_repo, destination) => { await materialize(destination); return { commit: "a".repeat(40), defaultBranch: "main" }; };

let starCalls = 0;
let starValue = 42;
const manager = createRepositoryManager({
  gitFetch,
  starsTtlMs: 60 * 60 * 1000,
  starFetch: async () => { starCalls++; return starValue; },
});
const repo = await manager.add({ url: "example/skills", subdirectory: "skills" });
// 只等待后台任务完成，刷新本身必须能在星标请求返回前结束。
async function settled(instance) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const result = await instance.list();
    if (!result.starsPending) return result;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail("后台星标任务没有结束");
}
const gate = Promise.withResolvers();
const started = Promise.withResolvers();
const slow = createRepositoryManager({ gitFetch, starFetch: async () => {
  started.resolve();
  return gate.promise;
} });
const slowRepo = await slow.add({ url: "example/slow", subdirectory: "skills" });
const refresh = slow.refresh({ id: slowRepo.id });
await started.promise;
let timeout;
try {
  const result = await Promise.race([refresh, new Promise(resolve => { timeout = setTimeout(() => resolve(null), 1000); })]);
  assert.equal(result?.skills.length, 1, "星标请求未完成时仍应立即返回技能扫描结果");
  assert.equal((await slow.list()).starsPending, true);
} finally {
  clearTimeout(timeout);
  gate.resolve(11);
}
eq((await settled(slow)).repositories.find(r => r.id === slowRepo.id).stars, 11, "后台完成后保存星标");
await manager.refresh({ id: repo.id });
const listed = (await settled(manager)).repositories[0];
eq(listed.stars, 42, "刷新后仓库带星标数");
ok(typeof listed.starsAt === "string" && listed.starsAt.length > 0, "记录星标拉取时间");
eq(starCalls, 1, "首次刷新拉一次星标");

await manager.refresh({ id: repo.id });
eq(starCalls, 1, "TTL 内复用缓存，不再拉取");

const stateRaw = await readFile(join(process.env.DSH_HOME, "skills-manager", "repositories.json"), "utf8");
eq(JSON.parse(stateRaw).repositories[0].stars, 42, "星标持久化到状态文件");

// 失败有独立重试间隔，不能延长成功缓存或清空上次成功的元数据。
const expired = JSON.parse(stateRaw);
const previousTime = "2000-01-01T00:00:00.000Z";
expired.repositories[0].starsAt = previousTime;
await writeFile(join(process.env.DSH_HOME, "skills-manager", "repositories.json"), JSON.stringify(expired), "utf8");
const failing = createRepositoryManager({
  gitFetch: async (_repo, destination) => {
    await materialize(destination);
    return { commit: "b".repeat(40), defaultBranch: null };
  },
  starFetch: async () => { starCalls++; throw new Error("模拟网络中断"); },
});
await failing.refresh({ id: repo.id });
const stale = (await settled(failing)).repositories[0];
eq(starCalls, 2, "过期后重新获取星标");
eq(stale.stars, 42, "失败保留旧星标");
eq(stale.starsAt, previousTime, "失败不延长缓存有效期");
eq(stale.defaultBranch, "main", "解析失败时保留旧分支名");
eq(stale.commit, "b".repeat(40), "展示信息不可用不妨碍提交更新");
starValue = 0;
mock.timers.enable({ apis: ["Date"], now: Date.now() });
mock.timers.tick(4 * 60_000);
await manager.refresh({ id: repo.id });
await settled(manager);
eq(starCalls, 2, "跨管理器重新读取时仍在失败冷却期");
mock.timers.tick(60_000);
await manager.refresh({ id: repo.id });
eq((await settled(manager)).repositories[0].stars, 0, "成功获取的零值覆盖旧星标");
eq(starCalls, 3, "冷却结束后立即重试");
mock.timers.reset();

starValue = null;
const failingRepo = await manager.add({ url: "example/failing", subdirectory: "skills" });
const failedList = await manager.refresh({ id: failingRepo.id });
await settled(manager);
eq(failedList.stars ?? null, null, "首次获取失败时不显示星标");
ok(!failedList.starsAt, "首次失败没有成功时间");
eq(failedList.error, null, "星标失败不影响仓库刷新结果");
ok(typeof failedList.commit === "string", "扫描结果仍然写入");
await manager.refresh({ id: failingRepo.id });
await settled(manager);
eq(starCalls, 4, "首次失败后重复检查不再请求星标");

// 星标请求发生在扫描提交后，停用应取消后台请求，不撤销已完成的扫描。
const lifetime = new AbortController();
let requestAborted = false;
const aborting = createRepositoryManager({
  gitFetch,
  signal: lifetime.signal,
  starFetch: async (_source, signal) => fetchGitHubStars("example/failing", {
    signal,
    fetchImpl: async (_url, options) => {
      lifetime.abort();
      requestAborted = options.signal.aborted;
      throw new Error("模拟请求结束");
    },
  }),
});
const abortRepo = await aborting.add({ url: "example/abort", subdirectory: "skills" });
const scanned = await aborting.refresh({ id: abortRepo.id });
eq(scanned.skills.length, 1, "后台取消不丢失成功扫描");
ok(requestAborted, "停用插件时中止进行中的星标请求");

// 同一来源移除再添加时 id 会复用，旧请求不得污染新记录。
const pending = [];
const queued = createRepositoryManager({ gitFetch, starFetch: async source => {
  const request = Promise.withResolvers();
  pending.push({ ...request, name: source.name });
  return request.promise;
} });
const addAndScan = async name => {
  const added = await queued.add({ url: "example/" + name, subdirectory: "skills" });
  await queued.refresh({ id: added.id });
  return added;
};
const first = await addAndScan("first");
await queued.refresh({ id: first.id });
assert.equal(pending.length, 1, "同仓库进行中的请求复用");
await queued.remove({ id: first.id });
await addAndScan("first");
await addAndScan("second");
await addAndScan("third");
assert.deepEqual(pending.map(r => r.name), ["first", "first", "second"], "最多同时发起三个请求");
pending[1].resolve(78);
for (let i = 0; i < 200 && pending.length < 4; i++) await new Promise(resolve => setTimeout(resolve, 5));
assert.equal(pending[3]?.name, "third", "空闲后启动排队的请求");
pending[0].resolve(99);
pending[2].resolve(0);
pending[3].resolve(1);
await settled(queued);
const snapshot = await queued.stars();
assert.equal(snapshot.starsPending, false);
assert.deepEqual(snapshot.repositories.find(r => r.id === first.id), { id: first.id, stars: 78 }, "旧请求晚到不覆盖新结果，查询仅返回展示字段");

console.log(`${passed} passed, ${failed} failed`);
const entries = await readdir(sandbox);
assert.ok(entries.length > 0, "沙箱目录已创建");
if (failed) process.exitCode = 1;
