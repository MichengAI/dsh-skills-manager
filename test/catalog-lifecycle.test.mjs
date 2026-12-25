// 通过真实插件 HTTP 路由验证目录安装副本、回收站与失败边界。
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { promises as fileSystem } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { zipSync, strToU8 } from "fflate";
import { createTestFetchBridge } from "./fixtures/test-fetch-server.mjs";

const sandbox = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "dssm-catalog-lifecycle-"));
process.env.DSH_HOME = join(sandbox, "home");
process.env.DSH_AGENTS_HOME = join(sandbox, "agents");
process.env.HOME = process.env.USERPROFILE = join(sandbox, "user");
process.env.DSH_SKILLS_MANAGER_SKIP_PROBE = "1";
const workspace = join(sandbox, "project");
await mkdir(join(workspace, ".git"), { recursive: true });
const nativeFetch = globalThis.fetch;
let installedName = "actual-name";
let releaseDownload, downloadStarted;
let holdDownload = false;
const clawhubSkills = new Map();
let clawhubMetaCalls = 0;
globalThis.fetch = async (url, options) => {
  const urlStr = String(url);
  if (urlStr.startsWith("https://clawhub.ai/api/v1/")) {
    const u = new URL(urlStr);
    const owner = u.searchParams.get("owner") || "";
    const versionParam = u.searchParams.get("version") || "";
    const slugMatch = u.pathname.match(/^\/api\/v1\/skills\/([^/]+)(\/file)?$/);
    if (slugMatch) {
      const slug = decodeURIComponent(slugMatch[1]);
      const entry = clawhubSkills.get(`${owner}/${slug}`);
      if (!entry) return new Response("not found", { status: 404 });
      if (entry.fail) return new Response("boom", { status: 502 });
      if (slugMatch[2] === "/file") {
        const ver = versionParam || entry.latest;
        const body = entry.versions[ver];
        if (!body) return new Response("missing version", { status: 404 });
        return new Response(body, { status: 200, headers: { "content-type": "text/markdown" } });
      }
      clawhubMetaCalls++;
      return Response.json({ owner: { handle: owner }, skill: { slug }, latestVersion: { version: entry.latest, ...(entry.changelog !== undefined ? { changelog: entry.changelog } : {}) } });
    }
    if (u.pathname === "/api/v1/download") {
      const slug = u.searchParams.get("slug") || "";
      const entry = clawhubSkills.get(`${owner}/${slug}`);
      if (!entry) return new Response("not found", { status: 404 });
      if (entry.handoff) {
        return Response.json({ sourceRef: "public-github", repo: "a/b", commit: "1".repeat(40), path: "s", archiveUrl: "https://example.com/a.zip" });
      }
      const ver = versionParam || entry.latest;
      const body = entry.versions[ver];
      if (!body) return new Response("missing version", { status: 404 });
      const zip = zipSync({ "SKILL.md": strToU8(body) });
      return new Response(zip, { status: 200, headers: { "content-type": "application/zip" } });
    }
    return new Response("unknown clawhub path", { status: 404 });
  }
  if (!urlStr.startsWith("https://skills.sh/api/download/")) return nativeFetch(url, options);
  if (holdDownload) {
    downloadStarted?.();
    await new Promise(resolve => { releaseDownload = resolve; });
  }
  return Response.json({ files: [{ path: "SKILL.md", contents: `---\nname: ${installedName}\ndescription: 测试技能\n---\n正文\n` }] });
};
const { apply } = await import("../lib/index.js");
const { connection, handler } = createTestFetchBridge();
apply({ connection, effect: fn => fn(), skills: { registerProvider() { return () => {}; } },
  get(name) { if (name === "workspaceRegistry") return { list: () => [{ id: "one", title: "项目", path: workspace }] }; },
});
const server = createServer(handler);
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}/api/michengai/dsh-skills-manager`;
const post = async (path, body) => {
  const response = await nativeFetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-dsh-skills-manager": "1" }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
  return { status: response.status, ...await response.json() };
};
const install = (slug, target = {}) => post("/catalog/install", { catalog: "skillsh", source: "owner/skills", skillId: slug, ...target });
const list = async () => (await (await nativeFetch(base + "/repositories")).json()).data;
const stored = async () => JSON.parse(await readFile(join(process.env.DSH_HOME, "skills-manager/repositories.json"), "utf8"));

try {
  await test("软删除保留目录身份，恢复后恢复徽章", async () => {
    assert.equal((await install("restore-slug")).status, 200);
    const deleted = await post("/delete", { root: "dsh", name: installedName });
    assert.equal(deleted.status, 200);
    assert.ok((await stored()).catalogInstalls.some(record => record.id === "skillsh:owner/skills/restore-slug"), "移入回收站不得丢身份");
    assert.ok(!(await list()).catalogInstalls.includes("skillsh:owner/skills/restore-slug"));
    assert.equal((await post("/trash-restore", { id: deleted.data.id })).status, 200);
    assert.ok((await list()).catalogInstalls.includes("skillsh:owner/skills/restore-slug"));
  });
  await test("安装确认写入失败留下持久意图，重读后校验文件并恢复身份", async () => {
    installedName = "confirm-failure";
    const originalRename = fileSystem.rename;
    fileSystem.rename = async (from, to) => {
      if (to.endsWith("repositories.json")) {
        const data = JSON.parse(await readFile(from, "utf8"));
        if (data.catalogInstalls?.some(record => record.name === installedName && record.complete !== false)) throw new Error("模拟目录安装确认失败");
      }
      return originalRename(from, to);
    };
    let failed;
    try { failed = await install("confirm-slug"); }
    finally { fileSystem.rename = originalRename; }
    assert.ok(failed.status >= 400);
    const pending = (await stored()).catalogInstalls.find(record => record.id === "skillsh:owner/skills/confirm-slug");
    assert.equal(pending?.complete, false, "文件落盘后必须存在可恢复意图");
    assert.ok(pending.files.some(file => file.path === "SKILL.md"), "恢复必须基于精确的文件摘要");
    assert.equal(failed.code, "error.repo.installState");
    assert.ok((await list()).catalogInstalls.includes("skillsh:owner/skills/confirm-slug"));
    assert.equal((await stored()).catalogInstalls.find(record => record.id === "skillsh:owner/skills/confirm-slug").complete, true);
  });
  await test("失败删除不清身份，项目与用户副本分别回收和永久删除", async () => {
    installedName = "positions-name";
    const id = "skillsh:owner/skills/positions-slug";
    assert.equal((await install("positions-slug")).status, 200);
    assert.equal((await install("positions-slug", { workspace })).status, 200);
    const original = (await stored()).catalogInstalls.filter(record => record.id === id);
    assert.equal(original.length, 2);
    assert.equal((await post("/delete", { root: "agents", name: installedName })).status, 400);
    assert.deepEqual((await stored()).catalogInstalls.filter(record => record.id === id), original);
    const project = await post("/workspace-skills", { workspace });
    const projectRoot = project.data.roots.find(root => root.kind === "project-dsh");
    const userDeleted = await post("/delete", { root: "dsh", name: installedName });
    assert.ok((await list()).catalogInstalls.includes(id), "用户副本回收后仍有活动项目副本");
    const projectDeleted = await post("/delete", { root: "dsh", workspace, name: installedName });
    assert.equal(projectDeleted.status, 200, "目录卸载传 dsh 加工作区时要解析到项目根，不能报来源只读");
    assert.ok(!(await list()).catalogInstalls.includes(id));
    assert.equal((await post("/trash-restore", { id: projectDeleted.data.id, workspace })).status, 200);
    assert.ok((await list()).catalogInstalls.includes(id));
    assert.equal((await post("/trash-delete", { id: userDeleted.data.id })).status, 200);
    const remaining = (await stored()).catalogInstalls.filter(record => record.id === id);
    assert.equal(remaining.length, 1, "永久删除只清对应回收副本");
    assert.equal(remaining[0].workspace, projectRoot.projectRoot);
  });
  await test("Shared Agent 目录副本可以回收、恢复并保留安装身份", async () => {
    installedName = "shared-catalog-name";
    const id = "skillsh:owner/skills/shared-catalog-slug";
    assert.equal((await install("shared-catalog-slug", { root: "agents" })).status, 200);
    const deleted = await post("/delete", { root: "agents", name: installedName });
    assert.equal(deleted.status, 200, "已安装的 Shared Agent 副本不能被误判为只读");
    assert.ok(!(await list()).catalogInstalls.includes(id));
    assert.ok((await stored()).catalogInstalls.some(record => record.id === id && record.trashId === deleted.data.id));
    assert.equal((await post("/trash-restore", { id: deleted.data.id })).status, 200);
    assert.ok((await list()).catalogInstalls.includes(id));
  });
  await test("旧字符串身份不猜名称，用户重装时仅对完整相同内容重新关联", async () => {
    installedName = "legacy-real-name";
    const skill = join(process.env.DSH_HOME, "skills", installedName);
    await mkdir(skill, { recursive: true });
    const originalDoc = `---\nname: ${installedName}\ndescription: 测试技能\n---\n正文\n`;
    await writeFile(join(skill, "SKILL.md"), originalDoc, "utf8");
    const id = "skillsh:owner/skills/legacy-slug";
    const data = await stored();
    data.catalogInstalls.push(id);
    await writeFile(join(process.env.DSH_HOME, "skills-manager/repositories.json"), JSON.stringify(data), "utf8");
    assert.ok(!(await list()).catalogInstalls.includes(id), "旧字符串不能拿 slug 或同名技能猜身份");
    const beforeIntent = fileSystem.rename;
    let failedIntent = false;
    fileSystem.rename = async (from, to) => {
      if (to.endsWith("repositories.json") && !failedIntent) {
        const candidate = JSON.parse(await readFile(from, "utf8"));
        if (candidate.catalogInstalls?.some(record => record.id === id && record.complete === false)) { failedIntent = true; throw new Error("模拟重新关联意图写入失败"); }
      }
      return beforeIntent(from, to);
    };
    try { assert.ok((await install("legacy-slug")).status >= 400); }
    finally { fileSystem.rename = beforeIntent; }
    assert.ok((await stored()).catalogInstalls.includes(id), "意图写入失败必须保留旧身份，不因清理新意图而丢失旧记录");
    await writeFile(join(skill, "SKILL.md"), originalDoc + "用户修改\n", "utf8");
    assert.equal((await install("legacy-slug")).status, 409, "内容不一致时不得认领或覆盖旧安装");
    assert.equal(await readFile(join(skill, "SKILL.md"), "utf8"), originalDoc + "用户修改\n");
    await writeFile(join(skill, "SKILL.md"), originalDoc, "utf8");
    assert.equal((await install("legacy-slug")).status, 200, "内容完全相同的旧安装可在明确目的地重新关联");
    assert.equal(await readFile(join(skill, "SKILL.md"), "utf8"), originalDoc, "重新关联不改已有技能文件");
    assert.ok((await list()).catalogInstalls.includes(id));
    assert.ok((await stored()).catalogInstalls.some(record => record.id === id && record.name === installedName && record.root === "dsh"));
  });
  await test("目录包下载不阻塞本地写入", async () => {
    installedName = "nonblocking-download";
    holdDownload = true;
    const started = new Promise(resolve => { downloadStarted = resolve; });
    const installing = install("nonblocking-slug");
    await started;
    const localWriting = post("/create", { name: "ordinary-during-download", description: "测试本地操作", body: "正文" });
    let timeout;
    try {
      const local = await Promise.race([
        localWriting,
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("目录下载阻塞了本地写入")), 1000); }),
      ]);
      assert.equal(local.status, 200);
    } finally { clearTimeout(timeout); holdDownload = false; releaseDownload(); await installing; await localWriting; }
  });
  await test("启用写入失败保留意图，修改过的未确认副本不会被恢复认领", async () => {
    installedName = "policy-failure";
    const id = "skillsh:owner/skills/policy-slug";
    const originalRename = fileSystem.rename;
    fileSystem.rename = async (from, to) => {
      if (to.endsWith("state.json")) throw new Error("模拟启用策略写入失败");
      return originalRename(from, to);
    };
    let failed;
    try { failed = await install("policy-slug"); }
    finally { fileSystem.rename = originalRename; }
    assert.ok(failed.status >= 400);
    assert.equal(failed.code, "error.repo.installState", "文件保留后的启用失败必须提供可恢复诊断");
    assert.equal((await stored()).catalogInstalls.find(record => record.id === id).complete, false);
    const skillDoc = join(process.env.DSH_HOME, "skills", installedName, "SKILL.md");
    const original = await readFile(skillDoc, "utf8");
    await writeFile(skillDoc, original + "本地修改\n", "utf8");
    assert.ok(!(await list()).catalogInstalls.includes(id), "不完整或被修改的未确认副本不得恢复认领");
    await writeFile(skillDoc, original, "utf8");
    assert.ok((await list()).catalogInstalls.includes(id), "精确文件恢复后可完成启用与身份确认");
  });
  await test("回收站恢复确认失败后，根据成功凭据恢复原身份", async () => {
    installedName = "restore-confirm-failure";
    const id = "skillsh:owner/skills/restore-confirm-slug";
    assert.equal((await install("restore-confirm-slug")).status, 200);
    const deleted = await post("/delete", { root: "dsh", name: installedName });
    const originalRename = fileSystem.rename;
    fileSystem.rename = async (from, to) => {
      if (to.endsWith("repositories.json")) {
        const data = JSON.parse(await readFile(from, "utf8"));
        if (data.catalogInstalls.some(record => record.id === id && !record.trashId)) throw new Error("模拟恢复确认失败");
      }
      return originalRename(from, to);
    };
    let failed;
    try { failed = await post("/trash-restore", { id: deleted.data.id }); }
    finally { fileSystem.rename = originalRename; }
    assert.equal(failed.code, "error.repo.installState");
    const pending = (await stored()).catalogInstalls.find(record => record.id === id);
    assert.equal(pending.trashId, deleted.data.id);
    assert.ok(pending.restoreFingerprint);
    assert.ok((await list()).catalogInstalls.includes(id));
    assert.equal((await stored()).catalogInstalls.find(record => record.id === id).trashId, undefined);
  });
  await test("恢复未确认安装时保留用户后续明确的停用选择", async () => {
    installedName = "respect-disable";
    const id = "skillsh:owner/skills/respect-disable-slug";
    const originalRename = fileSystem.rename;
    fileSystem.rename = async (from, to) => {
      if (to.endsWith("repositories.json")) {
        const data = JSON.parse(await readFile(from, "utf8"));
        if (data.catalogInstalls.some(record => record.id === id && record.complete === true)) throw new Error("模拟身份确认失败");
      }
      return originalRename(from, to);
    };
    try { assert.equal((await install("respect-disable-slug")).status, 500); }
    finally { fileSystem.rename = originalRename; }
    assert.equal((await post("/disable", { root: "dsh", name: installedName })).status, 200);
    assert.ok((await list()).catalogInstalls.includes(id), "副本仍然已安装，不因停用丢身份");
    const policy = JSON.parse(await readFile(join(process.env.DSH_HOME, "skills-manager/state.json"), "utf8"));
    assert.ok(policy.disabledSkills.dsh.includes(installedName), "修复来源状态不能重新启用用户明确停用的副本");
    assert.ok(!policy.enabledSkills.dsh.includes(installedName));
  });
  await test("永久删除的状态写入失败时保留回收站文件和身份", async () => {
    installedName = "delete-write-failure";
    const id = "skillsh:owner/skills/delete-write-failure";
    assert.equal((await install("delete-write-failure")).status, 200);
    const deleted = await post("/delete", { root: "dsh", name: installedName });
    assert.equal(deleted.status, 200);
    const trashDir = join(process.env.DSH_HOME, "skills-manager/trash", deleted.data.id);
    const originalRename = fileSystem.rename;
    fileSystem.rename = async (from, to) => {
      if (String(to).endsWith("repositories.json")) {
        const data = JSON.parse(await readFile(from, "utf8"));
        if (!data.catalogInstalls.some(record => record.id === id && record.trashId === deleted.data.id)) throw new Error("模拟永久删除后的状态写入失败");
      }
      return originalRename(from, to);
    };
    let failed;
    try { failed = await post("/trash-delete", { id: deleted.data.id }); }
    finally { fileSystem.rename = originalRename; }
    assert.ok(failed.status >= 400, "状态写失败必须报告失败");
    assert.equal(await readFile(join(trashDir, "metadata.json"), "utf8").then(() => true, () => false), true, "状态未提交时不得删除回收站文件");
    assert.equal((await stored()).catalogInstalls.find(record => record.id === id).trashId, deleted.data.id);
  });
  await test("超过500条身份仍可安装，不淘汰已定位副本和回收记录", async () => {
    const path = join(process.env.DSH_HOME, "skills-manager/repositories.json");
    const original = await stored();
    const records = Array.from({ length: 500 }, (_, index) => ({ id: `clawhub:owner/capacity-${index}`, name: `capacity-${index}`, root: index % 2 ? "agents" : "dsh", ...(index === 0 ? { trashId: "1-00000000-0000-4000-8000-000000000000" } : {}) }));
    try {
      await writeFile(path, JSON.stringify({ ...original, catalogInstalls: records }), "utf8");
      installedName = "capacity-new";
      assert.equal((await install("capacity-new")).status, 200, "第501次安装不能被记录数量阻断");
      const actual = (await stored()).catalogInstalls;
      assert.equal(actual.length, 501);
      assert.deepEqual(actual.slice(0, 500), records, "已有副本和回收记录不得被截断");
    } finally { await writeFile(path, JSON.stringify(original), "utf8"); }
  });
  await test("恢复启用失败不阻断查询和其他仓库操作，意图与诊断保留", async () => {
    const path = join(process.env.DSH_HOME, "skills-manager/repositories.json");
    const policyPath = join(process.env.DSH_HOME, "skills-manager/state.json");
    const original = await stored();
    const originalPolicy = await readFile(policyPath, "utf8");
    installedName = "pending-broken-policy";
    const id = "skillsh:owner/skills/pending-broken-policy";
    const originalRename = fileSystem.rename;
    fileSystem.rename = async (from, to) => {
      if (to.endsWith("state.json")) throw new Error("模拟启用失败");
      return originalRename(from, to);
    };
    try { assert.equal((await install("pending-broken-policy")).status, 500); }
    finally { fileSystem.rename = originalRename; }
    try {
      await writeFile(policyPath, "{broken-json", "utf8");
      const response = await nativeFetch(base + "/repositories");
      assert.equal(response.status, 200, "恢复意图失败不能阻断列表");
      const data = (await response.json()).data;
      assert.ok(data.catalogWarnings.some(item => item.id === id && item.code === "error.repo.installState"), "读取成功也必须提示恢复失败");
      assert.equal((await stored()).catalogInstalls.find(item => item.id === id).complete, false);
      const added = await post("/repositories/add", { url: "owner/unrelated-policy" });
      assert.equal(added.status, 200, "无关仓库操作不能被启用意图阻断");
      await writeFile(policyPath, originalPolicy, "utf8");
      assert.ok((await list()).catalogInstalls.includes(id), "策略恢复后再完成原意图");
    } finally {
      await writeFile(path, JSON.stringify(original), "utf8");
      await writeFile(policyPath, originalPolicy, "utf8");
    }
  });
  await test("ClawHub 路由端到端：安装记录版本、检查更新、预览差异、本地修改保护、handoff 拦截与回滚", async () => {
    const v1 = "---\nname: hub-route-demo\ndescription: v1\n---\n\nbody v1\n";
    const v2 = "---\nname: hub-route-demo\ndescription: v2\n---\n\nbody v2\n";
    const v3 = "---\nname: hub-route-demo\ndescription: v3\n---\n\nbody v3\n";
    clawhubSkills.set("acme/hub-route-demo", { latest: "1.0.0", changelog: "initial", versions: { "1.0.0": v1, "2.0.0": v2, "3.0.0": v3 } });
    clawhubSkills.set("acme/hub-route-broken", { latest: "1.0.0", fail: true, versions: { "1.0.0": "---\nname: hub-route-broken\ndescription: b\n---\n\nb\n" } });
    const installed = await post("/catalog/install", { catalog: "clawhub", owner: "acme", slug: "hub-route-demo", root: "dsh" });
    assert.equal(installed.status, 200);
    assert.equal(installed.data.version, "1.0.0", "ClawHub 首次安装应自动记录最新版本");

    // 注入一条旧记录（无 version 与 files）和一条故障记录
    const curState = await stored();
    const brokenDir = join(process.env.DSH_HOME, "skills", "hub-route-broken");
    await mkdir(brokenDir, { recursive: true });
    await writeFile(join(brokenDir, "SKILL.md"), "---\nname: hub-route-broken\ndescription: b\n---\n\nb\n", "utf8");
    curState.catalogInstalls.push({ id: "clawhub:acme/hub-route-broken", name: "hub-route-broken", root: "dsh", complete: true });
    await writeFile(join(process.env.DSH_HOME, "skills-manager/repositories.json"), JSON.stringify(curState), "utf8");

    // 升级远端至 2.0.0 并检查更新
    clawhubSkills.get("acme/hub-route-demo").latest = "2.0.0";
    clawhubSkills.get("acme/hub-route-demo").changelog = "bugfix release";
    const checked = await post("/catalog/check-updates", {});
    assert.equal(checked.status, 200);
    const demoItem = checked.data.items.find(i => i.id === "clawhub:acme/hub-route-demo");
    const brokenItem = checked.data.items.find(i => i.id === "clawhub:acme/hub-route-broken");
    assert.equal(demoItem?.status, "update");
    assert.equal(demoItem?.currentVersion, "1.0.0");
    assert.equal(demoItem?.latestVersion, "2.0.0");
    assert.equal(demoItem?.changelog, "bugfix release");
    assert.equal(brokenItem?.status, "error", "单项失败不应阻断检查结果");

    // 非法 id 参数应 400 拒绝
    assert.equal((await post("/catalog/check-updates", { id: "skillsh:a/b" })).status, 400);

    // 预览更新到 2.0.0
    const preview = await post("/catalog/preview-update", { id: "clawhub:acme/hub-route-demo", name: "hub-route-demo", root: "dsh", version: "2.0.0" });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.fromVersion, "1.0.0");
    assert.equal(preview.data.toVersion, "2.0.0");
    assert.equal(preview.data.localModified, false);
    assert.equal(preview.data.changelog, "bugfix release");

    // 执行更新
    const updated = await post("/catalog/update", { id: "clawhub:acme/hub-route-demo", name: "hub-route-demo", root: "dsh", version: "2.0.0", token: preview.data.token });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.version, "2.0.0");
    const skillFile = join(process.env.DSH_HOME, "skills", "hub-route-demo", "SKILL.md");
    assert.equal(await readFile(skillFile, "utf8"), v2);

    // 本地修改后未确认 overwrite 应 400 error.repo.modified 拒绝
    await writeFile(skillFile, v2 + "\nlocal edit\n", "utf8");
    clawhubSkills.get("acme/hub-route-demo").latest = "3.0.0";
    clawhubSkills.get("acme/hub-route-demo").changelog = "release notes for 3.0.0";
    // 显式指定旧版本 2.0.0 时不得混入 3.0.0 的 changelog
    clawhubMetaCalls = 0;
    const mismatchPreview = await post("/catalog/preview-update", { id: "clawhub:acme/hub-route-demo", name: "hub-route-demo", root: "dsh", version: "2.0.0" });
    assert.equal(mismatchPreview.status, 200);
    assert.equal(mismatchPreview.data.changelog, undefined, "显式版本与远端最新版不同时不得混用新版 changelog");
    assert.equal(clawhubMetaCalls, 1);
    // 未传版本且无 changelog 时仅请求 1 次元数据接口
    clawhubSkills.get("acme/hub-route-demo").changelog = undefined;
    clawhubMetaCalls = 0;
    const noLogPreview = await post("/catalog/preview-update", { id: "clawhub:acme/hub-route-demo", name: "hub-route-demo", root: "dsh" });
    assert.equal(noLogPreview.status, 200);
    assert.equal(noLogPreview.data.changelog, undefined);
    assert.equal(clawhubMetaCalls, 1, "无 changelog 时不得重复请求元数据接口");
    const modPreview = await post("/catalog/preview-update", { id: "clawhub:acme/hub-route-demo", name: "hub-route-demo", root: "dsh", version: "3.0.0" });
    assert.equal(modPreview.status, 200);
    assert.equal(modPreview.data.localModified, true);
    const rejected = await post("/catalog/update", { id: "clawhub:acme/hub-route-demo", name: "hub-route-demo", root: "dsh", version: "3.0.0", token: modPreview.data.token });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.code, "error.repo.modified");

    // handoff JSON 返回 409 error.catalog.handoff
    clawhubSkills.get("acme/hub-route-demo").handoff = true;
    const handoffPreview = await post("/catalog/preview-update", { id: "clawhub:acme/hub-route-demo", name: "hub-route-demo", root: "dsh", version: "3.0.0" });
    assert.equal(handoffPreview.status, 409);
    assert.equal(handoffPreview.code, "error.catalog.handoff");
    clawhubSkills.get("acme/hub-route-demo").handoff = false;

    // 回滚到 1.0.0：当前磁盘仍有本地修改，未传 overwrite 应先拒绝，确认后完整恢复 1.0.0
    const rbPreview = await post("/catalog/preview-update", { id: "clawhub:acme/hub-route-demo", name: "hub-route-demo", root: "dsh", rollback: true });
    assert.equal(rbPreview.status, 200);
    assert.equal(rbPreview.data.toVersion, "1.0.0");
    assert.equal(rbPreview.data.rollback, true);
    assert.equal(rbPreview.data.localModified, true);
    const rbRejected = await post("/catalog/rollback", { id: "clawhub:acme/hub-route-demo", name: "hub-route-demo", root: "dsh", token: rbPreview.data.token });
    assert.equal(rbRejected.status, 400);
    assert.equal(rbRejected.code, "error.repo.modified");
    const rolled = await post("/catalog/rollback", { id: "clawhub:acme/hub-route-demo", name: "hub-route-demo", root: "dsh", token: rbPreview.data.token, overwrite: true });
    assert.equal(rolled.status, 200);
    assert.equal(rolled.data.version, "1.0.0");
    assert.equal(await readFile(skillFile, "utf8"), v1);

    // 超过 50 个唯一 ClawHub 技能应返回 400 error.catalog.tooMany
    const before51 = await stored();
    const createdDirs = [];
    try {
      const injected = structuredClone(before51);
      for (let i = 0; i < 51; i++) {
        const name = `hub-cap-${i}`;
        const d = join(process.env.DSH_HOME, "skills", name);
        await mkdir(d, { recursive: true });
        await writeFile(join(d, "SKILL.md"), `---\nname: ${name}\ndescription: cap\n---\n\ncap\n`, "utf8");
        createdDirs.push(d);
        injected.catalogInstalls.push({ id: `clawhub:acme/${name}`, name, root: "dsh", complete: true });
      }
      await writeFile(join(process.env.DSH_HOME, "skills-manager/repositories.json"), JSON.stringify(injected), "utf8");
      const tooMany = await post("/catalog/check-updates", {});
      assert.equal(tooMany.status, 400);
      assert.equal(tooMany.code, "error.catalog.tooMany");
    } finally {
      await writeFile(join(process.env.DSH_HOME, "skills-manager/repositories.json"), JSON.stringify(before51), "utf8");
      for (const d of createdDirs) await rm(d, { recursive: true, force: true });
    }

    // 清理
    await rm(join(process.env.DSH_HOME, "skills", "hub-route-demo"), { recursive: true, force: true });
    await rm(brokenDir, { recursive: true, force: true });
  });
  await test("ClawHub 未知版本仅标记最新路由与 attachSources catalogSource 挂接", async () => {
    const v1 = "---\nname: hub-mark-route\ndescription: v1\n---\n\nbody v1\n";
    const v2 = "---\nname: hub-mark-route\ndescription: v2\n---\n\nbody v2\n";
    clawhubSkills.set("acme/hub-mark-route", { latest: "1.0.0", versions: { "1.0.0": v1, "2.0.0": v2 } });
    // 安装时模拟无版本号的历史记录（保留 files 基线）
    const installed = await post("/catalog/install", { catalog: "clawhub", owner: "acme", slug: "hub-mark-route", root: "dsh" });
    assert.equal(installed.status, 200);
    const beforeState = await stored();
    const rec = beforeState.catalogInstalls.find(r => typeof r !== "string" && r.id === "clawhub:acme/hub-mark-route");
    assert.ok(rec?.files?.length > 0);
    delete rec.version;
    await writeFile(join(process.env.DSH_HOME, "skills-manager/repositories.json"), JSON.stringify(beforeState), "utf8");

    // 1. /catalog/check-updates 必须保持只读，不自动补写版本号
    const firstCheck = await post("/catalog/check-updates", { id: "clawhub:acme/hub-mark-route" });
    assert.equal(firstCheck.status, 200);
    assert.equal(firstCheck.data.items.length, 1);
    assert.equal(firstCheck.data.items[0].status, "unknown");
    assert.equal(firstCheck.data.items[0].currentVersion, null);
    assert.equal((await stored()).catalogInstalls.find(r => typeof r !== "string" && r.id === "clawhub:acme/hub-mark-route").version, undefined, "检查更新必须保持只读");

    // 2. 预览 1.0.0：文件内容一致且有基线 => canMarkCurrent = true
    const preview = await post("/catalog/preview-update", { id: "clawhub:acme/hub-mark-route", name: "hub-mark-route", root: "dsh", version: "1.0.0" });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.hasBaseline, true);
    assert.equal(preview.data.canMarkCurrent, true);
    assert.equal(preview.data.localModified, false);
    assert.deepEqual(preview.data.changes, []);

    // 3. 尝试伪造版本号为 2.0.0（字节与本地不一致）必须精确返回 400 + error.catalog.stalePreview 且不改盘不建备份
    const backupRoot = join(process.env.DSH_HOME, "skills-manager", "repository-backups");
    const listBackups = async () => {
      try { return (await fileSystem.readdir(backupRoot)).sort(); }
      catch { return []; }
    };
    const backupsBefore = await listBackups();
    const forged = await post("/catalog/confirm-version", { id: "clawhub:acme/hub-mark-route", name: "hub-mark-route", root: "dsh", version: "2.0.0", token: preview.data.token });
    assert.equal(forged.status, 400, "伪造与远端字节不符的版本号必须返回 400");
    assert.equal(forged.code, "error.catalog.stalePreview");
    assert.equal((await stored()).catalogInstalls.find(r => typeof r !== "string" && r.id === "clawhub:acme/hub-mark-route").version, undefined, "拒绝伪造后磁盘 version 仍为空");
    assert.deepEqual(await listBackups(), backupsBefore, "拒绝伪造不得创建备份目录");

    // 3b. 路由级 stale-token：预览后本地修改文件，confirm-version 必须返回 400 + error.catalog.stalePreview 且不改 repositories.json / 不建备份
    const markSkillFile = join(process.env.DSH_HOME, "skills", "hub-mark-route", "SKILL.md");
    const repoStatePath = join(process.env.DSH_HOME, "skills-manager/repositories.json");
    const repoStateBeforeStale = await readFile(repoStatePath, "utf8");
    await writeFile(markSkillFile, v1 + "\nconcurrent edit\n", "utf8");
    const staleRoute = await post("/catalog/confirm-version", { id: "clawhub:acme/hub-mark-route", name: "hub-mark-route", root: "dsh", version: "1.0.0", token: preview.data.token });
    assert.equal(staleRoute.status, 400, "本地并发修改后 confirm-version 必须返回 400");
    assert.equal(staleRoute.code, "error.catalog.stalePreview");
    assert.equal(await readFile(repoStatePath, "utf8"), repoStateBeforeStale, "stale-token 拒绝后 repositories.json 必须未变");
    assert.deepEqual(await listBackups(), backupsBefore, "stale-token 拒绝不得创建备份目录");
    await writeFile(markSkillFile, v1, "utf8");

    // 4. 非法 id 与非法版本号返回 400
    assert.equal((await post("/catalog/confirm-version", { id: "skillsh:a/b", name: "hub-mark-route", root: "dsh", version: "1.0.0", token: preview.data.token })).status, 400);
    assert.equal((await post("/catalog/confirm-version", { id: "clawhub:acme/hub-mark-route", name: "hub-mark-route", root: "dsh", version: "../bad", token: preview.data.token })).status, 400);

    // 5. 合法确认 1.0.0：写回 version，不建备份，后续 check-updates 变 current
    const confirmed = await post("/catalog/confirm-version", { id: "clawhub:acme/hub-mark-route", name: "hub-mark-route", root: "dsh", version: "1.0.0", token: preview.data.token });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.data.version, "1.0.0");
    assert.equal(confirmed.data.canRollback, false);
    const afterCheck = await post("/catalog/check-updates", { id: "clawhub:acme/hub-mark-route" });
    assert.equal(afterCheck.data.items[0].status, "current");
    assert.equal(afterCheck.data.items[0].currentVersion, "1.0.0");

    // 6. attachSources 在 /state 与 /workspace-skills 挂载 catalogSource 且不污染 installSource
    const globalState = (await (await nativeFetch(base + "/state")).json()).data;
    const dshSkill = globalState.roots.find(r => r.key === "dsh")?.skills.find(s => s.name === "hub-mark-route");
    assert.equal(dshSkill?.installSource, null, "ClawHub 技能不得写入 Git installSource");
    assert.equal(dshSkill?.catalogSource?.id, "clawhub:acme/hub-mark-route");
    assert.equal(dshSkill?.catalogSource?.root, "dsh");
    assert.equal(dshSkill?.catalogSource?.version, "1.0.0");
    assert.equal(dshSkill?.catalogSource?.canRollback, false);

    // 在其他目录（agents）创建同名技能，不得误挂 dsh 的 catalogSource
    const otherSameDir = join(process.env.DSH_AGENTS_HOME, "skills", "hub-mark-route");
    await mkdir(otherSameDir, { recursive: true });
    await writeFile(join(otherSameDir, "SKILL.md"), v1, "utf8");
    const stateWithOther = (await (await nativeFetch(base + "/state")).json()).data;
    const agentsSkill = stateWithOther.roots.find(r => r.key === "agents")?.skills.find(s => s.name === "hub-mark-route");
    assert.equal(agentsSkill?.catalogSource, null, "其他目录同名技能不得误挂 catalogSource");

    // 工作区安装副本只在 /workspace-skills 挂 catalogSource
    const projV1 = "---\nname: hub-proj-demo\ndescription: p1\n---\n\nproj\n";
    clawhubSkills.set("acme/hub-proj-demo", { latest: "1.0.0", versions: { "1.0.0": projV1 } });
    assert.equal((await post("/catalog/install", { catalog: "clawhub", owner: "acme", slug: "hub-proj-demo", workspace: workspace })).status, 200);
    const wsSnap = await post("/workspace-skills", { workspace });
    assert.equal(wsSnap.status, 200);
    const projSkill = wsSnap.data.roots.find(r => r.kind === "project-dsh")?.skills.find(s => s.name === "hub-proj-demo");
    assert.equal(projSkill?.installSource, null);
    assert.equal(projSkill?.catalogSource?.id, "clawhub:acme/hub-proj-demo");
    assert.equal(projSkill?.catalogSource?.workspace, workspace);

    // 清理
    await rm(join(process.env.DSH_HOME, "skills", "hub-mark-route"), { recursive: true, force: true });
    await rm(otherSameDir, { recursive: true, force: true });
    await rm(join(workspace, ".dsh", "skills", "hub-proj-demo"), { recursive: true, force: true });
  });
} finally {
  globalThis.fetch = nativeFetch;
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(sandbox, { recursive: true, force: true });
}
