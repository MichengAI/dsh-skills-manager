// 发现页仓库行：分支名去前缀、GitHub 星标识别与按 TTL 缓存。
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const sandbox = await mkdtemp(join(tmpdir(), "dssm-stars-test-"));
process.env.DSH_HOME = join(sandbox, "home");
process.env.USERPROFILE = join(sandbox, "user");
process.env.HOME = join(sandbox, "user");

const { githubSlugOf, fetchGitHubStars } = await import("../lib/repository-stars.js");
const { repositoryBranchName, repositoryStars, repositoryVersionLabel } = await import("../src/repository-ui.ts");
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
eq(repositoryVersionLabel({ defaultBranch: "main", commit: "a".repeat(40), subdirectory: "skills" }, "未扫描"), "main · aaaaaaa · skills", "默认分支不再加前缀：main · hash · 子目录");
eq(repositoryVersionLabel({ ref: "dev", defaultBranch: "main", commit: "b".repeat(40) }, "未扫描"), "dev · bbbbbbb", "显式 ref 优先且不带子目录");
eq(repositoryVersionLabel({ commit: null }, "未扫描"), "未扫描", "分支与提交都未知时只留占位文案");
ok(!repositoryVersionLabel({ defaultBranch: "main", commit: "c".repeat(40) }, "未扫描").includes("默认分支"), "标签里不再出现「默认分支」字样");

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
await manager.refresh({ id: repo.id });
let listed = (await manager.list()).repositories[0];
eq(listed.stars, 42, "刷新后仓库带星标数");
ok(typeof listed.starsAt === "string" && listed.starsAt.length > 0, "记录星标拉取时间");
eq(starCalls, 1, "首次刷新拉一次星标");

await manager.refresh({ id: repo.id });
eq(starCalls, 1, "TTL 内复用缓存，不再拉取");

const stateRaw = await readFile(join(process.env.DSH_HOME, "skills-manager", "repositories.json"), "utf8");
eq(JSON.parse(stateRaw).repositories[0].stars, 42, "星标持久化到状态文件");

// 固定过期时间，验证失败不会推迟下次重试，也不会清空上次成功的元数据。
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
const stale = (await failing.list()).repositories[0];
eq(starCalls, 2, "过期后重新获取星标");
eq(stale.stars, 42, "失败保留旧星标");
eq(stale.starsAt, previousTime, "失败不延长缓存有效期");
eq(stale.defaultBranch, "main", "解析失败时保留旧分支名");
eq(stale.commit, "b".repeat(40), "展示信息不可用不妨碍提交更新");
starValue = 0;
await manager.refresh({ id: repo.id });
eq(starCalls, 3, "下次刷新立即重试");
eq((await manager.list()).repositories[0].stars, 0, "成功获取的零值覆盖旧星标");

starValue = null;
const failingRepo = await manager.add({ url: "example/failing", subdirectory: "skills" });
const failedList = await manager.refresh({ id: failingRepo.id });
eq(failedList.stars ?? null, null, "首次获取失败时不显示星标");
ok(!failedList.starsAt, "首次失败没有成功时间");
eq(failedList.error, null, "星标失败不影响仓库刷新结果");
ok(typeof failedList.commit === "string", "扫描结果仍然写入");
await manager.refresh({ id: failingRepo.id });
eq(starCalls, 5, "首次失败后可立即重试");

// 停用发生在星标请求期间，必须中止请求并丢弃本次刷新。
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
await assert.rejects(aborting.refresh({ id: failingRepo.id }), error => error.code === "error.repo.aborted");
ok(requestAborted, "停用插件时中止进行中的星标请求");

console.log(`${passed} passed, ${failed} failed`);
const entries = await readdir(sandbox);
assert.ok(entries.length > 0, "沙箱目录已创建");
if (failed) process.exitCode = 1;
