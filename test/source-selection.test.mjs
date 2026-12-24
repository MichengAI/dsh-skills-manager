// Issue #123 方案 B：来源关闭后按需启用（核心策略、路由、真实调用、工作区隔离与生命周期回归）
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, stat } from "node:fs/promises";
import { promises as fsPromises } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createTestFetchBridge } from "./fixtures/test-fetch-server.mjs";

const req = createRequire(createRequire(import.meta.url).resolve("@deepseek-ai/dsh-web-app/package.json"));
const load = (name) => import(pathToFileURL(req.resolve(name)).href);

async function makeSkill(root, name, { description = "fixture desc", body = "fixture body", extra = "" } = {}) {
  const dir = join(root, name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n${extra}---\n${body}\n`,
    "utf8",
  );
  return dir;
}

async function createIsolatedEnv(prefix) {
  const base = await mkdtemp(join(tmpdir(), prefix));
  const env = {
    USERPROFILE: process.env.USERPROFILE,
    HOME: process.env.HOME,
    DSH_HOME: process.env.DSH_HOME,
    DSH_AGENTS_HOME: process.env.DSH_AGENTS_HOME,
    DSH_CODEX_HOME: process.env.DSH_CODEX_HOME,
    DSH_CLAUDE_HOME: process.env.DSH_CLAUDE_HOME,
    DSH_GEMINI_HOME: process.env.DSH_GEMINI_HOME,
    DSH_OPENCODE_HOME: process.env.DSH_OPENCODE_HOME,
    DSH_CURSOR_HOME: process.env.DSH_CURSOR_HOME,
    DSH_COPILOT_HOME: process.env.DSH_COPILOT_HOME,
    DSH_SKILLS_MANAGER_SKIP_PROBE: process.env.DSH_SKILLS_MANAGER_SKIP_PROBE,
  };
  process.env.USERPROFILE = process.env.HOME = join(base, "user");
  process.env.DSH_HOME = join(base, "home");
  process.env.DSH_AGENTS_HOME = join(base, "user", ".agents");
  process.env.DSH_SKILLS_MANAGER_SKIP_PROBE = "1";
  for (const key of ["CODEX", "CLAUDE", "GEMINI", "OPENCODE", "CURSOR", "COPILOT"]) {
    process.env[`DSH_${key}_HOME`] = join(base, `configured-${key.toLowerCase()}`);
  }
  const restore = async () => {
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(base, { recursive: true, force: true });
  };
  return { base, restore };
}

test("核心状态与策略：常规关 B → 关来源 → 按需只选 B → 重读 → 取消 → 恢复常规且原列表逐项不变", async () => {
  const { base, restore } = await createIsolatedEnv("dssm-sel-core-");
  const core = await import(`../lib/core.js?core=${Date.now()}`);
  try {
    await core.reloadRootPathOverrides();
    const wb = core.userRoots().find((r) => r.key === "workbuddy");
    assert.ok(wb, "workbuddy 来源存在");
    await makeSkill(wb.path, "alpha-a", { body: "body A" });
    await makeSkill(wb.path, "beta-b", { body: "body B" });
    await makeSkill(wb.path, "gamma-c", { body: "body C" });

    // 常规开启：启用 A、禁用 B（C 默认开启）
    await core.setSkillEnabled(wb, "alpha-a", true);
    await core.setSkillEnabled(wb, "beta-b", false);
    const normalBefore = (await core.readManagerState()).state;
    assert.deepEqual(normalBefore.enabledSkills.workbuddy, ["alpha-a"]);
    assert.deepEqual(normalBefore.disabledSkills.workbuddy, ["beta-b"]);

    // 关来源
    const offRes = await core.setSourceEnabled("workbuddy", false);
    assert.equal(offRes.enabled, false);
    const offSnap = await core.state();
    const wbOff = offSnap.roots.find((r) => r.key === "workbuddy");
    assert.equal(wbOff.enabled, false);
    assert.equal(wbOff.selectionCount, 0, "策略可写且支持按需启用的来源无选择时返回 selectionCount: 0");
    assert.equal(wbOff.unavailableSelectionCount, 0);
    // 历史显式启用 alpha-a 不能穿透关闭来源
    assert.equal(wbOff.skills.find((s) => s.name === "alpha-a").enabled, false);
    assert.equal(wbOff.skills.find((s) => s.name === "beta-b").enabled, false);
    assert.equal(wbOff.skills.find((s) => s.name === "gamma-c").enabled, false);

    // 仅按需选中 beta-b（与常规 disabledSkills 同名，临时生效但不修改常规列表）
    assert.equal(typeof core.setSkillSelection, "function", "应导出 setSkillSelection");
    const selRes = await core.setSkillSelection(wb, "beta-b", true);
    assert.deepEqual(selRes, { root: "workbuddy", name: "beta-b", enabled: true });

    // 重读磁盘确认持久化且常规列表逐项不变
    const afterSelState = (await core.readManagerState()).state;
    assert.equal(afterSelState.sources.workbuddy, false);
    assert.deepEqual(afterSelState.enabledSkills.workbuddy, ["alpha-a"], "常规 enabledSkills 不可被修改");
    assert.deepEqual(afterSelState.disabledSkills.workbuddy, ["beta-b"], "常规 disabledSkills 不可被修改");
    assert.deepEqual(afterSelState.sourceSelections?.workbuddy, {
      rootPath: resolve(wb.path),
      names: ["beta-b"],
    });

    const onDemandSnap = await core.state();
    const wbOnDemand = onDemandSnap.roots.find((r) => r.key === "workbuddy");
    assert.equal(wbOnDemand.enabled, false, "RootView.enabled 在按需态仍为 false");
    assert.equal(wbOnDemand.selectionCount, 1);
    assert.equal(wbOnDemand.skills.find((s) => s.name === "beta-b").enabled, true);
    assert.equal(wbOnDemand.skills.find((s) => s.name === "beta-b").selectedWhileOff, true);
    assert.equal(wbOnDemand.skills.find((s) => s.name === "alpha-a").enabled, false);
    assert.equal(wbOnDemand.skills.find((s) => s.name === "gamma-c").enabled, false);

    // 新发现技能保持关闭
    await makeSkill(wb.path, "delta-new", { body: "body NEW" });
    const afterNewSnap = await core.state();
    const wbAfterNew = afterNewSnap.roots.find((r) => r.key === "workbuddy");
    assert.equal(wbAfterNew.selectionCount, 1);
    assert.equal(wbAfterNew.skills.find((s) => s.name === "delta-new").enabled, false);

    // 按需态下禁止直接调用 setSourceEnabled(..., true)
    const staleEnable = await core.setSourceEnabled("workbuddy", true);
    assert.equal(staleEnable.ok, false);
    assert.equal(staleEnable.code, "error.policy.modeChanged");

    // 重复选中 beta-b 幂等不翻转
    const dupSel = await core.setSkillSelection(wb, "beta-b", true);
    assert.deepEqual(dupSel, { root: "workbuddy", name: "beta-b", enabled: true });

    // 取消 beta-b 回到已关闭态，原禁用记录仍在
    await core.setSkillSelection(wb, "beta-b", false);
    const clearedState = (await core.readManagerState()).state;
    assert.equal(clearedState.sourceSelections?.workbuddy, undefined, "取消最后一项移除空记录");
    assert.deepEqual(clearedState.disabledSkills.workbuddy, ["beta-b"]);
    assert.deepEqual(clearedState.enabledSkills.workbuddy, ["alpha-a"]);

    // 重新选中 beta-b，再通过 setSourceEnabled(false) 一次清空
    await core.setSkillSelection(wb, "beta-b", true);
    await core.setSourceEnabled("workbuddy", false);
    assert.equal((await core.readManagerState()).state.sourceSelections?.workbuddy, undefined, "已关闭态下关总开关仍须清空选择");

    // 从无选择的关闭态恢复常规配置：A 开、B 关
    const restoreRes = await core.setSourceEnabled("workbuddy", true);
    assert.equal(restoreRes.enabled, true);
    const restoredSnap = await core.state();
    const wbRestored = restoredSnap.roots.find((r) => r.key === "workbuddy");
    assert.equal(wbRestored.enabled, true);
    assert.equal(wbRestored.selectionCount, 0);
    assert.equal(wbRestored.skills.find((s) => s.name === "alpha-a").enabled, true);
    assert.equal(wbRestored.skills.find((s) => s.name === "beta-b").enabled, false);
    assert.equal(wbRestored.skills.find((s) => s.name === "gamma-c").enabled, true);
  } finally {
    await restore();
  }
});

test("老配置与损坏状态校验：保留未打开工作区/非活动预设记录；常规启用时忽略残留并丢弃；损坏拒写", async () => {
  const { restore } = await createIsolatedEnv("dssm-sel-schema-");
  const core = await import(`../lib/core.js?schema=${Date.now()}`);
  try {
    await core.reloadRootPathOverrides();
    const statePath = core.managerStatePath();
    await mkdir(join(process.env.DSH_HOME, "skills-manager"), { recursive: true });
    const baseState = (await core.readManagerState()).state;
    const unopenedProjKey = "project-codex:0123456789abcdef";
    const inactivePresetKey = "preset-custom-agent";
    const wb = core.userRoots().find((r) => r.key === "workbuddy");
    const doc = {
      ...baseState,
      sources: {
        ...baseState.sources,
        workbuddy: true,
        [unopenedProjKey]: false,
        [inactivePresetKey]: false,
      },
      sourceSelections: {
        // 常规已开启来源的残留选择：读时忽略、下次保存丢弃
        workbuddy: { rootPath: resolve(wb.path), names: ["leftover-b", "leftover-a", "leftover-a"] },
        // 未打开工作区与非活动自定义预设：必须保留并去重排序
        [unopenedProjKey]: { rootPath: resolve(join(tmpdir(), "unopened-proj", ".codex", "skills")), names: ["z-skill", "a-skill", "a-skill"] },
        [inactivePresetKey]: { rootPath: resolve(join(tmpdir(), "inactive-preset", "skills")), names: ["p-two", "p-one"] },
      },
    };
    await writeFile(statePath, JSON.stringify(doc, null, 2), "utf8");
    const read1 = await core.readManagerState();
    assert.equal(read1.writable, true, "合法 sourceSelections 不应导致 state.json 失效");
    assert.equal(read1.state.sourceSelections?.workbuddy, undefined, "常规启用来源残留选择应被丢弃");
    assert.deepEqual(read1.state.sourceSelections?.[unopenedProjKey]?.names, ["a-skill", "z-skill"]);
    assert.deepEqual(read1.state.sourceSelections?.[inactivePresetKey]?.names, ["p-one", "p-two"]);

    // 触发一次普通写入后未打开工作区与非活动预设记录仍保留
    await core.setSourceEnabled("ccswitch", false);
    const rawAfter = JSON.parse(await readFile(statePath, "utf8"));
    assert.equal(rawAfter.sourceSelections.workbuddy, undefined);
    assert.deepEqual(rawAfter.sourceSelections[unopenedProjKey].names, ["a-skill", "z-skill"]);
    assert.deepEqual(rawAfter.sourceSelections[inactivePresetKey].names, ["p-one", "p-two"]);

    // 损坏的 sourceSelections：必须 fail-closed（warning.state.invalid & writable: false & 拒写）
    const badDocs = [
      { ...baseState, sourceSelections: "bad" },
      { ...baseState, sourceSelections: { workbuddy: { rootPath: "relative/path", names: ["a"] } } },
      { ...baseState, sourceSelections: { workbuddy: { rootPath: resolve(wb.path), names: ["../escape"] } } },
      { ...baseState, sourceSelections: { workbuddy: null } },
    ];
    for (const bad of badDocs) {
      await writeFile(statePath, JSON.stringify(bad, null, 2), "utf8");
      const r = await core.readManagerState();
      assert.equal(r.writable, false, "损坏 sourceSelections 必须拒写");
      assert.equal(r.warning?.code, "warning.state.invalid");
      const w = await core.setSkillSelection(wb, "a", true);
      assert.equal(w.ok, false);
      assert.equal(w.code, "error.state.invalid");
    }
  } finally {
    await restore();
  }
});

test("真实 skill.execute 与同名副本优先级：未选不新增阻断、选中可调用、仅手动/非法声明/被覆盖/链接别名", async () => {
  const { base, restore } = await createIsolatedEnv("dssm-sel-exec-");
  const core = await import(`../lib/core.js?exec=${Date.now()}`);
  const bundled = join(base, "bundled");
  await mkdir(bundled, { recursive: true });
  const { Context } = await load("@deepseek-ai/cordis");
  const { SkillRegistry, isUserInvocable, isModelInvocable } = await load("@deepseek-ai/dsh-skill");
  const { createScope } = await load("@deepseek-ai/dsh-scope");
  const { FileSystemSkillProvider } = await load("@deepseek-ai/dsh-skill-filesystem");
  const toolmod = await load("@deepseek-ai/dsh-tool-skill");

  let ctx, registry, harness, scope;
  try {
    await core.reloadRootPathOverrides();
    const wb = core.userRoots().find((r) => r.key === "workbuddy");
    const cc = core.userRoots().find((r) => r.key === "ccswitch");
    const agents = core.userRoots().find((r) => r.key === "agents");

    await makeSkill(bundled, "shared-plugin", { body: "PLUGIN BODY" });
    await makeSkill(wb.path, "shared-plugin", { body: "WB SHARED BODY" });
    await makeSkill(wb.path, "wb-only", { body: "WB ONLY BODY" });
    await makeSkill(wb.path, "wb-manual", { body: "WB MANUAL BODY", extra: "disable-model-invocation: true\n" });
    await makeSkill(wb.path, "wb-bad-policy", { body: "BAD", extra: "disable-model-invocation: maybe\n" });
    await makeSkill(wb.path, "wb-override", { body: "WB LOWER" });
    await makeSkill(cc.path, "wb-override", { body: "CC HIGHER" });

    // 链接别名：agents 软链指向 wb 的 wb-alias-src
    const aliasSrc = await makeSkill(wb.path, "wb-alias-src", { body: "ALIAS SRC" });
    await mkdir(agents.path, { recursive: true });
    await symlink(aliasSrc, join(agents.path, "wb-alias-src"), process.platform === "win32" ? "junction" : "dir");

    await core.setSourceEnabled("workbuddy", false);
    await core.setSourceEnabled("ccswitch", true);
    await core.setSourceEnabled("agents", false);

    ctx = new Context();
    registry = ctx.plugin(SkillRegistry);
    await registry.await();
    let invalidate, tool;
    const agent = { session: { header: { cwd: base } } };
    harness = ctx.plugin({
      name: "sel-harness",
      inject: ["skills"],
      apply(host) {
        host.skills.registerProvider((control) => new FileSystemSkillProvider(host, control, {
          providerName: "bundled-plugin", includeDefaultRoots: true, bundledSkillDir: bundled, watch: false,
        }));
        scope = createScope(host, agent);
        scope.ctx.skills.registerProvider((control) => {
          invalidate = control.invalidate;
          return { name: "dsh-skills-manager-external", list: core.listProviderCandidates, get: core.getProviderSkill };
        });
        toolmod.apply({
          skills: host.skills,
          tools: { register(t) { tool = t; } },
          workingDirectory: { ensure: async () => base, environment: () => undefined, host: () => undefined },
          get: () => undefined,
          on() {},
        });
      },
    });
    await harness.await();
    const listOf = async (name) => {
      invalidate();
      return (await ctx.skills.list({ cwd: base, scope: agent })).find((s) => s.name === name);
    };
    const exec = (name) => tool.execute({ name }, { agent, signal: new AbortController().signal });

    // 1. 未选中 workbuddy 副本不遮蔽 bundled 插件
    assert.equal((await listOf("shared-plugin")).provider, "bundled-plugin");
    const pluginOut = await exec("shared-plugin");
    assert.ok(JSON.stringify(pluginOut).includes("PLUGIN BODY"));

    // 2. 选中 wb-only 后可真实调用
    await core.setSkillSelection(wb, "wb-only", true);
    assert.equal((await listOf("wb-only")).source, "agent-workbuddy");
    const wbOut = await exec("wb-only");
    assert.ok(JSON.stringify(wbOut).includes("WB ONLY BODY"));

    // 3. 仅手动技能选中后仍不可模型调用，但用户可调用
    await core.setSkillSelection(wb, "wb-manual", true);
    const manual = await listOf("wb-manual");
    assert.equal(isUserInvocable(manual), true);
    assert.equal(isModelInvocable(manual), false);
    await assert.rejects(() => exec("wb-manual"), /not available for model invocation/);

    // 4. 调用声明非法禁止新增选择
    const badRes = await core.setSkillSelection(wb, "wb-bad-policy", true);
    assert.equal(badRes.ok, false);
    assert.equal(badRes.code, "error.skill.notLoadable");

    // 5. 选择低优先级副本不能抢占高优先级 ccswitch 副本，且 selectedWhileOff 仍为 true
    await core.setSkillSelection(wb, "wb-override", true);
    assert.equal((await listOf("wb-override")).source, "agent-ccswitch");
    const snap = await core.state();
    const wbCopy = snap.roots.find((r) => r.key === "workbuddy").skills.find((s) => s.name === "wb-override");
    assert.equal(wbCopy.selectedWhileOff, true);
    assert.equal(wbCopy.shadowedBy?.root, "ccswitch");

    // 6. 选中 wb-alias-src 不会通过链接别名开启关闭中的 agents 副本（但 wb 本身选中生效；若取消 wb 选中则 agents 仍保持关闭）
    const wbAliasRes = await core.setSkillSelection(wb, "wb-alias-src", true);
    // 注：路径去重后 wb-alias-src 可能归属更高优先级 agents，验证不会意外穿透开启 agents！
    if (wbAliasRes.ok === false) {
      assert.equal(wbAliasRes.code, "error.skill.notFound", "被路径去重归入更高优先级来源时不得选中");
    }
    assert.equal((await core.readManagerState()).state.sourceSelections?.agents, undefined, "链接别名不得产生 agents 选择");
  } finally {
    await scope?.dispose();
    await harness?.dispose();
    await registry?.dispose();
    await restore();
  }
});

test("路由与并发门禁：policyMode 校验、过期请求冲突、项目隔离、失效选择清空、空目录保留与后台安装不产生选择", async () => {
  const { base, restore } = await createIsolatedEnv("dssm-sel-routes-");
  const core = await import(`../lib/core.js?routes=${Date.now()}`);
  const { apply } = await import(`../lib/index.js?routes=${Date.now()}`);
  let server;
  try {
    await core.reloadRootPathOverrides();
    const wb = core.userRoots().find((r) => r.key === "workbuddy");
    await makeSkill(wb.path, "wb-skill-1");

    const projA = join(base, "work", "proj-a");
    const projB = join(base, "work", "proj-b");
    await mkdir(join(projA, ".git"), { recursive: true });
    await mkdir(join(projB, ".git"), { recursive: true });
    const projAClaude = join(projA, ".claude", "skills");
    await makeSkill(projAClaude, "proj-a-skill");
    const registered = [
      { id: "ws-a", title: "proj-a", path: projA },
      { id: "ws-b", title: "proj-b", path: projB },
    ];
    const { connection, handler } = createTestFetchBridge();
    let invalidated = 0;
    apply({
      connection,
      effect(fn) { return fn(); },
      skills: { registerProvider(reg) { reg({ invalidate() { invalidated++; } }); return () => {}; } },
      emit() {},
      get(name) { return name === "workspaceRegistry" ? { list: () => registered } : undefined; },
    });
    server = createServer(handler);
    await new Promise((res) => server.listen(0, "127.0.0.1", res));
    const api = `http://127.0.0.1:${server.address().port}/api/michengai/dsh-skills-manager`;
    const headers = { "content-type": "application/json", "x-dsh-skills-manager": "1" };
    const post = (p, body) => fetch(api + p, { method: "POST", headers, body: JSON.stringify(body) });
    const get = (p) => fetch(api + p);

    // 1. 非法 policyMode（包括 null）返回 400 error.policy.invalidMode
    for (const badMode of ["", "auto", null, 123, true]) {
      const r = await post("/enable", { root: "workbuddy", name: "wb-skill-1", policyMode: badMode });
      assert.equal(r.status, 400);
      assert.equal((await r.json()).code, "error.policy.invalidMode");
    }

    // 2. 来源开启时发 selection 请求 → 400 error.policy.modeChanged
    let r = await post("/enable", { root: "workbuddy", name: "wb-skill-1", policyMode: "selection" });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, "error.policy.modeChanged");

    // 3. 关闭来源后发过期 normal 请求 → 400 error.policy.modeChanged
    assert.equal((await post("/source-disable", { root: "workbuddy" })).status, 200);
    r = await post("/enable", { root: "workbuddy", name: "wb-skill-1", policyMode: "normal" });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, "error.policy.modeChanged");

    // 4. 正确 selection 请求生效并触发 afterWrite
    const invBefore = invalidated;
    r = await post("/enable", { root: "workbuddy", name: "wb-skill-1", policyMode: "selection" });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, data: { root: "workbuddy", name: "wb-skill-1", enabled: true } });
    assert.ok(invalidated > invBefore, "成功后触发 afterWrite 刷新");

    // 5. 有选择时发 source-enable → 400 error.policy.modeChanged
    r = await post("/source-enable", { root: "workbuddy" });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).code, "error.policy.modeChanged");

    // 6. 已选技能文件消失后，state 标为 unavailableSelectionCount=1，仍允许 disable 清空
    await rm(join(wb.path, "wb-skill-1"), { recursive: true });
    const missingSnap = (await (await get("/state")).json()).data;
    const wbMissing = missingSnap.roots.find((item) => item.key === "workbuddy");
    assert.equal(wbMissing.selectionCount, 1);
    assert.equal(wbMissing.unavailableSelectionCount, 1);
    r = await post("/disable", { root: "workbuddy", name: "wb-skill-1", policyMode: "selection" });
    assert.equal(r.status, 200);
    assert.equal((await (await get("/state")).json()).data.roots.find((item) => item.key === "workbuddy").selectionCount, 0);

    // 7. 项目隔离与空目录 hasSkillSelections
    const projARoot = (await core.projectRoots([projA])).find((item) => item.kind === "project-claude");
    assert.equal((await post("/source-disable", { root: projARoot.key, workspace: projA })).status, 200);
    // 用错工作区 projB 操作 projA 的来源必须拒绝
    const wrongWs = await post("/enable", { root: projARoot.key, name: "proj-a-skill", policyMode: "selection", workspace: projB });
    assert.equal(wrongWs.status, 400);
    // 正确工作区选中
    assert.equal((await post("/enable", { root: projARoot.key, name: "proj-a-skill", policyMode: "selection", workspace: projA })).status, 200);
    // 删除项目技能文件（目录保留但 0 技能）后，GET /workspaces 仍应返回 hasSkillSelections: true 且 skillCount: 0
    await rm(join(projAClaude, "proj-a-skill"), { recursive: true });
    const wsList = (await (await get("/workspaces")).json()).data.items;
    const rowA = wsList.find((item) => item.projectRoot === resolve(projA));
    const rowB = wsList.find((item) => item.projectRoot === resolve(projB));
    assert.equal(rowA.skillCount, 0, "选择数不应加进 skillCount");
    assert.equal(rowA.hasSkillSelections, true, "有保存选择的空工作区应标 hasSkillSelections: true");
    assert.equal(rowB.hasSkillSelections, false, "未选择条目的空工作区应为 hasSkillSelections: false");

    // 8. 常规路径 setSkillEnabled（供 repositories.ts 安装/恢复使用）在来源关闭时绝不产生 sourceSelections
    const cc = core.userRoots().find((item) => item.key === "ccswitch");
    await makeSkill(cc.path, "install-sim");
    await core.setSourceEnabled("ccswitch", false);
    await core.setSkillEnabled(cc, "install-sim", true);
    assert.equal((await core.readManagerState()).state.sourceSelections?.ccswitch, undefined, "默认 setSkillEnabled 不产生选择");

    // 9. 更改外部来源目录后清理旧选择
    const altWb = join(base, "alt-wb-skills");
    await makeSkill(wb.path, "moved-skill");
    await mkdir(altWb, { recursive: true });
    await core.setSourceEnabled("workbuddy", false);
    await core.setSkillSelection(wb, "moved-skill", true);
    const rootRes = await core.setRootPath("workbuddy", altWb);
    assert.equal(rootRes.ok, true);
    assert.equal((await core.readManagerState()).state.sourceSelections?.workbuddy, undefined, "改路径成功后应清理旧选择");

    // 10. setCategoryEnabled 保持常规语义，绝不读写 sourceSelections
    await core.setRootPath("workbuddy", wb.path);
    await core.setSourceEnabled("workbuddy", false);
    await core.setCategoryEnabled("workbuddy", "*", true);
    assert.equal((await core.readManagerState()).state.sourceSelections?.workbuddy, undefined, "分类批量操作不写选择");
  } finally {
    server?.close();
    await restore();
  }
});

test("[P2-1] 项目内置来源目录被删除后：仍保留清空/撤销入口，默认 projectRoots 不受影响，重建目录不复活", async () => {
  const { base, restore } = await createIsolatedEnv("dssm-sel-deleted-proj-");
  const core = await import(`../lib/core.js?deletedProj=${Date.now()}`);
  const { apply } = await import(`../lib/index.js?deletedProj=${Date.now()}`);
  let server;
  try {
    await core.reloadRootPathOverrides();
    const proj = join(base, "work", "proj-del");
    const claudeSkills = join(proj, ".claude", "skills");
    await mkdir(join(proj, ".git"), { recursive: true });
    await makeSkill(claudeSkills, "gone-skill");

    const registered = [{ id: "ws-del", title: "proj-del", path: proj }];
    const { connection, handler } = createTestFetchBridge();
    apply({
      connection,
      effect(fn) { return fn(); },
      skills: { registerProvider() { return () => {}; } },
      emit() {},
      get(name) { return name === "workspaceRegistry" ? { list: () => registered } : undefined; },
    });
    server = createServer(handler);
    await new Promise((res) => server.listen(0, "127.0.0.1", res));
    const api = `http://127.0.0.1:${server.address().port}/api/michengai/dsh-skills-manager`;
    const headers = { "content-type": "application/json", "x-dsh-skills-manager": "1" };
    const post = (p, body) => fetch(api + p, { method: "POST", headers, body: JSON.stringify(body) });
    const get = (p) => fetch(api + p);

    const pr = (await core.projectRoots([proj])).find((item) => item.kind === "project-claude");
    assert.ok(pr, "初始存在 project-claude 来源");
    assert.equal((await post("/source-disable", { root: pr.key, workspace: proj })).status, 200);
    assert.equal((await post("/enable", { root: pr.key, name: "gone-skill", policyMode: "selection", workspace: proj })).status, 200);

    // 删除整个 .claude/skills 目录
    await rm(claudeSkills, { recursive: true, force: true });

    // 默认 projectRoots 不应包含不存在的目录（不影响无关扫描路径）
    assert.equal(
      (await core.projectRoots([proj])).some((item) => item.key === pr.key),
      false,
      "默认 projectRoots 不应返回已删除目录",
    );

    // GET /workspaces 仍须保留 hasSkillSelections: true 且 skillCount: 0
    const wsItems = (await (await get("/workspaces")).json()).data.items;
    const row = wsItems.find((item) => item.projectRoot === resolve(proj));
    assert.equal(row.skillCount, 0);
    assert.equal(row.hasSkillSelections, true, "项目来源目录被删除后仍须保留 hasSkillSelections: true");

    // POST /workspace-skills 仍须返回该来源，供界面展示与总开关清空
    const wsDetail = (await (await post("/workspace-skills", { workspace: proj })).json()).data;
    const missingRoot = wsDetail.roots.find((item) => item.key === pr.key);
    assert.ok(missingRoot, "目录删除后 workspace-skills 仍须返回存在按需选择的来源");
    assert.equal(missingRoot.exists, false);
    assert.equal(missingRoot.selectionCount, 1);
    assert.equal(missingRoot.unavailableSelectionCount, 1);

    // 撤销单项必须成功（不再返回 400 error.root.readonly）
    const disRes = await post("/disable", { root: pr.key, name: "gone-skill", policyMode: "selection", workspace: proj });
    assert.equal(disRes.status, 200, "目录删除后仍须允许撤销单项选择");
    assert.equal((await core.readManagerState()).state.sourceSelections?.[pr.key], undefined);

    // 重建目录后验证「总开关清空」路径也不复活
    await makeSkill(claudeSkills, "gone-skill");
    assert.equal((await post("/enable", { root: pr.key, name: "gone-skill", policyMode: "selection", workspace: proj })).status, 200);
    await rm(claudeSkills, { recursive: true, force: true });
    const srcDisRes = await post("/source-disable", { root: pr.key, workspace: proj });
    assert.equal(srcDisRes.status, 200, "目录删除后仍须允许关总开关清空选择");
    assert.equal((await core.readManagerState()).state.sourceSelections?.[pr.key], undefined);

    // 重新建回原目录与技能：旧选择不能静默复活
    await makeSkill(claudeSkills, "gone-skill");
    const recreated = (await (await post("/workspace-skills", { workspace: proj })).json()).data;
    const recreatedRoot = recreated.roots.find((item) => item.key === pr.key);
    assert.equal(recreatedRoot.selectionCount, 0);
    const recreatedSkill = recreatedRoot.skills.find((item) => item.name === "gone-skill");
    assert.equal(recreatedSkill.enabled, false);
    assert.equal(recreatedSkill.selectedWhileOff, undefined);
  } finally {
    server?.close();
    await restore();
  }
});

test("[可选观察] setSkillSelection 幂等重复取消已不存在选项不写盘", async () => {
  const { restore } = await createIsolatedEnv("dssm-sel-nowrite-");
  const core = await import(`../lib/core.js?nowrite=${Date.now()}`);
  try {
    await core.reloadRootPathOverrides();
    const wb = core.userRoots().find((r) => r.key === "workbuddy");
    await makeSkill(wb.path, "keep-skill");
    await makeSkill(wb.path, "drop-skill");
    await core.setSourceEnabled("workbuddy", false);
    await core.setSkillSelection(wb, "keep-skill", true);
    await core.setSkillSelection(wb, "drop-skill", true);

    const statePath = core.managerStatePath();
    await core.setSkillSelection(wb, "drop-skill", false);
    const statBefore = await stat(statePath, { bigint: true });
    await new Promise((r) => setTimeout(r, 25));
    await core.setSkillSelection(wb, "drop-skill", false);
    const statAfter = await stat(statePath, { bigint: true });
    assert.equal(statAfter.ino, statBefore.ino, "幂等重复取消不应替换 state.json（无差异写盘）");
    assert.equal(statAfter.mtimeNs, statBefore.mtimeNs, "幂等重复取消不应更新 state.json mtime");
  } finally {
    await restore();
  }
});

test("[P3-3] cleanupSourceSelection 写失败不回滚主操作但必须记录警告日志", async () => {
  const { base, restore } = await createIsolatedEnv("dssm-sel-cleanup-");
  const core = await import(`../lib/core.js?cleanup=${Date.now()}`);
  const origRename = fsPromises.rename;
  const origWarn = console.warn;
  const warns = [];
  try {
    await core.reloadRootPathOverrides();
    const wb = core.userRoots().find((r) => r.key === "workbuddy");
    await makeSkill(wb.path, "keep-skill");
    await core.setSourceEnabled("workbuddy", false);
    await core.setSkillSelection(wb, "keep-skill", true);

    const statePath = core.managerStatePath();
    const altWb = join(base, "alt-wb-enospc");
    await mkdir(altWb, { recursive: true });
    console.warn = (...args) => { warns.push(args.map(String).join(" ")); };
    fsPromises.rename = async (from, to) => {
      if (String(to).toLowerCase() === resolve(statePath).toLowerCase()) {
        const err = new Error("No space left on device");
        err.code = "ENOSPC";
        throw err;
      }
      return origRename(from, to);
    };
    const res = await core.setRootPath("workbuddy", altWb);
    assert.equal(res.ok, true, "清理失败不应回滚改路径主操作");
    assert.ok(
      warns.some((line) => line.includes("workbuddy") && line.includes("ENOSPC")),
      `清理失败必须输出警告日志，实际 warns=${JSON.stringify(warns)}`,
    );
  } finally {
    fsPromises.rename = origRename;
    console.warn = origWarn;
    await restore();
  }
});
