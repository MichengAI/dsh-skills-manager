// 使用可控下载和隔离磁盘验证目录身份与仓库状态的并发一致性。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { strToU8 } from "fflate";

const sandbox = await mkdtemp(join(process.env.TMPDIR || tmpdir(), "dssm-catalog-state-"));
process.env.DSH_HOME = join(sandbox, "home");
process.env.DSH_AGENTS_HOME = join(sandbox, "agents");
process.env.HOME = process.env.USERPROFILE = join(sandbox, "user");
process.env.DSH_SKILLS_MANAGER_SKIP_PROBE = "1";
const { createRepositoryManager } = await import("../lib/repositories.js");
const { readManagerState } = await import("../lib/core.js");
const initialPolicy = (await readManagerState()).state;
const statePath = join(process.env.DSH_HOME, "skills-manager/repositories.json");
const stored = async () => JSON.parse(await readFile(statePath, "utf8"));
const document = strToU8("---\nname: actual-name\ndescription: 测试技能\n---\n正文\n");
const repoDocument = "---\nname: actual-name\ndescription: 测试技能\n---\n正文\n";
const writeTree = async (destinationDir, tree) => {
  for (const [relative, body] of Object.entries(tree)) {
    const target = join(destinationDir, relative);
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(target, body, "utf8");
  }
};
// 检出桩：写出一棵技能目录树，替代真实 Git 与网络。
const gitFetchFor = (tree) => async (_repo, destinationDir) => { await writeTree(destinationDir, tree); return { commit: "9".repeat(40) }; };

try {
  await test("仓库下载不阻塞身份写入，刷新提交不覆盖并发身份", async () => {
    let release, start;
    const started = new Promise(resolve => { start = resolve; });
    const manager = createRepositoryManager({ gitFetch: async (_repo, destinationDir) => {
      start();
      await new Promise(resolve => { release = resolve; });
      await writeTree(destinationDir, { "actual-name/SKILL.md": repoDocument });
      return { commit: "9".repeat(40) };
    } });
    const repo = await manager.add({ url: "owner/concurrency" });
    const refreshing = manager.refresh({ id: repo.id });
    await started;
    let timeout;
    try {
      await Promise.race([
        manager.rememberCatalogInstall("skillsh:owner/skills/concurrent", "actual-name", { root: "dsh" }),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("下载期间身份写入被阻塞")), 1000); }),
      ]);
    } finally { clearTimeout(timeout); release(); await refreshing; }
    const data = await stored();
    assert.equal(data.catalogInstalls?.length, 1, "刷新不得丢掉刚写入的目录身份");
    assert.equal(data.repositories.find(row => row.id === repo.id).skills.length, 1, "身份写入不得覆盖仓库扫描");
  });
  await test("目录身份按项目和用户根保存独立副本，不借用其他根的同名技能", async () => {
    const workspace = join(sandbox, "project");
    await mkdir(join(workspace, ".git"), { recursive: true });
    const projectSkill = join(workspace, ".dsh/skills/actual-name");
    const userSkill = join(process.env.DSH_HOME, "skills/actual-name");
    await mkdir(projectSkill, { recursive: true });
    await writeFile(join(projectSkill, "SKILL.md"), document);
    const manager = createRepositoryManager({ registeredWorkspaces: () => [workspace] });
    const id = "skillsh:owner/skills/position";
    await manager.rememberCatalogInstall(id, "actual-name", { workspace });
    assert.ok((await manager.list()).catalogInstalls.includes(id), "项目安装刷新后仍显示已安装");
    await mkdir(userSkill, { recursive: true });
    await writeFile(join(userSkill, "SKILL.md"), document);
    await manager.rememberCatalogInstall(id, "actual-name", { root: "dsh" });
    assert.equal((await stored()).catalogInstalls.filter(row => row.id === id).length, 2, "同一目录条目的两份副本都应保留");
    const copies = (await manager.list()).catalogCopies.filter(copy => copy.id === id);
    assert.deepEqual(copies.map(copy => copy.installedWorkspace ? "project" : copy.installedRoot).sort(), ["dsh", "project"], "列表返回每个安装位置，不只返回一个已安装标记");
    await manager.forgetCatalogInstall({ id, name: "actual-name", root: "dsh" });
    assert.ok((await manager.list()).catalogInstalls.includes(id), "移除用户身份不得影响项目副本");
    await rm(projectSkill, { recursive: true });
    assert.ok(!(await manager.list()).catalogInstalls.includes(id), "项目不存在时不能借用户根同名文件点亮");
    await rm(userSkill, { recursive: true });
  });
  await test("显式旧身份清理只移除该 ID 的无位置记录，保留副本与回收记录", async () => {
    const manager = createRepositoryManager();
    const id = "clawhub:owner/legacy";
    const data = await stored();
    const preserved = [
      { id, name: "actual-name", root: "dsh" },
      { id, name: "actual-name", root: "agents" },
      { id, name: "actual-name", trashId: "1-00000000-0000-4000-8000-000000000000" },
      "clawhub:owner/other",
    ];
    data.catalogInstalls = [id, { id, name: "actual-name" }, ...preserved];
    await writeFile(statePath, JSON.stringify(data), "utf8");
    await manager.forgetCatalogInstall({ name: "actual-name", root: "dsh" });
    assert.ok((await stored()).catalogInstalls.includes(id), "普通副本清理不猜测旧记录的位置");
    await manager.forgetCatalogInstall({ legacyId: id });
    assert.deepEqual((await stored()).catalogInstalls, preserved.slice(1), "仅清理明确 ID 的无位置旧记录");
    await assert.rejects(manager.forgetCatalogInstall({ legacyId: "" }), /清理/);
    assert.deepEqual((await stored()).catalogInstalls, preserved.slice(1), "无效 ID 不改写状态");
  });
  await test("仓库卸载保留目录回收身份，但不认领后来创建的同名替代品", async () => {
    const manager = createRepositoryManager({ gitFetch: gitFetchFor({ "actual-name/SKILL.md": repoDocument }) });
    const repo = await manager.add({ url: "owner/sibling" });
    await manager.refresh({ id: repo.id });
    await manager.install({ id: repo.id, path: "actual-name" });
    const id = "clawhub:owner/sibling";
    await manager.rememberCatalogInstall(id, "actual-name", { root: "dsh" });
    const deleted = await manager.uninstall({ id: repo.id, path: "actual-name", root: "dsh" });
    const userSkill = join(process.env.DSH_HOME, "skills/actual-name");
    await mkdir(userSkill, { recursive: true });
    await writeFile(join(userSkill, "SKILL.md"), document);
    assert.ok(!(await manager.list()).catalogInstalls.includes(id), "回收身份不能认领同位置的替代品");
    await rm(userSkill, { recursive: true });
    await manager.restoreTrash(deleted.id);
    assert.ok((await manager.list()).catalogInstalls.includes(id), "显式恢复后应重新关联目录身份");
  });
  await test("删除重建订阅后，旧下载结果不能覆盖新订阅", async () => {
    let start, release;
    const started = new Promise(resolve => { start = resolve; });
    const manager = createRepositoryManager({ gitFetch: async (_repo, destinationDir) => {
      start(); await new Promise(resolve => { release = resolve; });
      await writeTree(destinationDir, { "actual-name/SKILL.md": repoDocument });
      return { commit: "9".repeat(40) };
    } });
    const original = await manager.add({ url: "owner/recreated" });
    const refreshing = manager.refresh({ id: original.id });
    await started;
    try {
      await manager.remove({ id: original.id });
      const recreated = await manager.add({ url: "owner/recreated" });
      assert.equal(recreated.id, original.id);
    } finally { release(); await refreshing; }
    assert.equal((await stored()).repositories.find(repo => repo.id === original.id).commit, null, "旧刷新不属于新建的订阅生命周期");
  });
  await test("超过 16 MiB 的来源状态仍可缩小清理，但不能继续增大", async () => {
    const manager = createRepositoryManager();
    const id = `clawhub:owner/${"a".repeat(120)}`;
    const records = Array.from({ length: 160000 }, (_, index) => `clawhub:owner/p${String(index).padStart(6, "0")}${"b".repeat(100)}`);
    records.push(id);
    await mkdir(join(process.env.DSH_HOME, "skills-manager"), { recursive: true });
    await writeFile(statePath, JSON.stringify({ version: 1, repositories: [], installs: [], catalogInstalls: records }, null, 2), "utf8");
    assert.ok((await import("node:fs")).statSync(statePath).size > 16 << 20, "夹具必须真正超过 16 MiB");
    await manager.forgetCatalogInstall({ legacyId: id });
    const after = await stored();
    assert.equal(after.catalogInstalls.includes(id), false, "超限后仍必须能删除旧身份");
    assert.ok(after.catalogInstalls.length > 100000, "缩小清理不能截断其余身份");
    await assert.rejects(manager.rememberCatalogInstall("clawhub:owner/new-over-limit", "actual-name", { root: "dsh" }), error => error.code === "error.repo.capacity");
  });
  await test("已有定位副本时，同 ID 的旧记录不再标成位置未知", async () => {
    const name = "actual-name";
    const skill = join(process.env.DSH_HOME, "skills", name);
    await mkdir(skill, { recursive: true });
    await writeFile(join(skill, "SKILL.md"), document);
    const id = "clawhub:owner/both";
    await mkdir(join(process.env.DSH_HOME, "skills-manager"), { recursive: true });
    const data = await stored().catch(() => ({ version: 1, repositories: [], installs: [], catalogInstalls: [] }));
    data.catalogInstalls = [id, { id, name, root: "dsh" }];
    await writeFile(statePath, JSON.stringify(data), "utf8");
    const listed = await createRepositoryManager().list();
    assert.ok(listed.catalogInstalls.includes(id), "已定位副本仍显示已安装");
    assert.equal(listed.catalogUnknownIds.includes(id), false, "同一 ID 不能同时显示位置未知");
  });
  await test("仓库安装确认写入失败要留下警告，不能静默返回", async () => {
    const manager = createRepositoryManager({ gitFetch: gitFetchFor({ "pending-warning/SKILL.md": "---\nname: pending-warning\ndescription: 测试技能\n---\n正文\n" }) });
    const repo = await manager.add({ url: "owner/pending-warning" });
    await manager.refresh({ id: repo.id });
    await manager.install({ id: repo.id, path: "pending-warning" });
    const data = await stored();
    const record = data.installs.find(item => item.name === "pending-warning");
    record.complete = false;
    await writeFile(statePath, JSON.stringify(data), "utf8");
    const nodeFs = await import("node:fs");
    const originalRename = nodeFs.promises.rename;
    nodeFs.promises.rename = async (from, to) => {
      if (String(to).endsWith("repositories.json")) throw new Error("模拟仓库安装确认写入失败");
      return originalRename(from, to);
    };
    try {
      const listed = await manager.list();
      assert.ok(listed.catalogWarnings.some(item => item.code === "error.repo.installState"), "确认写回失败必须可见");
    } finally { nodeFs.promises.rename = originalRename; }
    assert.equal((await stored()).installs.find(item => item.id === record.id).complete, false, "写入失败不得假装已确认");
  });
  await test("普通来源查询不补写未确认目录副本的启用策略", async () => {
    const name = "metadata-no-enable";
    const content = `---\nname: ${name}\ndescription: 测试技能\n---\n正文\n`;
    const skill = join(process.env.DSH_HOME, "skills", name);
    await mkdir(skill, { recursive: true });
    await writeFile(join(skill, "SKILL.md"), content, "utf8");
    await mkdir(join(process.env.DSH_HOME, "skills-manager"), { recursive: true });
    await writeFile(statePath, JSON.stringify({ version: 1, repositories: [], installs: [], catalogInstalls: [] }), "utf8");
    const policyPath = join(process.env.DSH_HOME, "skills-manager/state.json");
    const policyBefore = JSON.stringify(initialPolicy);
    await writeFile(policyPath, policyBefore, "utf8");
    assert.equal((await readManagerState()).writable, true, "前置策略必须合法，不能靠失败关闭掩盖误写");
    const data = await stored();
    data.catalogInstalls.push({ id: "skillsh:owner/skills/metadata", name, root: "dsh", complete: false, files: [{ path: "SKILL.md", hash: createHash("sha256").update(content).digest("hex") }] });
    await writeFile(statePath, JSON.stringify(data), "utf8");
    const manager = createRepositoryManager();
    await manager.sources();
    assert.equal(await readFile(policyPath, "utf8"), policyBefore, "来源元数据读取不得改写任何启用策略");
  });
  await test("ClawHub 版本持久化、预览、更新（含本地修改保护）与回滚闭环", async () => {
    const manager = createRepositoryManager();
    const id = "clawhub:acme/demo-hub";
    const name = "demo-hub";
    const v1 = "---\nname: demo-hub\ndescription: v1 desc\n---\n\nBody v1.\n";
    const v2 = "---\nname: demo-hub\ndescription: v2 desc\n---\n\nBody v2.\n";
    const pack = (md, version) => ({
      name,
      ...(version ? { version } : {}),
      entries: [{ path: "SKILL.md", data: Buffer.from(md, "utf8").toString("base64") }],
    });
    const skillDir = join(process.env.DSH_HOME, "skills", name);
    await manager.installCatalog(id, pack(v1, "1.0.0"), { root: "dsh" });

    let listed = (await manager.list()).catalogCopies.find(c => c.id === id && c.installedRoot === "dsh");
    assert.equal(listed?.version, "1.0.0", "安装后必须持久化并透出版本号");
    assert.equal(listed?.canRollback, false, "首次安装尚无上一版备份");
    assert.equal(listed?.localModified, false, "刚安装完不得误标本地修改");

    // 预览 v2 更新
    const preview = await manager.previewCatalogUpdate({ id, name, root: "dsh" }, pack(v2, "2.0.0"));
    assert.equal(preview.localModified, false);
    assert.equal(preview.fromVersion, "1.0.0");
    assert.equal(preview.toVersion, "2.0.0");
    assert.deepEqual(preview.changes, [{ path: "SKILL.md", kind: "modified" }]);
    assert.ok(typeof preview.token === "string" && preview.token.length > 0);

    // 执行更新
    const updated = await manager.updateCatalog({ id, name, root: "dsh", token: preview.token }, pack(v2, "2.0.0"));
    assert.equal(updated.version, "2.0.0");
    assert.equal(await readFile(join(skillDir, "SKILL.md"), "utf8"), v2);

    listed = (await manager.list()).catalogCopies.find(c => c.id === id && c.installedRoot === "dsh");
    assert.equal(listed?.version, "2.0.0");
    assert.equal(listed?.canRollback, true, "更新后必须支持恢复上一版");

    // 模拟本地修改：未传 overwrite 必须拒绝
    const edited = v2 + "\n用户本地修改\n";
    await writeFile(join(skillDir, "SKILL.md"), edited, "utf8");
    const v3 = "---\nname: demo-hub\ndescription: v3 desc\n---\n\nBody v3.\n";
    const modPreview = await manager.previewCatalogUpdate({ id, name, root: "dsh" }, pack(v3, "3.0.0"));
    assert.equal(modPreview.localModified, true, "磁盘被改后必须标出 localModified");
    await assert.rejects(
      manager.updateCatalog({ id, name, root: "dsh", token: modPreview.token }, pack(v3, "3.0.0")),
      err => err.code === "error.repo.modified",
      "存在本地修改且未确认覆盖时必须拒绝更新",
    );
    assert.equal(await readFile(join(skillDir, "SKILL.md"), "utf8"), edited, "拒绝后本地文件必须保持原样");

    // token 过期保护
    await assert.rejects(
      manager.updateCatalog({ id, name, root: "dsh", token: "stale-token", overwrite: true }, pack(v3, "3.0.0")),
      /重新预览/,
    );

    // 确认覆盖更新到 v3
    await manager.updateCatalog({ id, name, root: "dsh", token: modPreview.token, overwrite: true }, pack(v3, "3.0.0"));
    assert.equal(await readFile(join(skillDir, "SKILL.md"), "utf8"), v3);

    // 改名技能必须拒绝更新
    await assert.rejects(
      manager.previewCatalogUpdate({ id, name, root: "dsh" }, {
        name: "renamed-hub",
        version: "4.0.0",
        entries: [{ path: "SKILL.md", data: Buffer.from("---\nname: renamed-hub\ndescription: x\n---\n\nx\n", "utf8").toString("base64") }],
      }),
      /改名/,
    );

    // 预览并回滚到上一版（刚才被备份的 edited 版本，version 为 2.0.0）
    const rbPreview = await manager.previewCatalogUpdate({ id, name, root: "dsh", rollback: true });
    assert.equal(rbPreview.toVersion, "2.0.0");
    assert.equal(rbPreview.rollback, true);
    await manager.rollbackCatalog({ id, name, root: "dsh", token: rbPreview.token });
    assert.equal(await readFile(join(skillDir, "SKILL.md"), "utf8"), edited, "回滚必须完整恢复上一版内容（含当时本地修改）");
    listed = (await manager.list()).catalogCopies.find(c => c.id === id && c.installedRoot === "dsh");
    assert.equal(listed?.version, "2.0.0");

    // 清理
    await rm(skillDir, { recursive: true, force: true });
  });
  await test("ClawHub 历史记录无 files 基线时强制要求确认，非法的 backup 字段会被状态校验拒绝", async () => {
    const manager = createRepositoryManager();
    const id = "clawhub:acme/legacy-hub";
    const name = "legacy-hub";
    const dir = join(process.env.DSH_HOME, "skills", name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "SKILL.md"), "---\nname: legacy-hub\ndescription: old\n---\n\nold\n", "utf8");
    const data = await stored();
    data.catalogInstalls = (data.catalogInstalls || []).filter(r => typeof r === "string" || r.id !== id);
    data.catalogInstalls.push({ id, name, root: "dsh", complete: true });
    await writeFile(statePath, JSON.stringify(data), "utf8");

    const preview = await manager.previewCatalogUpdate({ id, name, root: "dsh" }, {
      name,
      version: "1.1.0",
      entries: [{ path: "SKILL.md", data: Buffer.from("---\nname: legacy-hub\ndescription: new\n---\n\nnew\n", "utf8").toString("base64") }],
    });
    assert.equal(preview.localModified, true, "无 files 基线的历史记录必须保守视为可能已修改");
    assert.equal(preview.fromVersion, null);

    // 注入非法 version 或 backup.key 时状态读取应拒绝
    const badData = await stored();
    badData.catalogInstalls.push({ id: "clawhub:acme/bad-ver", name: "bad-ver", root: "dsh", version: "../bad" });
    await writeFile(statePath, JSON.stringify(badData), "utf8");
    await assert.rejects(manager.list(), err => err.code === "error.repo.state");

    const badBackupData = await stored();
    badBackupData.catalogInstalls = badBackupData.catalogInstalls.filter(r => typeof r === "string" || r.id !== "clawhub:acme/bad-ver");
    badBackupData.catalogInstalls.push({
      id: "clawhub:acme/bad-bak",
      name: "bad-bak",
      root: "dsh",
      backup: { key: "../bad-key", fingerprint: "0".repeat(64), files: [{ path: "SKILL.md", hash: "0".repeat(64) }] },
    });
    await writeFile(statePath, JSON.stringify(badBackupData), "utf8");
    await assert.rejects(manager.list(), err => err.code === "error.repo.state");

    const hyphenBackupData = structuredClone(data);
    hyphenBackupData.catalogInstalls.push({
      id: "clawhub:acme/hyphen-bak",
      name: "hyphen-bak",
      root: "dsh",
      backup: { key: "-".repeat(36), fingerprint: "0".repeat(64), files: [{ path: "SKILL.md", hash: "0".repeat(64) }] },
    });
    await writeFile(statePath, JSON.stringify(hyphenBackupData), "utf8");
    await assert.rejects(manager.list(), err => err.code === "error.repo.state");

    // 还原并清理
    await writeFile(statePath, JSON.stringify(data), "utf8");
    await rm(dir, { recursive: true, force: true });
  });
  await test("ClawHub 无版本号但有 files 基线且内容一致时可仅标记版本，不建备份且保留 canRollback", async () => {
    const manager = createRepositoryManager();
    const id = "clawhub:acme/mark-current";
    const name = "mark-current";
    const v1 = "---\nname: mark-current\ndescription: v1 desc\n---\n\nSame body.\n";
    const pack = (md, version) => ({
      name,
      ...(version ? { version } : {}),
      entries: [{ path: "SKILL.md", data: Buffer.from(md, "utf8").toString("base64") }],
    });
    const skillDir = join(process.env.DSH_HOME, "skills", name);
    const backupRoot = join(process.env.DSH_HOME, "skills-manager", "repository-backups");
    const listBackups = async () => {
      try {
        const { readdir } = await import("node:fs/promises");
        return (await readdir(backupRoot)).sort();
      } catch { return []; }
    };
    await manager.installCatalog(id, pack(v1), { root: "dsh" });
    const backupsBefore = await listBackups();

    // 预览：无 version + 有 files 基线 + 未改动 + 与目标包一致 => canMarkCurrent = true
    const preview = await manager.previewCatalogUpdate({ id, name, root: "dsh" }, pack(v1, "1.0.0"));
    assert.equal(preview.fromVersion, null);
    assert.equal(preview.toVersion, "1.0.0");
    assert.equal(preview.hasBaseline, true);
    assert.equal(preview.localModified, false);
    assert.deepEqual(preview.changes, []);
    assert.equal(preview.canMarkCurrent, true);

    // 并发/过期 token 必须拒绝并返回专用错误码
    await assert.rejects(
      manager.confirmCatalogVersion({ id, name, root: "dsh", token: "stale-token" }, pack(v1, "1.0.0")),
      err => err.code === "error.catalog.stalePreview",
    );

    // 目标内容不一致（changes.length > 0）必须拒绝并返回专用错误码
    const v2 = "---\nname: mark-current\ndescription: v2 desc\n---\n\nChanged body.\n";
    await assert.rejects(
      manager.confirmCatalogVersion({ id, name, root: "dsh", token: preview.token }, pack(v2, "1.0.0")),
      err => err.code === "error.catalog.stalePreview",
    );
    const v2Preview = await manager.previewCatalogUpdate({ id, name, root: "dsh" }, pack(v2, "1.0.0"));
    assert.equal(v2Preview.canMarkCurrent, false);
    await assert.rejects(
      manager.confirmCatalogVersion({ id, name, root: "dsh", token: v2Preview.token }, pack(v2, "1.0.0")),
      err => err.code === "error.catalog.markMismatch",
    );

    // 执行标记：不修改文件、不创建备份、仅写回 version、保持 canRollback = false
    const confirmed = await manager.confirmCatalogVersion({ id, name, root: "dsh", token: preview.token }, pack(v1, "1.0.0"));
    assert.equal(confirmed.version, "1.0.0");
    assert.equal(confirmed.canRollback, false);
    assert.equal(await readFile(join(skillDir, "SKILL.md"), "utf8"), v1);
    assert.deepEqual(await listBackups(), backupsBefore, "仅标记版本不得创建备份目录");
    const listed = (await manager.list()).catalogCopies.find(c => c.id === id && c.installedRoot === "dsh");
    assert.equal(listed?.version, "1.0.0");
    assert.equal(listed?.canRollback, false, "原无备份时标记后 canRollback 仍必须为 false");

    // 已有版本号的副本不得再次通过 confirmCatalogVersion 覆写
    const alreadyVerPreview = await manager.previewCatalogUpdate({ id, name, root: "dsh" }, pack(v1, "1.0.9"));
    assert.equal(alreadyVerPreview.canMarkCurrent, false);
    await assert.rejects(
      manager.confirmCatalogVersion({ id, name, root: "dsh", token: alreadyVerPreview.token }, pack(v1, "1.0.9")),
      err => err.code === "error.catalog.markInvalid",
    );

    // 已有 backup 的无版本号记录：标记后保留 canRollback = true
    const dataWithBackup = await stored();
    const rec = dataWithBackup.catalogInstalls.find(r => typeof r !== "string" && r.id === id);
    const fakeBackupKey = "11111111-1111-4111-8111-111111111111";
    rec.backup = { key: fakeBackupKey, fingerprint: "0".repeat(64), files: [{ path: "SKILL.md", hash: "0".repeat(64) }] };
    delete rec.version;
    await writeFile(statePath, JSON.stringify(dataWithBackup), "utf8");
    const pWithBackup = await manager.previewCatalogUpdate({ id, name, root: "dsh" }, pack(v1, "1.0.1"));
    assert.equal(pWithBackup.canMarkCurrent, true);
    const cWithBackup = await manager.confirmCatalogVersion({ id, name, root: "dsh", token: pWithBackup.token }, pack(v1, "1.0.1"));
    assert.equal(cWithBackup.canRollback, true);
    const afterBackupRec = (await stored()).catalogInstalls.find(r => typeof r !== "string" && r.id === id);
    assert.equal(afterBackupRec.backup?.key, fakeBackupKey, "仅标记版本不得改动已有 backup");

    // 磁盘并发修改后必须拒绝标记
    await writeFile(statePath, JSON.stringify(await stored().then(d => {
      const target = d.catalogInstalls.find(r => typeof r !== "string" && r.id === id);
      delete target.version;
      delete target.backup;
      return d;
    })), "utf8");
    const pBeforeEdit = await manager.previewCatalogUpdate({ id, name, root: "dsh" }, pack(v1, "1.0.2"));
    assert.equal(pBeforeEdit.canMarkCurrent, true);
    await writeFile(join(skillDir, "SKILL.md"), v1 + "\nlocal edit\n", "utf8");
    const pAfterEdit = await manager.previewCatalogUpdate({ id, name, root: "dsh" }, pack(v1, "1.0.2"));
    assert.equal(pAfterEdit.localModified, true);
    assert.equal(pAfterEdit.canMarkCurrent, false);
    await assert.rejects(
      manager.confirmCatalogVersion({ id, name, root: "dsh", token: pBeforeEdit.token }, pack(v1, "1.0.2")),
      err => err.code === "error.catalog.stalePreview",
    );
    await assert.rejects(
      manager.confirmCatalogVersion({ id, name, root: "dsh", token: pAfterEdit.token }, pack(v1, "1.0.2")),
      err => err.code === "error.catalog.localModified",
    );

    // 无 files 基线的历史记录必须拒绝标记并返回 error.catalog.noBaseline
    const noBaseId = "clawhub:acme/no-baseline";
    const noBaseName = "no-baseline";
    const noBaseDir = join(process.env.DSH_HOME, "skills", noBaseName);
    await mkdir(noBaseDir, { recursive: true });
    const noBaseDoc = "---\nname: no-baseline\ndescription: d\n---\n\nb\n";
    await writeFile(join(noBaseDir, "SKILL.md"), noBaseDoc, "utf8");
    const noBaseData = await stored();
    noBaseData.catalogInstalls.push({ id: noBaseId, name: noBaseName, root: "dsh", complete: true });
    await writeFile(statePath, JSON.stringify(noBaseData), "utf8");
    const noBasePreview = await manager.previewCatalogUpdate(
      { id: noBaseId, name: noBaseName, root: "dsh" },
      { name: noBaseName, version: "1.0.0", entries: [{ path: "SKILL.md", data: Buffer.from(noBaseDoc, "utf8").toString("base64") }] },
    );
    assert.equal(noBasePreview.hasBaseline, false);
    assert.equal(noBasePreview.canMarkCurrent, false);
    await assert.rejects(
      manager.confirmCatalogVersion(
        { id: noBaseId, name: noBaseName, root: "dsh", token: noBasePreview.token },
        { name: noBaseName, version: "1.0.0", entries: [{ path: "SKILL.md", data: Buffer.from(noBaseDoc, "utf8").toString("base64") }] },
      ),
      err => err.code === "error.catalog.noBaseline",
    );

    // catalogSources 严格排除 skillsh、重复同键、回收站、complete: false 与未登记工作区记录
    const csFixtureDirs = [];
    const makeSkillDir = async (relRoot, skillName) => {
      const target = join(relRoot, skillName);
      await mkdir(target, { recursive: true });
      await writeFile(join(target, "SKILL.md"), `---\nname: ${skillName}\ndescription: d\n---\n\nb\n`, "utf8");
      csFixtureDirs.push(target);
    };
    const dshSkillsDir = join(process.env.DSH_HOME, "skills");
    const unregWs = join(sandbox, "unregistered-ws");
    await mkdir(join(unregWs, ".git"), { recursive: true });
    await makeSkillDir(dshSkillsDir, "cs-skillsh");
    await makeSkillDir(dshSkillsDir, "cs-dup");
    await makeSkillDir(dshSkillsDir, "cs-trash");
    await makeSkillDir(dshSkillsDir, "cs-incomplete");
    await makeSkillDir(join(unregWs, ".dsh", "skills"), "cs-unreg");
    const prevState = await stored();
    const csData = structuredClone(prevState);
    const validHash = createHash("sha256").update("x").digest("hex");
    csData.catalogInstalls.push(
      { id: "skillsh:acme/cs-skillsh", name: "cs-skillsh", root: "dsh", complete: true },
      { id: "clawhub:acme/cs-dup-a", name: "cs-dup", root: "dsh", complete: true },
      { id: "clawhub:acme/cs-dup-b", name: "cs-dup", root: "dsh", complete: true },
      { id: "clawhub:acme/cs-trash", name: "cs-trash", root: "dsh", complete: true, trashId: "1-00000000-0000-4000-8000-000000000000" },
      { id: "clawhub:acme/cs-incomplete", name: "cs-incomplete", root: "dsh", complete: false, files: [{ path: "SKILL.md", hash: validHash }] },
      { id: "clawhub:acme/cs-unreg", name: "cs-unreg", root: "dsh", workspace: unregWs, complete: true },
    );
    await writeFile(statePath, JSON.stringify(csData), "utf8");
    const cs = await manager.catalogSources();
    const gs = await manager.sources();
    const csValues = Object.values(cs);
    assert.ok(csValues.some(item => item.id === id && item.name === name && item.root === "dsh"), "catalogSources 应包含有效 ClawHub 副本");
    assert.equal(Object.values(gs).some(item => item.id === id), false, "Git sources() 不得包含 ClawHub 记录");
    for (const excludedName of ["cs-skillsh", "cs-dup", "cs-trash", "cs-incomplete", "cs-unreg"]) {
      assert.equal(csValues.some(item => item.name === excludedName), false, `catalogSources 必须排除 ${excludedName}`);
    }
    assert.equal(csValues.some(item => item.id.startsWith("skillsh:")), false, "catalogSources 不得包含非 ClawHub 目录记录");

    await writeFile(statePath, JSON.stringify(prevState), "utf8");
    for (const d of csFixtureDirs) await rm(d, { recursive: true, force: true });
    await rm(unregWs, { recursive: true, force: true });
    await rm(skillDir, { recursive: true, force: true });
    await rm(noBaseDir, { recursive: true, force: true });
  });
} finally { await rm(sandbox, { recursive: true, force: true }); }
