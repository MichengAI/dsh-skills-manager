// 工作区自定义只读来源：相对/绝对路径登记、隐藏目录扫描、隔离、优先级、策略清理与路由校验。
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createTestFetchBridge } from "./fixtures/test-fetch-server.mjs";

const tmp = await mkdtemp(join(tmpdir(), "dssm-project-custom-"));
process.env.HOME = join(tmp, "home");
process.env.USERPROFILE = join(tmp, "home");
process.env.DSH_HOME = join(tmp, "dsh");
process.env.DSH_AGENTS_HOME = join(tmp, "agents");
for (const key of [
  "DSH_CODEX_HOME", "DSH_CLAUDE_HOME", "DSH_GEMINI_HOME", "DSH_OPENCODE_HOME",
  "DSH_CURSOR_HOME", "DSH_COPILOT_HOME", "DSH_WINDSURF_HOME", "DSH_WINDSURF_USER_HOME",
  "DSH_TRAE_HOME", "DSH_TRAE_CN_HOME", "DSH_OPENCLAW_HOME", "DSH_CLAWDBOT_HOME",
  "DSH_ROO_HOME", "DSH_CODEBUDDY_HOME", "DSH_WORKBUDDY_HOME", "DSH_QODER_HOME",
  "DSH_QODER_CN_HOME", "DSH_LINGMA_HOME", "DSH_ANTIGRAVITY_HOME",
]) {
  process.env[key] = join(tmp, key);
}

const core = await import("../lib/core.js");
const { apply: applyHost } = await import("../lib/index.js");

async function makeSkill(skillsDir, name, description = `${name} skill.`) {
  const dir = join(skillsDir, name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n${name} body\n`,
    "utf8",
  );
  return dir;
}

async function clearConfig() {
  await rm(core.rootPathConfigPath(), { force: true });
  return core.reloadRootPathOverrides();
}

try {
  await mkdir(join(process.env.DSH_HOME, "skills"), { recursive: true });
  await mkdir(process.env.HOME, { recursive: true });
  await clearConfig();

  const wsA = join(tmp, "work", "alpha");
  const wsB = join(tmp, "work", "beta");
  await mkdir(join(wsA, ".git"), { recursive: true });
  await mkdir(join(wsB, ".git"), { recursive: true });

  // 构造工作区 alpha 下的定制 Agent 目录、内置 .claude 目录，以及工作区外目录与全局同名技能。
  await makeSkill(join(wsA, ".my-agent", "skills"), "agent-alpha", "alpha custom agent");
  await makeSkill(join(wsA, ".my-agent", "skills"), "shared-name", "from project custom");
  await makeSkill(join(wsA, ".claude", "skills"), "claude-builtin", "builtin claude");
  await makeSkill(join(wsA, "node_modules", "ignored-pkg", "skills"), "ignored-dep", "ignored");
  await makeSkill(join(wsA, ".git", "hooks-pack", "skills"), "ignored-git", "ignored");
  await makeSkill(join(process.env.DSH_HOME, "skills"), "shared-name", "from global dsh");
  const externalForAlpha = join(tmp, "external-alpha-agent");
  await makeSkill(externalForAlpha, "ext-alpha", "external alpha");

  // 1. 扫描工作区根目录：放行 .my-agent 隐藏目录，跳过 .git / node_modules，内置路径标为 conflict。
  const scanWs = await core.scanCustomSourceCandidates(".", { projectRoot: wsA });
  assert.equal(scanWs.ok, true, "工作区支持相对路径 '.' 扫描隐藏目录");
  assert.ok(
    scanWs.candidates.some((c) => c.path === join(wsA, ".my-agent", "skills") && c.label === ".my-agent" && c.conflict === false),
    "扫描结果应包含 .my-agent/skills 且标签为 .my-agent、无冲突",
  );
  assert.ok(
    !scanWs.candidates.some((c) => c.path.includes("node_modules") || c.path.includes(".git")),
    "扫描应跳过 node_modules 与 .git",
  );
  const claudeCand = scanWs.candidates.find((c) => c.path === join(wsA, ".claude", "skills"));
  assert.ok(!claudeCand || claudeCand.conflict === true, "内置 .claude/skills 不可重复添加");

  // 2. 使用相对路径添加工作区自定义来源（留空 label 时若末段是 skills，回退为上一级目录名 .my-agent）。
  const addedRel = await core.addCustomSources({ path: ".my-agent/skills" }, { projectRoot: wsA });
  assert.equal(addedRel.ok, true, "应支持相对工作区路径登记自定义来源");
  assert.equal(addedRel.added.length, 1);
  assert.equal(addedRel.added[0].label, ".my-agent");
  assert.equal(addedRel.added[0].path, join(wsA, ".my-agent", "skills"));
  assert.match(addedRel.added[0].id, /^project-custom:[a-f0-9]{16}:my-agent$/);

  // 3. 添加工作区外绝对路径（同样绑定在 wsA）。
  const addedExt = await core.addCustomSources({ label: "External Alpha", path: externalForAlpha }, { projectRoot: wsA });
  assert.equal(addedExt.ok, true, "工作区也支持绑定外部绝对目录");

  // 4. 隔离性与全局不污染：仅出现在 wsA，不出现在 userRoots 与 wsB。
  assert.equal(core.userRoots().some((r) => r.key === addedRel.added[0].id), false, "不得污染 userRoots");
  const rootsA = await core.projectRoots([wsA]);
  const rootsB = await core.projectRoots([wsB]);
  const customRootA = rootsA.find((r) => r.key === addedRel.added[0].id);
  assert.ok(customRootA, "projectRoots([wsA]) 应包含工作区自定义来源");
  assert.equal(customRootA.custom, true);
  assert.equal(customRootA.mutable, false);
  assert.equal(customRootA.toggleable, true);
  assert.ok(customRootA.rank >= 350 && customRootA.rank < 399, `rank 应落在 350..398（实际 ${customRootA.rank}）`);
  assert.equal(rootsB.some((r) => r.key === addedRel.added[0].id), false, "wsB 不应看到 wsA 的自定义来源");

  // 5. listWorkspaces 计入工作区自定义来源技能数，workspaceSkills 返回对应来源及覆盖关系。
  const listed = await core.listWorkspaces([wsA, wsB]);
  const rowA = listed.find((r) => r.projectRoot === wsA);
  const rowB = listed.find((r) => r.projectRoot === wsB);
  assert.equal(rowA.skillCount, 4, "alpha 折叠计数应包含 .my-agent(2) + .claude(1) + external(1)");
  assert.equal(rowA.hasCustomSources, true, "alpha 包含工作区自定义来源");
  assert.equal(rowB.skillCount, 0, "beta 不受 alpha 自定义来源影响");
  assert.equal(rowB.hasCustomSources, false, "beta 未登记自定义来源");

  const wsSnapshot = await core.workspaceSkills(wsA, [wsA, wsB]);
  const wsView = wsSnapshot.roots.find((r) => r.key === addedRel.added[0].id);
  assert.ok(wsView && wsView.skills.length === 2, "workspaceSkills 返回工作区自定义来源技能");
  assert.equal(wsView.skills.find((s) => s.name === "shared-name")?.winner, true, "工作区自定义来源优先级高于全局 DSH");

  // 6. Provider 注入与正文字段读取：只在 wsA 会话生效，且可读出正文。
  const candidatesA = await core.listProviderCandidates({ cwd: wsA });
  const candidatesB = await core.listProviderCandidates({ cwd: wsB });
  const sharedCandA = candidatesA.find((c) => c.name === "shared-name");
  assert.equal(sharedCandA?.locator?.rootKey, addedRel.added[0].id, "wsA 会话优先选用工作区自定义来源");
  assert.ok(candidatesA.some((c) => c.name === "agent-alpha"), "wsA 会话可调用工作区自定义来源技能");
  assert.ok(!candidatesB.some((c) => c.name === "agent-alpha"), "wsB 会话看不到 wsA 自定义来源技能");
  const loadedSkill = await core.getProviderSkill(candidatesA.find((c) => c.name === "agent-alpha"), { cwd: wsA });
  assert.ok(loadedSkill && loadedSkill.content.includes("agent-alpha body"), "getProviderSkill 可读取工作区自定义来源正文");

  // 7. 策略启停、单技能禁用、分类、备注写入 state.json 后重载不触发 fail-closed。
  const customId = addedRel.added[0].id;
  const disabledSkill = await core.setSkillEnabled(customRootA, "agent-alpha", false);
  assert.notEqual(disabledSkill?.ok, false, "工作区自定义来源单技能可停用");
  const cat = await core.createCategory(customId, "定制分组", undefined, { projectCwds: [wsA] });
  assert.notEqual(cat?.ok, false, "工作区自定义来源可建分类");
  const noted = await core.setSkillNote(customId, "agent-alpha", "自定义备注", undefined, { projectCwds: [wsA] });
  assert.notEqual(noted?.ok, false, "工作区自定义来源可加备注");
  const disabledSource = await core.setSourceEnabled(customId, false, undefined, { projectCwds: [wsA] });
  assert.notEqual(disabledSource?.ok, false, "工作区自定义来源可整组停用");
  const stateAfterPolicy = await core.state({ projectCwds: [wsA] });
  assert.equal(
    stateAfterPolicy.warnings.some((w) => w.code === "warning.state.invalid"),
    false,
    "state.json 不得进入 fail-closed",
  );
  const candidatesAfterDisable = await core.listProviderCandidates({ cwd: wsA });
  assert.equal(
    candidatesAfterDisable.find((c) => c.name === "agent-alpha")?.invocation?.modelInvocable,
    false,
    "停用工作区自定义来源后技能在会话中被禁用",
  );
  await core.setSourceEnabled(customId, true, undefined, { projectCwds: [wsA] });

  // 8. 重复幂等与防重叠 / 越界校验。
  const dup = await core.addCustomSources({ path: ".my-agent/skills" }, { projectRoot: wsA });
  assert.equal(dup.ok, true);
  assert.equal(dup.added.length, 0, "同工作区同目录幂等跳过");

  await mkdir(join(wsA, ".dsh", "skills"), { recursive: true });
  const overlapDsh = await core.addCustomSources({ path: ".dsh/skills" }, { projectRoot: wsA });
  assert.equal(overlapDsh.ok, false);
  assert.equal(overlapDsh.code, "error.rootPath.overlap", "与工作区 .dsh/skills 重叠必须拒绝");

  const overlapBuiltin = await core.addCustomSources({ path: ".claude/skills" }, { projectRoot: wsA });
  assert.equal(overlapBuiltin.ok, false);
  assert.equal(overlapBuiltin.code, "error.rootPath.overlap", "与工作区已有 .claude/skills 重叠必须拒绝");

  const overlapGlobal = await core.addCustomSources({ path: join(process.env.DSH_HOME, "skills") }, { projectRoot: wsA });
  assert.equal(overlapGlobal.ok, false);
  assert.equal(overlapGlobal.code, "error.rootPath.overlap", "与全局来源重叠必须拒绝");

  const overlapReserved = await core.addCustomSources({ path: core.managerHomePath() }, { projectRoot: wsA });
  assert.equal(overlapReserved.ok, false);
  assert.equal(overlapReserved.code, "error.rootPath.reserved", "与管理器状态目录重叠必须拒绝");

  const blankPath = await core.addCustomSources({ path: "   " }, { projectRoot: wsA });
  assert.equal(blankPath.ok, false);

  // 9. 更新 / setRootPath / 跨工作区防护 / 目录消失告警。
  const movedAlpha = join(tmp, "moved-alpha-agent");
  await makeSkill(movedAlpha, "moved-alpha-skill");
  const crossUpdate = await core.updateCustomSource(customId, { label: "Hack" }, { projectRoot: wsB });
  assert.equal(crossUpdate.ok, false);
  assert.equal(crossUpdate.code, "error.customSource.unknown", "跨工作区修改自定义来源必须拒绝");

  const relUpdate = await core.setRootPath(customId, movedAlpha, { projectRoot: wsA });
  assert.equal(relUpdate.ok, true, "setRootPath 可更新工作区自定义来源目录");
  assert.equal(
    (await core.workspaceSkills(wsA, [wsA])).roots.find((r) => r.key === customId)?.skills?.[0]?.name,
    "moved-alpha-skill",
  );

  // 目录消失仍保留来源并报 warning.rootPath.missing。
  await rm(movedAlpha, { recursive: true, force: true });
  const missingState = await core.workspaceSkills(wsA, [wsA]);
  const missingRoot = missingState.roots.find((r) => r.key === customId);
  assert.equal(missingRoot?.exists, false, "目录消失后工作区自定义来源仍应返回以便修复或移除");
  assert.ok(missingState.warnings.some((w) => w.code === "warning.rootPath.missing"), "目录消失应产出 missing 告警");

  // 10. 移除工作区自定义来源并清理 raw state.json；损坏状态进入 fail-closed 时不覆盖 state.json。
  const crossRemove = await core.removeCustomSource(customId, { projectRoot: wsB });
  assert.equal(crossRemove.ok, false);
  assert.equal(crossRemove.code, "error.customSource.unknown", "跨工作区移除必须拒绝");

  const removed = await core.removeCustomSource(customId, { projectRoot: wsA });
  assert.equal(removed.ok, true);
  const rawStateAfter = JSON.parse(await readFile(join(process.env.DSH_HOME, "skills-manager", "state.json"), "utf8"));
  assert.equal(rawStateAfter.sources?.[customId], undefined, "移除后应清理 state.sources");
  assert.equal(rawStateAfter.disabledSkills?.[customId], undefined, "移除后应清理 state.disabledSkills");
  assert.equal(rawStateAfter.customNotes?.[customId], undefined, "移除后应清理 state.customNotes");
  assert.equal(rawStateAfter.categories?.[customId], undefined, "移除后应清理 state.categories");

  // 10.5 roots.json 重载往返 & fail-closed 下不覆盖损坏的 state.json。
  const roundTripAdd = await core.addCustomSources({ path: ".my-agent/skills", label: "RoundTrip" }, { projectRoot: wsA });
  assert.equal(roundTripAdd.ok, true);
  const roundTripId = roundTripAdd.added[0].id;
  const reloaded = core.reloadRootPathOverrides();
  assert.equal(reloaded.warnings.length, 0, "重载有效 projectCustomSources 不应产生告警");
  assert.ok(
    reloaded.projectCustomSources.some((item) => item.id === roundTripId),
    "reloadRootPathOverrides 后应读回 projectCustomSources",
  );
  assert.ok(
    (await core.projectRoots([wsA])).some((root) => root.key === roundTripId),
    "重载后 projectRoots 仍能识别该工作区自定义来源",
  );

  // 写入一个 schema 非法（sources 类型错误）但带 customNotes 的 state.json（fail-closed）
  const stateFile = join(process.env.DSH_HOME, "skills-manager", "state.json");
  const corruptStateContent = JSON.stringify({ version: 1, sources: "corrupt", customNotes: { [roundTripId]: { "agent-alpha": "keep me" } } }, null, 2);
  await writeFile(stateFile, corruptStateContent, "utf8");
  const removedUnderFailClosed = await core.removeCustomSource(roundTripId, { projectRoot: wsA });
  assert.equal(removedUnderFailClosed.ok, true, "fail-closed 时仍应允许移除 roots.json 来源登记");
  assert.equal(await readFile(stateFile, "utf8"), corruptStateContent, "fail-closed 状态下 cleanupRemovedSourceState 不得覆写损坏的 state.json");
  await rm(stateFile, { force: true });

  // 11. 单工作区上限 32 条。
  await clearConfig();
  const many = [];
  for (let i = 0; i < 32; i++) {
    const dir = join(tmp, "cap", `s${i}`);
    await makeSkill(dir, `cap-${i}`);
    many.push({ path: dir, label: `Cap ${i}` });
  }
  const bulkAdd = await core.addCustomSources(many, { projectRoot: wsA });
  assert.equal(bulkAdd.ok, true, "单工作区允许最多 32 条自定义来源");
  const overDir = join(tmp, "cap", "over");
  await makeSkill(overDir, "over-skill");
  const overCap = await core.addCustomSources({ path: overDir, label: "Over" }, { projectRoot: wsA });
  assert.equal(overCap.ok, false);
  assert.equal(overCap.code, "error.customSource.limit", "超出 32 条应报 limit 错误");
  await clearConfig();

  // 12. HTTP 路由：带 workspace 走宿主登记校验，缺 workspace 拒绝操作 project-custom 来源。
  const { connection, handler } = createTestFetchBridge();
  let invalidated = 0;
  let registeredEntries = [{ id: "ws-a", title: "alpha", path: wsA }];
  applyHost({
    connection,
    skills: {
      registerProvider(register) {
        register({ invalidate() { invalidated++; } });
        return () => {};
      },
    },
    tools: { register() { return () => {}; } },
    effect(register) { return register(); },
    emit() {},
    get(name) {
      if (name === "workspaceRegistry") return { list: () => registeredEntries };
      return undefined;
    },
  });
  const server = createServer(handler);
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const api = `http://127.0.0.1:${server.address().port}/api/michengai/dsh-skills-manager`;
  const headers = { "content-type": "application/json", "x-dsh-skills-manager": "1" };
  try {
    const scanRes = await fetch(`${api}/custom-source-scan`, {
      method: "POST",
      headers,
      body: JSON.stringify({ path: ".", workspace: wsA }),
    });
    assert.equal(scanRes.status, 200);
    const scanJson = await scanRes.json();
    assert.ok(scanJson.data.candidates.some((c) => c.label === ".my-agent"), "路由层工作区扫描应发现 .my-agent");

    const beforeInv = invalidated;
    const addRes = await fetch(`${api}/custom-source-add`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspace: wsA, sources: [{ path: ".my-agent/skills" }] }),
    });
    assert.equal(addRes.status, 200);
    const addJson = await addRes.json();
    const routeId = addJson.data.added[0].id;
    assert.ok(invalidated > beforeInv, "工作区添加自定义来源应使 provider 缓存失效");

    // 未登记工作区应被拒绝
    const badWsRes = await fetch(`${api}/custom-source-add`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspace: wsB, sources: [{ path: ".my-agent/skills" }] }),
    });
    assert.equal(badWsRes.status, 400);
    assert.equal((await badWsRes.json()).code, "error.workspace.unregistered");

    // 不传 workspace 不能操作 project-custom 来源
    const noWsRemove = await fetch(`${api}/custom-source-remove`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id: routeId }),
    });
    assert.equal(noWsRemove.status, 400);
    assert.equal((await noWsRemove.json()).code, "error.customSource.unknown");

    // /root-path 带 workspace 更新目录
    const movedHttp = join(tmp, "moved-http");
    await makeSkill(movedHttp, "http-moved-skill");
    const rootPathRes = await fetch(`${api}/root-path`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspace: wsA, key: routeId, path: movedHttp }),
    });
    assert.equal(rootPathRes.status, 200);

    const wsSkillsRes = await fetch(`${api}/workspace-skills`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspace: wsA }),
    });
    assert.equal(wsSkillsRes.status, 200);
    const wsSkillsJson = await wsSkillsRes.json();
    assert.equal(
      wsSkillsJson.data.roots.find((r) => r.key === routeId)?.skills?.[0]?.name,
      "http-moved-skill",
    );

    const removeRes = await fetch(`${api}/custom-source-remove`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspace: wsA, id: routeId }),
    });
    assert.equal(removeRes.status, 200);

    // 13. 孤儿检测与清理：工作区取消登记后，/state 应列出孤儿并产出告警，且允许不传 workspace 移除该孤儿。
    const orphanAddRes = await fetch(`${api}/custom-source-add`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspace: wsA, sources: [{ path: ".my-agent/skills", label: "Orphan Agent" }] }),
    });
    assert.equal(orphanAddRes.status, 200);
    const orphanId = (await orphanAddRes.json()).data.added[0].id;
    registeredEntries = [];

    const orphanStateRes = await fetch(`${api}/state`);
    assert.equal(orphanStateRes.status, 200);
    const orphanStateJson = await orphanStateRes.json();
    assert.ok(
      Array.isArray(orphanStateJson.data.orphanedProjectCustomSources) &&
      orphanStateJson.data.orphanedProjectCustomSources.some((item) => item.id === orphanId),
      "/state 应返回未对齐任何可用工作区的孤儿来源",
    );
    assert.ok(
      orphanStateJson.data.warnings.some((w) => w.code === "warning.customSource.orphan"),
      "/state 应在检测到孤儿工作区自定义来源时给出告警",
    );

    const orphanRemoveRes = await fetch(`${api}/custom-source-remove`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id: orphanId }),
    });
    assert.equal(orphanRemoveRes.status, 200, "原工作区已取消登记时应允许不传 workspace 清理孤儿条目");

    const afterOrphanRemove = await (await fetch(`${api}/state`)).json();
    assert.equal(
      (afterOrphanRemove.data.orphanedProjectCustomSources || []).length,
      0,
      "清理后孤儿列表应清空",
    );

    // 14. 失效目录与配置漂移重叠（被 projectSourceSafe 拦截）的工作区自定义来源仍保留 hasCustomSources: true。
    const missingDir = join(wsB, ".missing-custom", "skills");
    await mkdir(missingDir, { recursive: true });
    const addedMissing = await core.addCustomSources(
      [{ path: ".missing-custom/skills", label: "Missing" }],
      { projectRoot: wsB },
    );
    assert.equal(addedMissing.ok, true);
    const missingSourceId = addedMissing.added[0].id;
    await rm(missingDir, { recursive: true, force: true });
    const missingListed = await core.listWorkspaces([wsB]);
    const missingRowB = missingListed.find((r) => r.projectRoot === wsB);
    assert.equal(missingRowB?.available, true);
    assert.equal(missingRowB?.skillCount, 0);
    assert.equal(missingRowB?.hasCustomSources, true, "自定义来源目录不存在时仍保留 hasCustomSources=true");

    const userDshRoot = join(process.env.DSH_HOME, "skills");
    const wsBPrefix = missingSourceId.slice(0, missingSourceId.lastIndexOf(":") + 1);
    await writeFile(
      core.rootPathConfigPath(),
      JSON.stringify({
        version: 1,
        paths: {},
        customSources: [],
        projectCustomSources: [
          { id: `${wsBPrefix}overlap`, projectRoot: wsB, path: userDshRoot, label: "Overlap" },
        ],
      }, null, 2),
      "utf8",
    );
    core.reloadRootPathOverrides();
    const filteredRootsB = await core.projectRoots([wsB]);
    assert.equal(filteredRootsB.some((r) => r.custom === true), false, "重叠路径应被 projectSourceSafe 过滤");
    const overlapListed = await core.listWorkspaces([wsB]);
    const overlapRowB = overlapListed.find((r) => r.projectRoot === wsB);
    assert.equal(overlapRowB?.hasCustomSources, true, "即使来源被安全过滤拦截，仍按配置保留 hasCustomSources=true");
    await clearConfig();
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
  console.log("project-custom-sources tests passed");
} finally {
  await rm(tmp, { recursive: true, force: true });
}
