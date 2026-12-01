// Exercise every configured global root without touching any real agent skills.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8 } from "fflate";

const sandbox = await fs.mkdtemp(join(await fs.realpath(tmpdir()), "dssm-targets-"));
process.env.DSH_HOME = join(sandbox, "dsh");
process.env.DSH_AGENTS_HOME = join(sandbox, "agents");
process.env.HOME = process.env.USERPROFILE = join(sandbox, "user");
for (const agent of ['CODEX', 'CLAUDE', 'GEMINI', 'OPENCODE', 'CURSOR', 'COPILOT', 'WINDSURF', 'WINDSURF_USER', 'TRAE', 'TRAE_CN', 'OPENCLAW', 'CLAWDBOT', 'ROO', 'CODEBUDDY', 'WORKBUDDY', 'QODER', 'QODER_CN', 'LINGMA'])
  process.env[`DSH_${agent}_HOME`] = join(sandbox, `configured-${agent.toLowerCase()}`);
const { createRepositoryManager } = await import("../lib/repositories.js");
const { installationSourceKey } = await import("../lib/repository-updates.js");
const { userRoots, repositoryDestinations, state, listTrash, permanentlyDeleteTrash, deleteSkill, importUploadedSkill } = await import("../lib/core.js");
const doc = name => strToU8(`---\nname: ${name}\ndescription: Test install destinations\n---\nTest instructions\n`);
let tree;
let commitId = "1".repeat(40);
const snapshot = text => ({
  "shared/SKILL.md": doc("shared-demo"), "shared/resources/help.txt": strToU8(text),
  "default/SKILL.md": doc("default-demo"), "blocked/SKILL.md": doc("blocked-demo"),
  "concurrent/SKILL.md": doc("concurrent-demo"),
  ...Object.fromEntries(userRoots().flatMap(({ key }) => [
    [`locations/${key}/SKILL.md`, doc(`location-${key}`)],
    [`locations/${key}/resources/help.txt`, strToU8(text)],
  ])),
});
tree = snapshot("v1");
// 检出桩：把当前快照写成目录树，替代真实 Git 与网络。
const gitFetch = async (_repo, destinationDir) => {
  for (const [relative, body] of Object.entries(tree)) {
    const target = join(destinationDir, relative);
    await fs.mkdir(join(target, ".."), { recursive: true });
    await fs.writeFile(target, body);
  }
  return { commit: commitId };
};
const manager = createRepositoryManager({ gitFetch });
const restoreTrash = id => manager.restoreTrash(id);
const root = key => userRoots().find(item => item.key === key);
const exists = path => fs.lstat(path).then(() => true, () => false);
const stateFile = join(process.env.DSH_HOME, "skills-manager/repositories.json");
try {
  const repo = await manager.add({ url: "example/targets" });
  await manager.refresh({ id: repo.id });
  const skill = async name => (await manager.list()).repositories[0].skills.find(item => item.name === name);
  const destinations = (await manager.list()).installRoots;
  assert.deepEqual(destinations.map(item => item.key), ["dsh", "agents"], "仓库安装只提供 DSH 与公共 Agent");
  for (const destination of destinations) {
    assert.ok(destination.path.startsWith(sandbox + "/") || destination.path.startsWith(sandbox + "\\"), "every test root is isolated from real agent skills");
    assert.equal(destination.available, true);
  }
  assert.equal(destinations.find(item => item.key === "agents").path, join(process.env.DSH_AGENTS_HOME, "skills"));
  assert.equal(destinations.some(item => item.key === "codex" || item.key === "claude"), false);
  assert.equal(await exists(process.env.DSH_CODEX_HOME), false, "listing destinations never creates an agent directory");
  assert.equal(await exists(process.env.DSH_CLAUDE_HOME), false);
  for (const invalid of [null, "unknown-agent", "codex", "claude", "cursor", "project-claude:abc", "../agents", "/tmp/skills", {}, false, "__proto__"])
    await assert.rejects(manager.install({ id: repo.id, path: "shared", root: invalid }), error => error.code === "error.repo.invalid");
  assert.equal(await exists(process.env.DSH_CODEX_HOME), false, "rejected destinations are not created");
  await assert.rejects(manager.uninstall({ id: repo.id, path: "shared" }), /安装记录/);

  const installed = await manager.install({ id: repo.id, path: "shared", root: "agents" });
  assert.equal(installed.root, root("agents").path);
  assert.equal(await exists(join(root("dsh").path, "shared-demo")), false);
  assert.equal(await fs.readFile(join(root("agents").path, "shared-demo/resources/help.txt"), "utf8"), "v1");
  assert.equal((await skill("shared-demo")).installedRoot, "agents");
  assert.equal((await skill("shared-demo")).status, "installed");
  assert.equal((await skill("shared-demo")).canUninstall, true);
  assert.equal((await manager.sources())[installationSourceKey(root("agents").path, "shared-demo")].root, "agents");
  const policy = JSON.parse(await fs.readFile(join(process.env.DSH_HOME, "skills-manager/state.json"), "utf8"));
  assert.ok(policy.enabledSkills.agents.includes("shared-demo"));
  assert.equal((await state()).roots.find(item => item.key === "agents").mutable, true, "公共 Agent 统一开放文件管理");
  const genericImport = await importUploadedSkill({ name: "generic-demo", entries: [{ path: "SKILL.md", data: Buffer.from(doc("generic-demo")).toString("base64") }] }, undefined, { root: root("agents") });
  assert.notEqual(genericImport.ok, false, "普通导入无需安装入口特权");
  const genericDeleted = await deleteSkill(root("agents"), "generic-demo");
  assert.ok(genericDeleted.id, "普通技能无需来源记录即可删除");
  await restoreTrash(genericDeleted.id);
  assert.equal(await exists(join(root("agents").path, "generic-demo/SKILL.md")), true);

  tree = snapshot("v2"); commitId = "2".repeat(40);
  await manager.refresh({ id: repo.id });
  assert.equal((await skill("shared-demo")).status, "update");
  assert.equal((await skill("shared-demo")).canUninstall, true);
  const preview = await manager.preview({ id: repo.id, path: "shared" });
  await manager.update({ id: repo.id, path: "shared", token: preview.token });
  assert.equal(await fs.readFile(join(root("agents").path, "shared-demo/resources/help.txt"), "utf8"), "v2");
  const rollback = await manager.preview({ id: repo.id, path: "shared", rollback: true });
  await manager.rollback({ id: repo.id, path: "shared", token: rollback.token });
  assert.equal(await fs.readFile(join(root("agents").path, "shared-demo/resources/help.txt"), "utf8"), "v1");

  await fs.writeFile(join(root("agents").path, "shared-demo/local.txt"), "preserve edits");
  assert.equal((await skill("shared-demo")).status, "conflict");
  assert.equal((await skill("shared-demo")).canUninstall, true);
  // Retirement must be durable before moving the installed folder.
  const renameBeforeRetirement = fs.rename;
  fs.rename = async (from, to) => { if (to === stateFile) throw new Error("retirement write failed"); return renameBeforeRetirement(from, to); };
  try { await assert.rejects(manager.uninstall({ id: repo.id, path: "shared" }), /retirement write failed/); }
  finally { fs.rename = renameBeforeRetirement; }
  assert.equal(await exists(join(root("agents").path, "shared-demo")), true);
  assert.equal((await skill("shared-demo")).canUninstall, true);
  assert.equal((await listTrash()).length, 0);

  const renameBeforeMove = fs.rename;
  fs.rename = async (from, to) => { if (from === join(root("agents").path, "shared-demo")) throw new Error("trash move failed"); return renameBeforeMove(from, to); };
  try { await assert.rejects(manager.uninstall({ id: repo.id, path: "shared" }), /trash move failed/); }
  finally { fs.rename = renameBeforeMove; }
  assert.equal((await skill("shared-demo")).canUninstall, true, "rolled-back uninstall restores ownership of the unchanged original");

  await assert.rejects(manager.uninstall({ id: repo.id, path: "shared", root: "dsh" }), /安装记录/);
  const trashed = await manager.uninstall({ id: repo.id, path: "shared", root: "agents", name: "unrelated" });
  assert.equal(trashed.root.key, "agents", "uninstall uses selected root and ignores unrelated name");
  assert.equal(await exists(join(root("agents").path, "shared-demo")), false);
  assert.equal((await skill("shared-demo")).status, "available");
  assert.equal((await skill("shared-demo")).canUninstall, false);
  assert.ok((await listTrash()).some(item => item.id === trashed.id && item.root.key === "agents"));
  await assert.rejects(manager.uninstall({ id: repo.id, path: "shared" }));
  const externalCopy = join(root("agents").path, "shared-demo");
  await fs.mkdir(externalCopy);
  await fs.writeFile(join(externalCopy, "SKILL.md"), doc("shared-demo"));
  await fs.writeFile(join(externalCopy, "external.txt"), "installed by another agent");
  assert.equal((await skill("shared-demo")).canUninstall, false, "a replacement does not inherit retired ownership");
  assert.equal((await skill("shared-demo")).tracked, false);
  assert.equal((await manager.sources())[installationSourceKey(root("agents").path, "shared-demo")], undefined);
  await assert.rejects(manager.uninstall({ id: repo.id, path: "shared" }), /安装记录/);
  await assert.rejects(manager.preview({ id: repo.id, path: "shared" }), /安装记录/);
  await assert.rejects(manager.rollback({ id: repo.id, path: "shared", token: "stale" }), /安装记录/);
  assert.equal((await restoreTrash(trashed.id)).code, "error.trash.conflict");
  assert.equal((await skill("shared-demo")).canUninstall, false, "failed restore does not activate replacement ownership");
  assert.equal(await fs.readFile(join(externalCopy, "external.txt"), "utf8"), "installed by another agent");
  assert.equal(await fs.realpath(externalCopy), join(await fs.realpath(root("agents").path), "shared-demo"));
  await fs.rm(externalCopy, { recursive: true });

  // If final provenance persistence fails after restore, recover only the
  // explicitly journalled restored contents, including local edits.
  const renameBeforeRestore = fs.rename;
  let restoreWrites = 0;
  fs.rename = async (from, to) => { if (to === stateFile && ++restoreWrites === 2) throw new Error("restore final write failed"); return renameBeforeRestore(from, to); };
  try { await assert.rejects(restoreTrash(trashed.id), error => error.code === "error.repo.installState"); }
  finally { fs.rename = renameBeforeRestore; }
  assert.ok(JSON.parse(await fs.readFile(stateFile, "utf8")).installs.find(item => item.name === "shared-demo").trashId);
  assert.equal((await skill("shared-demo")).canUninstall, true, "an explicit successful restore recovers its exact provenance after write failure");
  assert.equal(await fs.readFile(join(root("agents").path, "shared-demo/local.txt"), "utf8"), "preserve edits");
  assert.equal((await skill("shared-demo")).canUninstall, true);
  assert.ok((await manager.preview({ id: repo.id, path: "shared" })).localModified, "restoring preserves update provenance");

  await fs.rm(join(root("agents").path, "shared-demo/SKILL.md"));
  assert.equal((await skill("shared-demo")).canUninstall, true, "damaged installed folder can still be safely trashed");
  const damaged = await manager.uninstall({ id: repo.id, path: "shared" });
  await restoreTrash(damaged.id);
  await fs.writeFile(join(root("agents").path, "shared-demo/SKILL.md"), doc("shared-demo"));

  const sibling = join(root("agents").path, "shared-demo.md");
  await fs.writeFile(sibling, "not part of this installation");
  const folderOnly = await manager.uninstall({ id: repo.id, path: "shared" });
  assert.equal(await fs.readFile(sibling, "utf8"), "not part of this installation");
  await fs.rm(sibling);
  await restoreTrash(folderOnly.id);

  const directoryLinkType = process.platform === "win32" ? "junction" : undefined;
  const outside = join(sandbox, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(join(outside, "important.txt"), "do not delete");
  const link = join(root("agents").path, "shared-demo/linked");
  await fs.symlink(outside, link, directoryLinkType);
  assert.equal((await skill("shared-demo")).canUninstall, false, "unsafe trees are never offered for deletion");
  await assert.rejects(manager.uninstall({ id: repo.id, path: "shared" }), /链接/);
  await fs.unlink(link);
  assert.equal(await fs.readFile(join(outside, "important.txt"), "utf8"), "do not delete");

  // Every recognized global destination supports the same tracked lifecycle.
  for (const destination of destinations) {
    const key = destination.key, path = `locations/${key}`, name = `location-${key}`;
    const installedPath = join(destination.path, name);
    tree = snapshot('v1'); commitId = "3".repeat(40); await manager.refresh({ id: repo.id });
    const installed = await manager.install({ id: repo.id, path, root: key });
    assert.equal(installed.root, destination.path);
    assert.equal((await skill(name)).installedRoot, key);
    assert.equal((await manager.sources())[installationSourceKey(root(key).path, name)].root, key);
    assert.equal((await state()).roots.find(item => item.key === key).mutable, true, "两个用户级安装位置均开放普通管理");
    for (const externalRoot of userRoots().filter(item => item.key !== "dsh" && item.key !== "agents")) {
      assert.equal(externalRoot.mutable, false, "其他 Agent 来源仍只读");
      assert.equal((await deleteSkill(externalRoot, name)).code, "error.root.readonly");
    }
    tree = snapshot('v2'); commitId = "4".repeat(40); await manager.refresh({ id: repo.id });
    const preview = await manager.preview({ id: repo.id, path });
    await manager.update({ id: repo.id, path, root: key, token: preview.token });
    assert.equal(await fs.readFile(join(installedPath, 'resources/help.txt'), 'utf8'), 'v2');
    const rollback = await manager.preview({ id: repo.id, path, rollback: true });
    await manager.rollback({ id: repo.id, path, token: rollback.token });
    assert.equal(await fs.readFile(join(installedPath, 'resources/help.txt'), 'utf8'), 'v1');
    await fs.writeFile(join(installedPath, 'local.txt'), 'preserve destination-local edits');
    await assert.rejects(manager.uninstall({ id: repo.id, path, root: 'unknown-agent' }), error => error.code === 'error.repo.invalid');
    const trashed = await manager.uninstall({ id: repo.id, path, root: key });
    assert.equal(trashed.root.scope, 'user'); assert.equal(trashed.root.key, key);
    if (destination.localeKey) assert.equal(trashed.root.localeKey, destination.localeKey);
    assert.equal(await exists(installedPath), false);
    await fs.mkdir(installedPath);
    await fs.writeFile(join(installedPath, 'SKILL.md'), doc(name));
    await fs.writeFile(join(installedPath, 'unrelated.txt'), 'external replacement');
    assert.equal((await skill(name)).canUninstall, false);
    await assert.rejects(manager.uninstall({ id: repo.id, path }), /安装记录/);
    await assert.rejects(manager.preview({ id: repo.id, path }), /安装记录/);
    assert.equal((await restoreTrash(trashed.id)).code, 'error.trash.conflict');
    assert.equal(await fs.realpath(installedPath), join(await fs.realpath(destination.path), name));
    await fs.rm(installedPath, { recursive: true });
    await restoreTrash(trashed.id);
    assert.equal((await skill(name)).canUninstall, true);
    assert.equal(await fs.readFile(join(installedPath, 'local.txt'), 'utf8'), 'preserve destination-local edits');
    assert.equal((await manager.sources())[installationSourceKey(root(key).path, name)].root, key);
    const removedAgain = await manager.uninstall({ id: repo.id, path });
    await permanentlyDeleteTrash(removedAgain.id);
    assert.equal((await skill(name)).canUninstall, false);
  }

  // Codex/Claude are recognized sources, not repository write targets.
  assert.equal((await manager.list()).installRoots.find(item => item.key === "codex"), undefined);
  await assert.rejects(manager.install({ id: repo.id, path: "locations/codex", root: "codex" }), error => error.code === "error.repo.invalid");
  assert.equal(await exists(join(process.env.DSH_CODEX_HOME, "skills/location-codex")), false);
  const forged = await deleteSkill({ ...root("claude"), path: outside, mutable: true }, "important", undefined);
  assert.equal(forged.ok, false, "伪造可写标记和路径不能将只读 Agent 根变为可写目标");

  const legacy = await manager.install({ id: repo.id, path: "default" });
  assert.equal(legacy.root, root("dsh").path);
  const stored = JSON.parse(await fs.readFile(stateFile, "utf8"));
  delete stored.installs.find(item => item.name === "default-demo").root;
  await fs.writeFile(stateFile, JSON.stringify(stored));
  assert.equal((await skill("default-demo")).installedRoot, "dsh", "legacy records stay compatible");
  const deletedLegacy = await manager.uninstall({ id: repo.id, path: "default" });
  await restoreTrash(deletedLegacy.id);
  assert.equal((await skill("default-demo")).status, "installed");

  // Moved DSH_HOME represented by a directory symlink pointing to a real
  // directory is allowed across both ordinary management and repository installs.
  const originalDshHome = process.env.DSH_HOME;
  const linkedDshHome = join(sandbox, "linked-dsh-home");
  await fs.symlink(originalDshHome, linkedDshHome, directoryLinkType);
  process.env.DSH_HOME = linkedDshHome;
  try {
    const destination = (await repositoryDestinations()).find(item => item.key === "dsh");
    assert.equal(destination.available, true, "指向真实目录的 DSH_HOME 软链对仓库目标同样可用");
    const deleted = await deleteSkill(root("dsh"), "default-demo");
    assert.ok(deleted.id);
    const healthyRepositories = await fs.readFile(stateFile, "utf8");
    await fs.writeFile(stateFile, "{corrupt");
    try {
      const restored = await manager.restoreTrash(deleted.id);
      assert.equal(restored.root.key, "dsh", "ordinary restore neither reads repository state nor runs its recovery");
      assert.equal(await exists(join(root("dsh").path, "default-demo/SKILL.md")), true);
    } finally { await fs.writeFile(stateFile, healthyRepositories); }
  } finally { process.env.DSH_HOME = originalDshHome; }

  const concurrent = await Promise.allSettled([
    manager.install({ id: repo.id, path: "concurrent", root: "agents" }),
    manager.install({ id: repo.id, path: "concurrent", root: "dsh" }),
  ]);
  assert.equal(concurrent.filter(item => item.status === "fulfilled").length, 1, "no cross-root duplicate installations");

  // Fail enable-state persistence: copied Shared Agent folder must be removed.
  const originalRename = fs.rename;
  fs.rename = async (from, to) => { if (to.endsWith("state.json")) throw new Error("enable write failed"); return originalRename(from, to); };
  try { await assert.rejects(manager.install({ id: repo.id, path: "blocked", root: "agents" })); }
  finally { fs.rename = originalRename; }
  assert.equal(await exists(join(root("agents").path, "blocked-demo")), false);

  // Configured Shared Agent home may point to a real directory via symlink,
  // while broken or file-target links must still be rejected.
  const safeAgentsHome = process.env.DSH_AGENTS_HOME;
  const linkedHome = join(sandbox, "linked-home");
  await fs.symlink(outside, linkedHome, directoryLinkType);
  process.env.DSH_AGENTS_HOME = linkedHome;
  try {
    const validDest = (await repositoryDestinations()).find(item => item.key === "agents");
    assert.equal(validDest.available, true, "指向真实目录的 DSH_AGENTS_HOME 软链可用");
    const okImport = await importUploadedSkill({ name: "generic-linked-ok", entries: [{ path: "SKILL.md", data: Buffer.from(doc("generic-linked-ok")).toString("base64") }] }, undefined, { root: root("agents") });
    assert.notEqual(okImport.ok, false, "指向真实目录的 Shared Agent 软链允许普通导入");
    const okDelete = await deleteSkill(root("agents"), "generic-linked-ok");
    assert.ok(okDelete.id, "指向真实目录的 Shared Agent 软链允许普通回收");
    await permanentlyDeleteTrash(okDelete.id);
  }
  finally { process.env.DSH_AGENTS_HOME = safeAgentsHome; }

  const brokenTarget = join(sandbox, "broken-agents-target");
  await fs.mkdir(brokenTarget);
  const brokenHome = join(sandbox, "broken-agents-home");
  await fs.symlink(brokenTarget, brokenHome, directoryLinkType);
  await fs.rm(brokenTarget, { recursive: true, force: true });
  process.env.DSH_AGENTS_HOME = brokenHome;
  try {
    await assert.rejects(manager.install({ id: repo.id, path: "blocked", root: "agents" }), error => error.code === "error.root.unsafe" && error.params?.path === brokenHome);
    const unsafeImport = await importUploadedSkill({ name: "generic-unsafe", entries: [{ path: "SKILL.md", data: Buffer.from(doc("generic-unsafe")).toString("base64") }] }, undefined, { root: root("agents") });
    assert.equal(unsafeImport.code, "error.root.unsafe", "断链祖先目录仍拒绝普通导入");
    assert.equal((await deleteSkill(root("agents"), "generic-unsafe")).code, "error.root.unsafe", "断链祖先目录仍拒绝普通回收");
    assert.equal(await exists(join(outside, "skills/generic-unsafe")), false);
  }
  finally { process.env.DSH_AGENTS_HOME = safeAgentsHome; }
  assert.equal(await exists(join(outside, "skills/blocked-demo")), false);

  await fs.mkdir(join(root("agents").path, "blocked-demo"));
  await fs.writeFile(join(root("agents").path, "blocked-demo/SKILL.md"), doc("blocked-demo"));
  assert.equal((await skill("blocked-demo")).canUninstall, false, "untracked local skills are protected");
  await assert.rejects(manager.uninstall({ id: repo.id, path: "blocked" }), /安装记录/);

  // A known-denied restore whose journal-clear fails is not a successful
  // restore. Permanent Trash deletion must never resurrect that ownership,
  // even if another agent independently installs byte-identical files.
  const retiredDefault = await manager.uninstall({ id: repo.id, path: "default" });
  const identicalExternal = join(root("dsh").path, "default-demo");
  await fs.mkdir(identicalExternal);
  await fs.writeFile(join(identicalExternal, "SKILL.md"), doc("default-demo"));
  const renameBeforeConflict = fs.rename;
  let conflictWrites = 0;
  fs.rename = async (from, to) => { if (to === stateFile && ++conflictWrites === 2) throw new Error("conflict journal clear failed"); return renameBeforeConflict(from, to); };
  try { await assert.rejects(manager.restoreTrash(retiredDefault.id), /conflict journal clear failed/); }
  finally { fs.rename = renameBeforeConflict; }
  assert.equal((await skill("default-demo")).canUninstall, false);
  await permanentlyDeleteTrash(retiredDefault.id);
  assert.equal((await skill("default-demo")).canUninstall, false, "permanent deletion is not a restore receipt");
  assert.equal((await manager.sources())[installationSourceKey(root("dsh").path, "default-demo")], undefined);
    await assert.rejects(manager.uninstall({ id: repo.id, path: "default" }), /安装记录/);
    await assert.rejects(manager.preview({ id: repo.id, path: "default" }), /安装记录/);
    assert.deepEqual(await fs.readFile(join(identicalExternal, "SKILL.md")), Buffer.from(doc("default-demo")));

    if ((await skill("shared-demo")).canUninstall) {
      const retiredAgents = await manager.uninstall({ id: repo.id, path: "shared", root: "agents" });
      await permanentlyDeleteTrash(retiredAgents.id);
    }
    await manager.install({ id: repo.id, path: "shared", root: "dsh" });
    const retiredDsh = await manager.uninstall({ id: repo.id, path: "shared", root: "dsh" });
    await manager.install({ id: repo.id, path: "shared", root: "agents" });
    const crossState = JSON.parse(await fs.readFile(stateFile, "utf8"));
    assert.ok(crossState.installs.some(item => item.trashId === retiredDsh.id && (item.root || "dsh") === "dsh"), "安装到 Shared Agent 不能抹掉用户 DSH 的回收来源记录");
    await restoreTrash(retiredDsh.id);
    assert.equal(await exists(join(root("dsh").path, "shared-demo/SKILL.md")), true);
    assert.equal(await exists(join(root("agents").path, "shared-demo/SKILL.md")), true, "恢复 DSH 副本不删除 Shared Agent 副本");
    assert.equal((await manager.sources())[installationSourceKey(root("dsh").path, "shared-demo")].root, "dsh");

    const validState = await fs.readFile(stateFile, "utf8");
  const invalidState = JSON.parse(validState);
  invalidState.installs[0].root = "../../outside";
  await fs.writeFile(stateFile, JSON.stringify(invalidState));
  await assert.rejects(manager.list(), error => error.code === "error.repo.state");
  await fs.writeFile(stateFile, validState);
  console.log("DSH and Shared Agent install destinations, update/rollback, tracked uninstall/Trash restore, legacy compatibility and security boundaries passed");
} finally {
  assert.equal(await fs.realpath(sandbox), sandbox);
  await fs.rm(sandbox, { recursive: true, force: true });
}
