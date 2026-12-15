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

starValue = null;
const failing = createRepositoryManager({
  gitFetch,
  starsTtlMs: 1,
  starFetch: async () => { starCalls++; return starValue; },
});
const failingRepo = await failing.add({ url: "example/failing", subdirectory: "skills" });
await failing.refresh({ id: failingRepo.id });
const failedList = (await failing.list()).repositories.find((item) => item.id === failingRepo.id);
eq(failedList.stars, null, "拉取失败记为 null");
eq(failedList.error, null, "星标失败不影响仓库刷新结果");
ok(typeof failedList.commit === "string", "扫描结果仍然写入");

// TTL 过期后重拉（1ms 后必然过期）。
const callsBefore = starCalls;
await new Promise((resolve) => setTimeout(resolve, 5));
await failing.refresh({ id: failingRepo.id });
eq(starCalls, callsBefore + 1, "TTL 过期后重新拉取");

console.log(`${passed} passed, ${failed} failed`);
const entries = await readdir(sandbox);
assert.ok(entries.length > 0, "沙箱目录已创建");
if (failed) process.exitCode = 1;
