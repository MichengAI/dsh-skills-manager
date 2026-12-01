// 放开用户级目录、目录选择器与本地导入的合法软链（Issue #104），同时守住断链/循环/项目逃逸/条目删改保护。
import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8 } from "fflate";

const sandbox = await fs.mkdtemp(join(await fs.realpath(tmpdir()), "dssm-symlink-relax-"));
const dirLinkType = process.platform === "win32" ? "junction" : "dir";
const fileLinkType = process.platform === "win32" ? "file" : undefined;

const realHome = join(sandbox, "real-home");
const linkedDshTarget = join(sandbox, "drive-d", "user", ".dsh");
const linkedAgentsTarget = join(sandbox, "drive-d", "user", ".agents");
const linkedDshPath = join(realHome, ".dsh");
const linkedAgentsPath = join(realHome, ".agents");

await fs.mkdir(realHome, { recursive: true });
await fs.mkdir(linkedDshTarget, { recursive: true });
await fs.mkdir(linkedAgentsTarget, { recursive: true });
await fs.symlink(linkedDshTarget, linkedDshPath, dirLinkType);
await fs.symlink(linkedAgentsTarget, linkedAgentsPath, dirLinkType);

const savedEnv = {
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
  DSH_HOME: process.env.DSH_HOME,
  DSH_AGENTS_HOME: process.env.DSH_AGENTS_HOME,
};

process.env.HOME = realHome;
process.env.USERPROFILE = realHome;
process.env.DSH_HOME = linkedDshPath;
process.env.DSH_AGENTS_HOME = linkedAgentsPath;

const core = await import("../lib/core.js");
const { createRepositoryManager } = await import("../lib/repositories.js");
const { readSkillTree } = await import("../lib/repository-updates.js");

const doc = (name, extra = "") =>
  `---\nname: ${name}\ndescription: ${name} desc\n---\n${extra || `body of ${name}`}\n`;

async function tryFileLink(target, link) {
  try {
    await fs.symlink(target, link, fileLinkType);
    return true;
  } catch (err) {
    if (["EPERM", "EACCES", "ENOSYS"].includes(err?.code)) return false;
    throw err;
  }
}

test.after(async () => {
  process.env.HOME = savedEnv.HOME;
  process.env.USERPROFILE = savedEnv.USERPROFILE;
  if (savedEnv.DSH_HOME === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedEnv.DSH_HOME;
  if (savedEnv.DSH_AGENTS_HOME === undefined) delete process.env.DSH_AGENTS_HOME;
  else process.env.DSH_AGENTS_HOME = savedEnv.DSH_AGENTS_HOME;
  await fs.rm(sandbox, { recursive: true, force: true });
});

test("Issue #104: 软链到真实目录的 .dsh 与 .agents 允许写入与仓库全生命周期", async () => {
  const dests = await core.repositoryDestinations();
  assert.equal(dests.find((d) => d.key === "dsh")?.available, true, "DSH 软链到真实目录应可用");
  assert.equal(dests.find((d) => d.key === "agents")?.available, true, "Agents 软链到真实目录应可用");

  const createdAgents = await core.createSkill(
    { name: "agents-symlink-ok", description: "ok", body: "hello" },
    undefined,
    { root: core.userRoots().find((r) => r.key === "agents") },
  );
  assert.notEqual(createdAgents.ok, false, "公共 Agent 祖先软链时允许创建技能");
  const deletedAgents = await core.deleteSkill(
    core.userRoots().find((r) => r.key === "agents"),
    "agents-symlink-ok",
  );
  assert.ok(deletedAgents.id, "公共 Agent 祖先软链时允许移入回收站");
  const restoredAgents = await core.restoreTrash(deletedAgents.id);
  assert.notEqual(restoredAgents.ok, false, "公共 Agent 祖先软链时允许从回收站恢复");
  const trashedAgain = await core.deleteSkill(
    core.userRoots().find((r) => r.key === "agents"),
    "agents-symlink-ok",
  );
  await core.permanentlyDeleteTrash(trashedAgain.id);

  let version = "v1";
  let commit = "1".repeat(40);
  const manager = createRepositoryManager({
    gitFetch: async (_repo, dest) => {
      await fs.mkdir(join(dest, "demo"), { recursive: true });
      await fs.writeFile(join(dest, "demo", "SKILL.md"), strToU8(doc("repo-demo", version)));
      await fs.writeFile(join(dest, "demo", "note.txt"), strToU8(version));
      return { commit };
    },
  });
  const repo = await manager.add({ url: "example/symlink-home" });
  await manager.refresh({ id: repo.id });

  for (const targetKey of ["dsh", "agents"]) {
    const installed = await manager.install({ id: repo.id, path: "demo", root: targetKey });
    assert.ok(installed.root);
    version = "v2";
    commit = "2".repeat(40);
    await manager.refresh({ id: repo.id });
    const preview = await manager.preview({ id: repo.id, path: "demo", root: targetKey });
    assert.ok(preview.token, `${targetKey} 祖先软链时允许 preview`);
    await manager.update({ id: repo.id, path: "demo", root: targetKey, token: preview.token });
    const rollback = await manager.preview({ id: repo.id, path: "demo", root: targetKey, rollback: true });
    await manager.rollback({ id: repo.id, path: "demo", root: targetKey, token: rollback.token });
    const uninstalled = await manager.uninstall({ id: repo.id, path: "demo", root: targetKey });
    assert.ok(uninstalled.id, `${targetKey} 祖先软链时允许卸载`);
    await manager.restoreTrash(uninstalled.id);
    const cleaned = await manager.uninstall({ id: repo.id, path: "demo", root: targetKey });
    await manager.permanentlyDeleteTrash(cleaned.id);
    version = "v1";
    commit = "1".repeat(40);
    await manager.refresh({ id: repo.id });
  }
});

test("Issue #104: DSH skills 叶子目录自身软链到真实目录也允许扫描与读写", async () => {
  const realDshSkills = join(sandbox, "drive-d", "direct-dsh-skills");
  const leafHome = join(sandbox, "leaf-dsh-home");
  await fs.mkdir(realDshSkills, { recursive: true });
  await fs.mkdir(leafHome, { recursive: true });
  await fs.symlink(realDshSkills, join(leafHome, "skills"), dirLinkType);

  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = leafHome;
  try {
    const created = await core.createSkill({ name: "leaf-linked-skill", description: "leaf", body: "body" });
    assert.notEqual(created.ok, false, "DSH skills 目录本身软链时允许创建");
    const scanned = await core.scanEntries(join(leafHome, "skills"));
    assert.ok(scanned.entries.some((e) => e.name === "leaf-linked-skill"), "DSH skills 本身软链时允许扫描");
    const resolved = await core.resolveEntry(join(leafHome, "skills"), "leaf-linked-skill");
    assert.ok(resolved, "DSH skills 本身软链时允许 resolveEntry");
  } finally {
    process.env.DSH_HOME = prev;
  }
});

test("Issue #104: 断链、指向文件或项目级 .dsh 软链仍必须拒绝", async () => {
  const brokenHome = join(sandbox, "broken-agents-home");
  const vanished = join(sandbox, "vanished-target");
  await fs.mkdir(vanished, { recursive: true });
  await fs.symlink(vanished, brokenHome, dirLinkType);
  await fs.rm(vanished, { recursive: true, force: true });

  const prevAgents = process.env.DSH_AGENTS_HOME;
  process.env.DSH_AGENTS_HOME = brokenHome;
  try {
    const dests = await core.repositoryDestinations();
    const agentsDest = dests.find((d) => d.key === "agents");
    assert.equal(agentsDest?.available, false, "断链用户目录不可用");
    assert.equal(agentsDest?.error?.code, "error.root.unsafe");

    const createBroken = await core.createSkill(
      { name: "broken-write", description: "no", body: "no" },
      undefined,
      { root: core.userRoots().find((r) => r.key === "agents") },
    );
    assert.equal(createBroken.code, "error.root.unsafe", "断链用户目录拒绝创建写入");
  } finally {
    process.env.DSH_AGENTS_HOME = prevAgents;
  }

  const fileAsHome = join(sandbox, "file-as-home");
  await fs.writeFile(fileAsHome, "not a dir", "utf8");
  process.env.DSH_AGENTS_HOME = fileAsHome;
  try {
    const dests = await core.repositoryDestinations();
    assert.equal(dests.find((d) => d.key === "agents")?.available, false, "文件充当祖先目录必须拒绝");
    assert.equal(dests.find((d) => d.key === "agents")?.error?.code, "error.root.unsafe");
  } finally {
    process.env.DSH_AGENTS_HOME = prevAgents;
  }

  // 不可信项目根 .dsh 软链继续严格拦截
  const untrustedProj = join(sandbox, "untrusted-proj");
  const outsideTarget = join(sandbox, "outside-target");
  await fs.mkdir(join(untrustedProj, ".git"), { recursive: true });
  await fs.mkdir(outsideTarget, { recursive: true });
  await fs.symlink(outsideTarget, join(untrustedProj, ".dsh"), dirLinkType);
  const wsResult = await core.resolveWorkspaceTarget(untrustedProj, [untrustedProj]);
  assert.equal(wsResult.ok, false);
  assert.equal(wsResult.code, "error.root.unsafe", "项目级 .dsh 软链继续拒绝");
});

test("第 2 项: browseDirectories 展示真实目录软链并过滤断链与文件", async () => {
  const browseBase = join(sandbox, "browse-base");
  const realTarget = join(sandbox, "browse-real-target");
  const brokenTarget = join(sandbox, "browse-broken-target");
  await fs.mkdir(browseBase, { recursive: true });
  await fs.mkdir(realTarget, { recursive: true });
  await fs.mkdir(brokenTarget, { recursive: true });
  await fs.writeFile(join(browseBase, "plain.txt"), "text", "utf8");
  await fs.symlink(realTarget, join(browseBase, "valid-link"), dirLinkType);
  await fs.symlink(brokenTarget, join(browseBase, "broken-link"), dirLinkType);
  await fs.rm(brokenTarget, { recursive: true, force: true });

  const listed = await core.browseDirectories(browseBase);
  assert.notEqual(listed.ok, false);
  assert.deepEqual(
    listed.entries.map((e) => e.name),
    ["valid-link"],
    "目录选择器应展示指向真实目录的软链并过滤断链与普通文件",
  );
});

test("第 3 项: 本地导入允许合法软链并物化为普通文件，拒绝断链与循环软链", async () => {
  const importTargetHome = join(sandbox, "import-target-home");
  await fs.mkdir(join(importTargetHome, "skills"), { recursive: true });
  const prevDsh = process.env.DSH_HOME;
  process.env.DSH_HOME = importTargetHome;
  try {
    // 1) 单技能目录本身是软链 + 内部带目录软链
    const realSkill = join(sandbox, "src-real-skill");
    const sharedRefs = join(sandbox, "src-shared-refs");
    await fs.mkdir(realSkill, { recursive: true });
    await fs.mkdir(sharedRefs, { recursive: true });
    await fs.writeFile(join(realSkill, "SKILL.md"), doc("linked-import-skill"), "utf8");
    await fs.writeFile(join(sharedRefs, "guide.md"), "shared guide", "utf8");
    await fs.symlink(sharedRefs, join(realSkill, "references"), dirLinkType);

    const linkedSource = join(sandbox, "linked-import-skill");
    await fs.symlink(realSkill, linkedSource, dirLinkType);

    const dry = await core.importSkill(linkedSource, undefined, { dryRun: true });
    assert.notEqual(dry.ok, false, "软链技能目录 dryRun 应放行");
    assert.equal(dry.pending.length, 1);

    const res = await core.importSkill(linkedSource);
    assert.notEqual(res.ok, false, "软链技能目录导入应成功");
    const destSkill = join(importTargetHome, "skills", "linked-import-skill");
    const destRefs = join(destSkill, "references");
    assert.equal((await fs.lstat(destSkill)).isSymbolicLink(), false, "导入结果根目录必须是真实目录");
    assert.equal((await fs.lstat(destRefs)).isSymbolicLink(), false, "导入结果内部必须物化为普通目录而非保留软链");
    assert.equal(await fs.readFile(join(destRefs, "guide.md"), "utf8"), "shared guide");

    // 2) 批量目录包含软链技能
    const batchDir = join(sandbox, "batch-linked-dir");
    const batchTarget = join(sandbox, "batch-target-skill");
    await fs.mkdir(batchDir, { recursive: true });
    await fs.mkdir(batchTarget, { recursive: true });
    await fs.writeFile(join(batchTarget, "SKILL.md"), doc("batch-linked-skill"), "utf8");
    await fs.symlink(batchTarget, join(batchDir, "batch-linked-skill"), dirLinkType);

    const batchRes = await core.importSkill(batchDir);
    assert.notEqual(batchRes.ok, false, "批量目录内包含合法软链技能应导入成功");
    assert.equal(batchRes.imported?.length, 1);

    // 3) 内部存在断链 -> 拒绝
    const brokenNested = join(sandbox, "broken-nested-skill");
    const goneDir = join(sandbox, "gone-refs");
    await fs.mkdir(brokenNested, { recursive: true });
    await fs.mkdir(goneDir, { recursive: true });
    await fs.writeFile(join(brokenNested, "SKILL.md"), doc("broken-nested"), "utf8");
    await fs.symlink(goneDir, join(brokenNested, "references"), dirLinkType);
    await fs.rm(goneDir, { recursive: true, force: true });

    const brokenDry = await core.importSkill(brokenNested, undefined, { dryRun: true });
    assert.equal(brokenDry.ok, false, "包含断链的来源 dryRun 必须拒绝");
    assert.equal(brokenDry.failed?.[0]?.code, "error.source.symlink");
    const brokenImport = await core.importSkill(brokenNested);
    assert.equal(brokenImport.ok, false, "包含断链的来源正式导入必须拒绝");
    assert.equal(brokenImport.failed?.[0]?.code, "error.source.symlink");

    // 4) 内部存在循环软链 -> 拒绝且不死循环
    const cyclicSkill = join(sandbox, "cyclic-skill");
    await fs.mkdir(join(cyclicSkill, "sub"), { recursive: true });
    await fs.writeFile(join(cyclicSkill, "SKILL.md"), doc("cyclic-skill"), "utf8");
    await fs.symlink(cyclicSkill, join(cyclicSkill, "sub", "loop"), dirLinkType);

    const cyclicDry = await core.importSkill(cyclicSkill, undefined, { dryRun: true });
    assert.equal(cyclicDry.ok, false, "循环软链来源 dryRun 必须拒绝");
    assert.equal(cyclicDry.failed?.[0]?.code, "error.source.symlink");
    const cyclicImport = await core.importSkill(cyclicSkill);
    assert.equal(cyclicImport.ok, false, "循环软链来源导入必须拒绝");
    assert.equal(cyclicImport.failed?.[0]?.code, "error.source.symlink");

    // 5) 可选文件软链（环境允许时）
    const targetMd = join(sandbox, "target-flat.md");
    const linkMd = join(sandbox, "link-flat.md");
    await fs.writeFile(targetMd, doc("link-flat"), "utf8");
    if (await tryFileLink(targetMd, linkMd)) {
      const flatRes = await core.importSkill(linkMd);
      assert.notEqual(flatRes.ok, false, "合法单文件软链导入应成功");
      assert.equal((await fs.lstat(join(importTargetHome, "skills", "link-flat.md"))).isSymbolicLink(), false);
    }
  } finally {
    process.env.DSH_HOME = prevDsh;
  }
});

test("Issue #104: 公共 Agent skills 叶子目录自身软链到真实目录也允许扫描与读写", async () => {
  const realAgentsSkills = join(sandbox, "drive-d", "direct-agents-skills");
  const leafAgentsHome = join(sandbox, "leaf-agents-home");
  await fs.mkdir(realAgentsSkills, { recursive: true });
  await fs.mkdir(leafAgentsHome, { recursive: true });
  await fs.symlink(realAgentsSkills, join(leafAgentsHome, "skills"), dirLinkType);

  const prevAgents = process.env.DSH_AGENTS_HOME;
  process.env.DSH_AGENTS_HOME = leafAgentsHome;
  try {
    const agentsRoot = core.userRoots().find((r) => r.key === "agents");
    const created = await core.createSkill(
      { name: "leaf-agents-skill", description: "leaf-agents", body: "body" },
      undefined,
      { root: agentsRoot },
    );
    assert.notEqual(created.ok, false, "公共 Agent skills 目录本身软链时允许创建");
    const scanned = await core.scanEntries(join(leafAgentsHome, "skills"));
    assert.ok(scanned.entries.some((e) => e.name === "leaf-agents-skill"), "公共 Agent skills 本身软链时允许扫描");
    const resolved = await core.resolveEntry(join(leafAgentsHome, "skills"), "leaf-agents-skill");
    assert.ok(resolved, "公共 Agent skills 本身软链时允许 resolveEntry");
    const deleted = await core.deleteSkill(agentsRoot, "leaf-agents-skill");
    assert.ok(deleted.id, "公共 Agent skills 本身软链时允许移入回收站");
    await core.permanentlyDeleteTrash(deleted.id);
  } finally {
    process.env.DSH_AGENTS_HOME = prevAgents;
  }
});

test("Issue #104: importSkill 深度上限仅限制目录层级，允许 64 层目录内的普通文件", async () => {
  const importTargetHome = join(sandbox, "import-depth-home");
  await fs.mkdir(join(importTargetHome, "skills"), { recursive: true });
  const prevDsh = process.env.DSH_HOME;
  process.env.DSH_HOME = importTargetHome;
  try {
    let dir64 = join(sandbox, "d64");
    await fs.mkdir(dir64, { recursive: true });
    await fs.writeFile(join(dir64, "SKILL.md"), doc("d64"), "utf8");
    let leafDir = dir64;
    for (let i = 0; i < 64; i += 1) {
      leafDir = join(leafDir, "a");
    }
    await fs.mkdir(leafDir, { recursive: true });
    await fs.writeFile(join(leafDir, "leaf.txt"), "ok", "utf8");

    const okRes = await core.importSkill(dir64, undefined, { dryRun: true });
    assert.notEqual(okRes.ok, false, "64 层目录内的普通文件不应误报为超过目录深度上限");

    await fs.mkdir(join(leafDir, "b"), { recursive: true });
    const tooDeepRes = await core.importSkill(dir64, undefined, { dryRun: true });
    assert.equal(tooDeepRes.ok, false, "超过 64 层的子目录仍必须被拒绝");
    assert.equal(tooDeepRes.failed?.[0]?.code, "error.source.tooDeep");
  } finally {
    process.env.DSH_HOME = prevDsh;
  }
});

test("Issue #104: readSkillTree 区分非目录与符号链接错误", async () => {
  const nonDirFile = join(sandbox, "not-a-skill-dir.txt");
  await fs.writeFile(nonDirFile, "plain file", "utf8");
  await assert.rejects(
    () => readSkillTree(nonDirFile),
    (err) => err?.code === "error.repo.invalid" && err?.message === "技能或备份目录不可用",
    "非符号链接的普通文件不应报成包含链接",
  );

  const realDir = join(sandbox, "real-repo-skill");
  const linkedDir = join(sandbox, "linked-repo-skill");
  await fs.mkdir(realDir, { recursive: true });
  await fs.writeFile(join(realDir, "SKILL.md"), doc("linked-repo-skill"), "utf8");
  await fs.symlink(realDir, linkedDir, dirLinkType);
  await assert.rejects(
    () => readSkillTree(linkedDir),
    (err) => err?.code === "error.repo.invalid" && err?.message === "技能或备份目录包含链接",
    "符号链接技能根目录仍应报包含链接",
  );
});
