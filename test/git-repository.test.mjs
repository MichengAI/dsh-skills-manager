// 验证支持多种 Git 托管平台（Gitee、GitLab 等）、加速代理地址及 Git 获取与大小限制。
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { zipSync, strToU8 } from "fflate";
import http from "node:http";

const sandbox = await mkdtemp(join(tmpdir(), "dssm-git-repo-test-"));
process.env.DSH_HOME = join(sandbox, "home");
process.env.USERPROFILE = join(sandbox, "user");

try {
  const { parseGitUrl, fetchGitRepository, skillCheckoutPatterns, probeGitRemote } = await import("../lib/repository-git.js");
  const { parseRepositoryInput, createRepositoryManager } = await import("../lib/repositories.js");
  const { installationSourceKey } = await import("../lib/repository-updates.js");

  // 1. 地址解析测试
  // GitHub 简写与标准地址保持旧结构（不带 url 字段，确保历史 ID 不漂移）
  const ghShort = parseRepositoryInput({ url: "example/skills" });
  assert.deepEqual(ghShort, { owner: "example", name: "skills", ref: "", subdirectory: "" });
  assert.equal(ghShort.url, undefined, "GitHub 简写不携带额外 url 字段");

  const ghStandard = parseRepositoryInput({ url: "https://github.com/Example/Skills/tree/main/skills" });
  assert.deepEqual(ghStandard, { owner: "example", name: "skills", ref: "main", subdirectory: "skills" });
  assert.equal(ghStandard.url, undefined, "GitHub 标准地址保持旧结构");

  // Gitee 仓库地址
  const gitee = parseRepositoryInput({ url: "https://gitee.com/org-name/skill-repo.git" });
  assert.equal(gitee.owner, "org-name");
  assert.equal(gitee.name, "skill-repo");
  assert.equal(gitee.url, "https://gitee.com/org-name/skill-repo.git");

  // GitLab 多层路径
  const gitlab = parseRepositoryInput({ url: "https://gitlab.example.com/team/subgroup/project.git" });
  assert.equal(gitlab.owner, "team/subgroup");
  assert.equal(gitlab.name, "project");
  assert.equal(gitlab.url, "https://gitlab.example.com/team/subgroup/project.git");

  // 加速站前缀地址（例如 gh-proxy）
  const proxyUrl = "https://gh-proxy.com/https://github.com/Unclecheng-li/AI_Animation.git";
  const proxy = parseRepositoryInput({ url: proxyUrl });
  assert.equal(proxy.owner, "unclecheng-li", "加速前缀应正确提取真实 owner，而不是代理协议头");
  assert.equal(proxy.name, "ai_animation", "加速前缀应正确提取真实 name");
  assert.equal(proxy.url, proxyUrl, "保留完整加速代理下载地址");

  // 安全拦截：带凭据、危险协议、非法参数开头
  for (const invalid of [
    "https://user:password123@gitee.com/a/b",
    "https://token@gitlab.com/a/b",
    "-oProxyCommand=calc.exe",
    "ext::sh -c calc",
    "ftp://gitee.com/a/b",
    "javascript:alert(1)",
  ]) {
    assert.throws(() => parseRepositoryInput({ url: invalid }), /仓库|安全|密码/);
  }

  // 2. 本地真实 Git 仓库获取与大小限制测试
  const remoteDir = join(sandbox, "remote-repo");
  await mkdir(join(remoteDir, "skills/test-skill"), { recursive: true });
  execFileSync("git", ["init"], { cwd: remoteDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: remoteDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: remoteDir, stdio: "ignore" });

  const skillDoc = `---\nname: git-test-skill\ndescription: 测试 Git 仓库技能\n---\n## 技能正文\n内容已成功通过 Git 检出。\n`;
  await writeFile(join(remoteDir, "skills/test-skill/SKILL.md"), skillDoc, "utf8");
  await writeFile(join(remoteDir, "skills/test-skill/reference.txt"), "Git 仓库资源数据", "utf8");
  execFileSync("git", ["add", "."], { cwd: remoteDir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "initial commit"], { cwd: remoteDir, stdio: "ignore" });
  execFileSync("git", ["tag", "-a", "v1.0.0", "-m", "version 1.0.0 tag"], { cwd: remoteDir, stdio: "ignore" });
  const realCommitSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: remoteDir, encoding: "utf8" }).trim();

  // 验证 fetchGitRepository 及 Tag 引用解引用为 Commit SHA
  const checkoutDest = join(sandbox, "checkout-target");
  const fetchRes = await fetchGitRepository(
    { owner: "local", name: "remote-repo", ref: "v1.0.0", subdirectory: "", url: remoteDir },
    checkoutDest,
    { maxBytes: 10 * 1024 * 1024 }
  );
  assert.equal(fetchRes.commit, realCommitSha, "Tag 引用正确解引用为对应 Commit SHA");
  assert.equal(fetchRes.defaultBranch, null, "指定 ref 时不记录默认分支");
  assert.equal(await readFile(join(checkoutDest, "skills/test-skill/SKILL.md"), "utf8"), skillDoc);

  // 未指定 ref 时记录默认分支名，供界面显示「默认分支 <分支名>」
  const defaultDest = join(sandbox, "checkout-default");
  const defaultRes = await fetchGitRepository(
    { owner: "local", name: "remote-repo", ref: "", subdirectory: "", url: remoteDir },
    defaultDest,
    { maxBytes: 10 * 1024 * 1024 }
  );
  const defaultBranchName = execFileSync("git", ["symbolic-ref", "--short", "HEAD"], { cwd: remoteDir, encoding: "utf8" }).trim();
  assert.equal(defaultRes.defaultBranch, defaultBranchName, "未指定 ref 时记录远端默认分支名");

  // 验证超限拦截
  const tinyDest = join(sandbox, "checkout-tiny");
  await assert.rejects(
    fetchGitRepository(
      { owner: "local", name: "remote-repo", ref: "", subdirectory: "", url: remoteDir },
      tinyDest,
      { maxBytes: 10 }
    ),
    (err) => err.code === "error.repo.tooLarge" || err.code === "error.repo.transientTooLarge",
    "超出指定大小配额时应抛出 error.repo.tooLarge 或 error.repo.transientTooLarge"
  );

  // 3. createRepositoryManager 完整集成测试（非 GitHub 来源与加速站）
  const manager = createRepositoryManager();

  // 添加不存在的仓库应在 add 阶段被拒绝（本地非联网路径离线探测）
  const fakeLocal = join(sandbox, "non-existent-local-repo-404");
  await assert.rejects(
    manager.add({ url: fakeLocal }),
    /本地 Git 仓库路径不存在|无法访问|不存在|error\.repo/,
    "不存在的本地仓库在 add() 探测阶段即被拦截"
  );

  const addedGitee = await manager.add({
    url: remoteDir,
    subdirectory: "skills",
  });
  assert.equal(addedGitee.name, "remote-repo");
  assert.equal(addedGitee.url, remoteDir);

  await manager.refresh({ id: addedGitee.id });
  const list = await manager.list();
  const foundRepo = list.repositories.find((r) => r.id === addedGitee.id);
  assert.ok(foundRepo, "仓库列表中应存在添加的 Gitee/Git 仓库");
  assert.equal(foundRepo.commit, realCommitSha);
  assert.equal(foundRepo.skills.length, 1);
  assert.equal(foundRepo.skills[0].name, "git-test-skill");

  // 安装技能
  const installed = await manager.install({ id: addedGitee.id, path: "skills/test-skill" });
  assert.equal(installed.name, "git-test-skill");
  const installedSkillFile = join(process.env.DSH_HOME, "skills/git-test-skill/SKILL.md");
  assert.equal(await readFile(installedSkillFile, "utf8"), skillDoc, "已成功安装由 Git 检出的技能内容");

  // 安装来源验证
  const sources = await manager.sources();
  const sourceKey = installationSourceKey(join(process.env.DSH_HOME, "skills"), "git-test-skill");
  assert.ok(sources[sourceKey], "应记录完整的安装来源");
  assert.equal(sources[sourceKey].url, remoteDir);

  // 验证 remove 仓库时清理磁盘快照缓存
  const cacheDir = join(process.env.DSH_HOME, "skills-manager/repository-cache");
  const cacheBeforeRemove = await readdir(cacheDir);
  assert.ok(cacheBeforeRemove.some((name) => name.startsWith(addedGitee.id)), "移除前磁盘上存在快照缓存");
  await manager.remove({ id: addedGitee.id });
  const cacheAfterRemove = await readdir(cacheDir);
  assert.ok(!cacheAfterRemove.some((name) => name.startsWith(addedGitee.id)), "移除后磁盘上的快照缓存已清理");

  // 4. probeGitRemote：所有来源都用 git ls-remote 校验，缺 Git 时给出专用错误码
  await probeGitRemote(remoteDir);
  await assert.rejects(
    probeGitRemote(join(sandbox, "non-existent-remote-for-probe")),
    (err) => err.code === "error.repo.network",
    "不存在的仓库必须抛出 error.repo.network"
  );
  await assert.rejects(
    probeGitRemote(remoteDir, { gitBinary: join(sandbox, "no-such-git-binary") }),
    (err) => err.code === "error.repo.noGit",
    "缺少 Git 时探测直接抛出 error.repo.noGit"
  );

  // 5. 并发 stage 目录隔离测试：pruneCache 不得清理其他仓库在途的 .stage- 目录
  await mkdir(cacheDir, { recursive: true });
  const otherRepoStage = join(cacheDir, ".stage-otherRepoA-inflight");
  const staleOrphanStage = join(cacheDir, ".stage-staleOrphan-old");
  await mkdir(otherRepoStage, { recursive: true });
  await mkdir(staleOrphanStage, { recursive: true });
  const twoHoursAgo = new Date(Date.now() - 2 * 3600_000);
  await utimes(staleOrphanStage, twoHoursAgo, twoHoursAgo);

  const testRepoB = await manager.add({ url: remoteDir, subdirectory: "skills" });
  await manager.refresh({ id: testRepoB.id });
  const cacheAfterRefresh = await readdir(cacheDir);
  assert.ok(cacheAfterRefresh.includes(".stage-otherRepoA-inflight"), "并发仓库在途的 .stage 目录不得被清理");
  assert.ok(!cacheAfterRefresh.includes(".stage-staleOrphan-old"), "超过 1 小时的孤儿 .stage 目录应被安全回收");
  await manager.remove({ id: testRepoB.id });

  // 6. 临时拉取缓冲（maxTransientBytes）与最终体积校验区分测试
  const transientDir = join(sandbox, "transient-test");
  await assert.rejects(
    fetchGitRepository(
      { owner: "local", name: "repo", ref: "master", subdirectory: "", url: remoteDir },
      transientDir,
      { maxBytes: 1000000, maxTransientBytes: 10 }
    ),
    (err) => err.code === "error.repo.transientTooLarge" && err.message.includes("临时下载体积过大"),
    "临时体积超出 maxTransientBytes 时抛出 error.repo.transientTooLarge"
  );
  const finalTooLargeDir = join(sandbox, "final-too-large-test");
  await assert.rejects(
    fetchGitRepository(
      { owner: "local", name: "repo", ref: "master", subdirectory: "", url: remoteDir },
      finalTooLargeDir,
      { maxBytes: 10, maxTransientBytes: 1000000 }
    ),
    (err) => err.code === "error.repo.tooLarge" && err.message.includes("仓库超过大小限制"),
    "解压后最终体积超出 maxBytes 时抛出 error.repo.tooLarge"
  );

  // 7. 添加阶段的探测走 git ls-remote：无效来源在写入订阅前就被拦下
  await assert.rejects(
    createRepositoryManager({ probeRemote: true }).add({ url: join(sandbox, "missing-repo-for-add") }),
    (err) => err.code === "error.repo.network",
    "添加无效仓库时在探测阶段直接失败"
  );

  // 8. 共享 Deadline 递减测试：单次尝试耗尽总预算后立即终止，不进行重试累加
  const hangingServer = http.createServer((req, res) => {});
  await new Promise((resolve) => hangingServer.listen(0, "127.0.0.1", resolve));
  const hangPort = hangingServer.address().port;
  const deadlineTestDir = join(sandbox, "deadline-test");
  const dStart = Date.now();
  try {
    await assert.rejects(
      fetchGitRepository(
        { owner: "hang", name: "repo", ref: "multi-retry-ref", subdirectory: "", url: `http://127.0.0.1:${hangPort}/hang.git` },
        deadlineTestDir,
        { timeoutMs: 250 }
      ),
      (err) => err.code === "error.repo.network" && err.message.includes("Git 请求超时"),
      "挂起远端在达到总 deadline 时必须抛出超时且不应多次重试翻倍"
    );
    const dElapsed = Date.now() - dStart;
    assert.ok(dElapsed < 1100, `共享 deadline 耗尽后立即返回，不进行多分支重试累加，实际耗时: ${dElapsed}ms`);
  } finally {
    hangingServer.close();
  }

  // 9. 稀疏检出（Issue #79）：GitHub 仓库只下载技能目录，README 封面图等无关内容不参与传输
  assert.deepEqual(
    skillCheckoutPatterns(["README.md", "docs/a.png", "skills/pdf/SKILL.md", "skills/pdf/a.txt", "skills/docx/x/SKILL.md", "skills/pdf/sub/b.txt"]),
    ["/skills/docx/x/**", "/skills/pdf/**"],
    "每个技能目录生成一条根锚定规则，嵌套技能目录由父规则覆盖"
  );
  assert.deepEqual(skillCheckoutPatterns(["skills/a/SKILL.md", "skills/a/inner/SKILL.md"]), ["/skills/a/**"], "祖先规则已覆盖的嵌套技能不重复出规则");
  assert.equal(skillCheckoutPatterns(["SKILL.md", "docs/a.png", "skills/pdf/SKILL.md"]), null, "根级技能需要整库文件，不启用稀疏检出");
  assert.deepEqual(skillCheckoutPatterns(["skills/pdf/SKILL.md", "other/x/SKILL.md"], "skills"), ["/skills/pdf/**"], "子目录筛选只保留范围内的技能目录");
  assert.deepEqual(skillCheckoutPatterns(["skills/we[ir]d/SKILL.md"]), ["/skills/we\\[ir\\]d/**"], "通配字符必须转义，避免仓库内目录名改写规则");
  assert.deepEqual(skillCheckoutPatterns(["README.md", "docs/a.png"]), ["/.dsh-skills-manager-empty/**"], "无技能仓库检出空工作树，不下载整库");
  assert.throws(() => skillCheckoutPatterns(["skills/../x/SKILL.md"]), /路径/, "不安全路径不得变成检出规则");

  const sparseRemoteDir = join(sandbox, "sparse-remote-repo");
  await mkdir(join(sparseRemoteDir, "skills/alpha"), { recursive: true });
  await mkdir(join(sparseRemoteDir, "skills/beta/nested"), { recursive: true });
  await mkdir(join(sparseRemoteDir, "skills/we[ir]d"), { recursive: true });
  await mkdir(join(sparseRemoteDir, "docs"), { recursive: true });
  execFileSync("git", ["init"], { cwd: sparseRemoteDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: sparseRemoteDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: sparseRemoteDir, stdio: "ignore" });
  await writeFile(join(sparseRemoteDir, "skills/alpha/SKILL.md"), skillDoc, "utf8");
  await writeFile(join(sparseRemoteDir, "skills/alpha/reference.txt"), "稀疏资源", "utf8");
  await writeFile(join(sparseRemoteDir, "skills/beta/nested/SKILL.md"), "---\nname: beta-nested\ndescription: 嵌套技能\n---\n正文\n", "utf8");
  await writeFile(join(sparseRemoteDir, "skills/we[ir]d/SKILL.md"), "---\nname: weird\ndescription: 通配名技能\n---\n正文\n", "utf8");
  await writeFile(join(sparseRemoteDir, "docs/k-dense-web.gif"), "整段仓库封面动图占位".repeat(64), "utf8");
  await writeFile(join(sparseRemoteDir, "README.md"), "# 仓库首页", "utf8");
  execFileSync("git", ["add", "."], { cwd: sparseRemoteDir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "sparse fixture"], { cwd: sparseRemoteDir, stdio: "ignore" });
  const sparseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: sparseRemoteDir, encoding: "utf8" }).trim();

  async function listFiles(dir) {
    const found = [];
    async function walk(current, prefix = "") {
      for (const entry of await readdir(current, { withFileTypes: true })) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await walk(join(current, entry.name), rel);
        else found.push(rel);
      }
    }
    await walk(dir);
    return found.sort();
  }

  const sparseDest = join(sandbox, "sparse-target");
  const sparseFetchRes = await fetchGitRepository(
    { owner: "local", name: "sparse-remote-repo", ref: "", subdirectory: "", url: sparseRemoteDir },
    sparseDest,
    { maxBytes: 10 * 1024 * 1024 }
  );
  assert.equal(sparseFetchRes.commit, sparseSha, "稀疏检出返回提交 SHA");
  assert.deepEqual(
    await listFiles(sparseDest),
    ["skills/alpha/SKILL.md", "skills/alpha/reference.txt", "skills/beta/nested/SKILL.md", "skills/we[ir]d/SKILL.md"],
    "只检出技能目录内容，README 与仓库图片不落地"
  );

  // 子目录限定：只检出范围内的技能
  const sparseSubDest = join(sandbox, "sparse-subdir-target");
  await fetchGitRepository(
    { owner: "local", name: "sparse-remote-repo", ref: "", subdirectory: "skills/beta", url: sparseRemoteDir },
    sparseSubDest,
    {}
  );
  assert.deepEqual(await listFiles(sparseSubDest), ["skills/beta/nested/SKILL.md"], "子目录外的技能不参与检出");

  // 配额防御沿用 Git 路径口径：超限时给出专用错误码
  const sparseTinyDest = join(sandbox, "sparse-tiny-target");
  await assert.rejects(
    fetchGitRepository({ owner: "local", name: "sparse-remote-repo", ref: "", subdirectory: "", url: sparseRemoteDir }, sparseTinyDest, { maxBytes: 8 }),
    (err) => err.code === "error.repo.tooLarge" || err.code === "error.repo.transientTooLarge",
    "稀疏检出仍受 maxBytes 配额约束"
  );

  // 根级 SKILL.md 的仓库必须完整检出，不能把 README 之类的资源漏掉
  const rootSkillDir = join(sandbox, "root-skill-repo");
  await mkdir(join(rootSkillDir, "references"), { recursive: true });
  execFileSync("git", ["init"], { cwd: rootSkillDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: rootSkillDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: rootSkillDir, stdio: "ignore" });
  await writeFile(join(rootSkillDir, "SKILL.md"), "---\nname: root-skill\ndescription: 根级技能\n---\n正文\n", "utf8");
  await writeFile(join(rootSkillDir, "references/guide.md"), "整库资源", "utf8");
  execFileSync("git", ["add", "."], { cwd: rootSkillDir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "root skill"], { cwd: rootSkillDir, stdio: "ignore" });
  const rootSkillDest = join(sandbox, "root-skill-target");
  await fetchGitRepository({ owner: "local", name: "root-skill-repo", ref: "", subdirectory: "", url: rootSkillDir }, rootSkillDest, {});
  assert.deepEqual(await listFiles(rootSkillDest), ["SKILL.md", "references/guide.md"], "根级技能不启用稀疏检出，整库文件都要落地");

  // 10. 磁盘预检：空间明显不足时在开跑前拒绝，不写盘也不联网
  await assert.rejects(
    fetchGitRepository(
      { owner: "local", name: "sparse-remote-repo", ref: "", subdirectory: "", url: sparseRemoteDir },
      join(sandbox, "disk-preflight-target"),
      { diskPreflightBytes: Number.MAX_SAFE_INTEGER }
    ),
    (err) => err.code === "error.repo.disk" && /磁盘剩余空间不足/.test(err.message),
    "磁盘预检不足时抛出 error.repo.disk"
  );

  // 11. 提前中止：配额在下载过程中生效，超限时不把技能目录写出来
  const earlyStopDest = join(sandbox, "early-stop-target");
  await assert.rejects(
    fetchGitRepository(
      { owner: "local", name: "sparse-remote-repo", ref: "", subdirectory: "", url: sparseRemoteDir },
      earlyStopDest,
      { maxBytes: 8, maxTransientBytes: 8 }
    ),
    (err) => err.code === "error.repo.tooLarge" || err.code === "error.repo.transientTooLarge",
    "超出配额时必须在检出前中止"
  );
  assert.equal(await stat(earlyStopDest).then(() => true, () => false), false, "中止后不保留半成品暂存目录");

  // 12. 管理器单一路径：Git 失败直接上抛，不再回落归档下载
  const singlePathManager = createRepositoryManager({
    gitFetch: async (_repo, destinationDir) => {
      await mkdir(join(destinationDir, "skills/single-skill"), { recursive: true });
      await writeFile(join(destinationDir, "skills/single-skill/SKILL.md"), "---\nname: single-skill\ndescription: 单路径技能\n---\n正文\n", "utf8");
      await writeFile(join(destinationDir, "skills/single-skill/asset.txt"), "单路径资源", "utf8");
      return { commit: "d".repeat(40) };
    },
  });
  const singleRepo = await singlePathManager.add({ url: "example/single-path-repo", skipProbe: true });
  const singleRefreshed = await singlePathManager.refresh({ id: singleRepo.id });
  assert.equal(singleRefreshed.error, null, "Git 检出成功时不应留下仓库错误");
  assert.equal(singleRefreshed.commit, "d".repeat(40), "扫描版本以提交锁定");
  assert.equal(singleRefreshed.skills.length, 1);
  const singleInstalled = await singlePathManager.install({ id: singleRepo.id, path: "skills/single-skill" });
  assert.equal(singleInstalled.name, "single-skill");
  assert.equal(
    await readFile(join(process.env.DSH_HOME, "skills/single-skill/asset.txt"), "utf8"),
    "单路径资源",
    "安装直接复用检出目录，不再整库下载"
  );

  const noGitManager = createRepositoryManager({
    gitFetch: async () => { throw Object.assign(new Error("未检测到 Git 命令行工具，请先安装 Git 后重试"), { code: "error.repo.noGit" }); },
  });
  const noGitRepo = await noGitManager.add({ url: "example/no-git-repo", skipProbe: true });
  const noGitRefresh = await noGitManager.refresh({ id: noGitRepo.id });
  assert.equal(noGitRefresh.error?.code, "error.repo.noGit", "缺少 Git 时直接报专用错误，单一路径无回落");

  console.log("Git 仓库地址解析、Git 检出、稀疏检出、配额防御与端到端管理测试通过");
} finally {
  // Windows 上超时分支用异步 taskkill 收尾，git 子进程退出前仍占着 deadline-test 目录，
  // 单次 rm 会撞 EBUSY；重试几次即可，否则整个沙箱会残留在 %TEMP%。
  await rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
