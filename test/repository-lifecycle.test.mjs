// 验证插件停用/重载或 AbortSignal 中止时，正在进行的 Git 探测与拉取会立即终止进程树且不再落盘。
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { Context } from "@deepseek-ai/cordis";
import { createTestFetchBridge } from "./fixtures/test-fetch-server.mjs";

const sandbox = await mkdtemp(join(tmpdir(), "dssm-repo-lifecycle-"));
process.env.DSH_HOME = join(sandbox, "home");
process.env.DSH_AGENTS_HOME = join(sandbox, "agents");
process.env.HOME = process.env.USERPROFILE = join(sandbox, "user");

function runCapture(cmd, args, cwd, stdinBuf) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${cmd} exited ${code}: ${Buffer.concat(err).toString()}`));
    });
    child.stdin.end(stdinBuf);
  });
}

function pktLine(text) {
  const buf = Buffer.from(text, "utf8");
  const len = (buf.length + 4).toString(16).padStart(4, "0");
  return Buffer.concat([Buffer.from(len, "ascii"), buf]);
}

function listGitProcesses(needle) {
  if (process.platform === "win32") {
    const escaped = needle.replace(/'/g, "''");
    const psCmd = `Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'git*' -and $_.CommandLine -like '*${escaped}*' } | Select-Object ProcessId,Name | ConvertTo-Json -Compress`;
    const out = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", psCmd], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 5000,
    }).trim();
    if (!out) return [];
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  }
  const out = execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8", timeout: 5000 });
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && line.includes("git") && line.includes(needle))
    .map((line) => {
      const [pid, ...rest] = line.split(/\s+/);
      return { ProcessId: Number(pid), CommandLine: rest.join(" ") };
    });
}

function tryListGitProcesses(needle) {
  try {
    return { ok: true, procs: listGitProcesses(needle) };
  } catch (error) {
    return { ok: false, error };
  }
}

function killMatchedGitProcesses(needle) {
  const result = tryListGitProcesses(needle);
  if (!result.ok) return;
  for (const proc of result.procs) {
    try {
      if (process.platform === "win32") {
        execFileSync("taskkill", ["/F", "/T", "/PID", String(proc.ProcessId)], { stdio: "ignore" });
      } else {
        process.kill(proc.ProcessId, "SIGKILL");
      }
    } catch {}
  }
}

async function assertHasGitProcesses(needle, message = "应存在运行中的 Git 子进程", attempts = 3) {
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    const result = tryListGitProcesses(needle);
    if (result.ok) {
      assert.ok(result.procs.length > 0, message);
      return;
    }
    lastError = result.error;
    if (i + 1 < attempts) await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`枚举 Git 子进程失败: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

async function waitForNoGitProcesses(needle, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    const result = tryListGitProcesses(needle);
    if (result.ok) {
      if (result.procs.length === 0) return;
      lastError = undefined;
    } else {
      lastError = result.error;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  const finalCheck = tryListGitProcesses(needle);
  if (!finalCheck.ok) {
    const err = finalCheck.error || lastError;
    throw new Error(`在 ${timeoutMs}ms 内未能完成 Git 子进程检查: ${err instanceof Error ? err.message : String(err)}`);
  }
  assert.equal(finalCheck.procs.length, 0, `在 ${timeoutMs}ms 内仍有 Git 子进程存活`);
}

async function withIsolatedEnv(name, fn) {
  const dir = join(sandbox, name);
  const prev = {
    DSH_HOME: process.env.DSH_HOME,
    DSH_AGENTS_HOME: process.env.DSH_AGENTS_HOME,
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
  };
  process.env.DSH_HOME = join(dir, "home");
  process.env.DSH_AGENTS_HOME = join(dir, "agents");
  process.env.HOME = process.env.USERPROFILE = join(dir, "user");
  try {
    return await fn(dir);
  } finally {
    process.env.DSH_HOME = prev.DSH_HOME;
    process.env.DSH_AGENTS_HOME = prev.DSH_AGENTS_HOME;
    process.env.HOME = prev.HOME;
    process.env.USERPROFILE = prev.USERPROFILE;
  }
}

async function expectAborted(promise, releaseGate, label) {
  let done = false;
  const settled = promise.then(
    (value) => { done = true; return { ok: true, value }; },
    (error) => { done = true; return { ok: false, error }; },
  );
  await Promise.race([settled, new Promise((r) => setTimeout(r, 3000))]);
  if (!done) {
    releaseGate?.();
    await settled.catch(() => {});
    assert.fail(`${label}：在中止后 3 秒内未退出`);
  }
  const outcome = await settled;
  assert.equal(outcome.ok, false, `${label}：被中止的操作不能成功返回`);
  assert.equal(outcome.error?.code, "error.repo.aborted", `${label}：应返回 error.repo.aborted`);
}

const remoteRepo = join(sandbox, "remote-repo");
await mkdir(join(remoteRepo, "skills/demo"), { recursive: true });
await writeFile(
  join(remoteRepo, "skills/demo/SKILL.md"),
  "---\nname: lifecycle-demo\ndescription: Lifecycle test skill\n---\nInitial body\n",
  "utf8"
);
execFileSync("git", ["init"], { cwd: remoteRepo, stdio: "ignore" });
execFileSync("git", ["config", "user.name", "Test User"], { cwd: remoteRepo, stdio: "ignore" });
execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: remoteRepo, stdio: "ignore" });
execFileSync("git", ["add", "."], { cwd: remoteRepo, stdio: "ignore" });
execFileSync("git", ["commit", "-m", "v1"], { cwd: remoteRepo, stdio: "ignore" });
const commitV1 = execFileSync("git", ["rev-parse", "HEAD"], { cwd: remoteRepo, encoding: "utf8" }).trim();

let holdRefsGate = null;
let refsArrived = null;
let holdUploadGate = null;
let uploadArrived = null;
let uploadCalls = 0;

const gitHttpServer = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/repo.git/info/refs" && url.searchParams.get("service") === "git-upload-pack") {
      refsArrived?.();
      if (holdRefsGate) await holdRefsGate;
      const refs = await runCapture("git", ["upload-pack", "--stateless-rpc", "--advertise-refs", remoteRepo], remoteRepo);
      const body = Buffer.concat([pktLine("# service=git-upload-pack\n"), Buffer.from("0000", "ascii"), refs]);
      res.writeHead(200, { "content-type": "application/x-git-upload-pack-advertisement", "cache-control": "no-cache" });
      res.end(body);
      return;
    }
    if (req.method === "POST" && url.pathname === "/repo.git/git-upload-pack") {
      uploadCalls += 1;
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const reqBody = Buffer.concat(chunks);
      uploadArrived?.();
      if (holdUploadGate) await holdUploadGate;
      const pack = await runCapture("git", ["upload-pack", "--stateless-rpc", remoteRepo], remoteRepo, reqBody);
      res.writeHead(200, { "content-type": "application/x-git-upload-pack-result", "cache-control": "no-cache" });
      res.end(pack);
      return;
    }
    res.writeHead(404);
    res.end("not found");
  } catch (err) {
    res.writeHead(500);
    res.end(String(err));
  }
});

await new Promise((r) => gitHttpServer.listen(0, "127.0.0.1", r));
const gitPort = gitHttpServer.address().port;
const repoUrl = `http://127.0.0.1:${gitPort}/repo.git`;

const { fetchGitRepository, probeGitRemote } = await import("../lib/repository-git.js");
const { createRepositoryManager } = await import("../lib/repositories.js");
const plugin = await import("../lib/index.js");

try {
  await test("fetchGitRepository 与 probeGitRemote 支持 AbortSignal 且不重试降级分支", async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const preDest = join(sandbox, "pre-aborted-dest");
    await assert.rejects(
      fetchGitRepository({ owner: "local", name: "repo", ref: "", subdirectory: "", url: repoUrl }, preDest, { signal: preAborted.signal }),
      (err) => err?.code === "error.repo.aborted"
    );
    assert.equal(await stat(preDest).then(() => true, () => false), false, "预先中止不应创建目标目录");

    // 1) probeGitRemote 中止测试
    let releaseRefs;
    holdRefsGate = new Promise((r) => { releaseRefs = r; });
    const refsReady = new Promise((r) => { refsArrived = r; });
    const probeController = new AbortController();
    const probing = probeGitRemote(repoUrl, { signal: probeController.signal });
    await refsReady;
    await assertHasGitProcesses(String(gitPort), "probe 期间应存在运行中的 Git 子进程");
    probeController.abort();
    await expectAborted(probing, () => { holdRefsGate = null; refsArrived = null; releaseRefs(); }, "probeGitRemote");
    await waitForNoGitProcesses(String(gitPort));
    holdRefsGate = null;
    refsArrived = null;
    releaseRefs();

    // 2) fetchGitRepository 中止测试：只发 1 次 upload-pack，不重试 fallback 分支
    uploadCalls = 0;
    let releaseUpload;
    holdUploadGate = new Promise((r) => { releaseUpload = r; });
    const uploadReady = new Promise((r) => { uploadArrived = r; });
    const fetchController = new AbortController();
    const abortDest = join(sandbox, "fetch-aborted-dest");
    const fetching = fetchGitRepository(
      { owner: "local", name: "repo", ref: "", subdirectory: "", url: repoUrl },
      abortDest,
      { signal: fetchController.signal }
    );
    await uploadReady;
    await assertHasGitProcesses(String(gitPort), "fetch 期间应存在运行中的 Git 子进程");
    fetchController.abort();
    await expectAborted(fetching, () => { holdUploadGate = null; uploadArrived = null; releaseUpload(); }, "fetchGitRepository");
    await waitForNoGitProcesses(String(gitPort));
    assert.equal(uploadCalls, 1, "被中止后不能继续触发后续降级 fetch");
    assert.equal(await stat(abortDest).then(() => true, () => false), false, "被中止后暂存目录应被清理");
    holdUploadGate = null;
    uploadArrived = null;
    releaseUpload();
  });

  await test("对照组正常拉取成功；停用插件立即杀掉 Git 进程树且不再写入缓存或 repositories.json", async () => {
    await withIsolatedEnv("case-dispose", async () => {
      const { connection, handler } = createTestFetchBridge();
      const apiServer = createServer(handler);
      await new Promise((r) => apiServer.listen(0, "127.0.0.1", r));
      const apiBase = `http://127.0.0.1:${apiServer.address().port}/api/michengai/dsh-skills-manager`;
      const headers = { "content-type": "application/json", "x-dsh-skills-manager": "1" };

      const ctx = new Context();
      for (const [name, value] of Object.entries({
        connection,
        skills: { registerProvider() { return () => {}; } },
        tools: {},
        sessions: {},
      })) ctx.provide(name, value);

      try {
        // 对照组：完整走通 add + refresh
        const fiber0 = ctx.plugin(plugin);
        await fiber0.await();
        const addRes = await fetch(`${apiBase}/repositories/add`, { method: "POST", headers, body: JSON.stringify({ url: repoUrl }) });
        assert.equal(addRes.status, 200);
        const repoId = (await addRes.json()).data.id;

        const okRefresh = await fetch(`${apiBase}/repositories/refresh`, { method: "POST", headers, body: JSON.stringify({ id: repoId }) });
        assert.equal(okRefresh.status, 200);
        assert.equal((await okRefresh.json()).data.commit, commitV1, "对照组应正常拉取到 v1 提交");

        // 更新远端仓库到 v2，然后停用插件中断刷新
        await writeFile(
          join(remoteRepo, "skills/demo/SKILL.md"),
          "---\nname: lifecycle-demo\ndescription: Lifecycle test skill v2\n---\nUpdated body\n",
          "utf8"
        );
        execFileSync("git", ["add", "."], { cwd: remoteRepo, stdio: "ignore" });
        execFileSync("git", ["commit", "-m", "v2"], { cwd: remoteRepo, stdio: "ignore" });
        const commitV2 = execFileSync("git", ["rev-parse", "HEAD"], { cwd: remoteRepo, encoding: "utf8" }).trim();
        assert.notEqual(commitV2, commitV1);

        let releaseUpload;
        holdUploadGate = new Promise((r) => { releaseUpload = r; });
        const uploadReady = new Promise((r) => { uploadArrived = r; });

        const refreshInFlight = fetch(`${apiBase}/repositories/refresh`, {
          method: "POST",
          headers,
          body: JSON.stringify({ id: repoId }),
        });

        await uploadReady;
        await assertHasGitProcesses(String(gitPort), "刷新进行中应有 Git 子进程在运行");

        // 停用插件
        await fiber0.dispose();
        await fiber0.await();

        // 停用后短轮询确认子进程树已终止
        await waitForNoGitProcesses(String(gitPort));

        // 即使放行服务端，也不应写入 v2 缓存或把 error.repo.aborted 落盘到 repositories.json
        holdUploadGate = null;
        uploadArrived = null;
        releaseUpload();

        const abortedRes = await refreshInFlight;
        const abortedJson = await abortedRes.json();
        assert.equal(abortedJson.ok, false);
        assert.equal(abortedJson.code, "error.repo.aborted");

        const cacheEntries = await readdir(join(process.env.DSH_HOME, "skills-manager/repository-cache"));
        assert.deepEqual(cacheEntries, [`${repoId}-${commitV1}`], "停用中止的刷新不能留下 .stage-* 或写入 v2 缓存");

        const savedState = JSON.parse(await readFile(join(process.env.DSH_HOME, "skills-manager/repositories.json"), "utf8"));
        assert.equal(savedState.repositories[0].commit, commitV1, "repositories.json 必须保持 v1，不能被已卸载实例覆盖");
        assert.equal(savedState.repositories[0].error, null, "停用导致的刷新中止不应把错误信息写入 repositories.json");
      } finally {
        holdUploadGate = null;
        await ctx.fiber.dispose().catch(() => {});
        apiServer.closeAllConnections?.();
        apiServer.close();
      }
    });
  });

  await test("插件重启与 add 探测中途停用均不残留进程且不覆盖新实例状态", async () => {
    await withIsolatedEnv("case-restart", async () => {
      const { connection, handler } = createTestFetchBridge();
      const apiServer = createServer(handler);
      await new Promise((r) => apiServer.listen(0, "127.0.0.1", r));
      const apiBase = `http://127.0.0.1:${apiServer.address().port}/api/michengai/dsh-skills-manager`;
      const headers = { "content-type": "application/json", "x-dsh-skills-manager": "1" };

      const ctx = new Context();
      for (const [name, value] of Object.entries({
        connection,
        skills: { registerProvider() { return () => {}; } },
        tools: {},
        sessions: {},
      })) ctx.provide(name, value);

      try {
        const fiber = ctx.plugin(plugin);
        await fiber.await();

        // 1) add 探测中途停用插件：不能落盘新仓库
        let releaseRefs;
        holdRefsGate = new Promise((r) => { releaseRefs = r; });
        const refsReady = new Promise((r) => { refsArrived = r; });
        const addInFlight = fetch(`${apiBase}/repositories/add`, {
          method: "POST",
          headers,
          body: JSON.stringify({ url: repoUrl, subdirectory: "skills" }),
        });
        await refsReady;
        await assertHasGitProcesses(String(gitPort));
        await fiber.restart();
        await waitForNoGitProcesses(String(gitPort));
        holdRefsGate = null;
        refsArrived = null;
        releaseRefs();
        const addAborted = await addInFlight;
        assert.equal((await addAborted.json()).code, "error.repo.aborted");

        const stateExistsAfterAbortedAdd = await stat(join(process.env.DSH_HOME, "skills-manager/repositories.json")).then(() => true, () => false);
        assert.equal(stateExistsAfterAbortedAdd, false, "被中止的 add 不能创建或写入 repositories.json");

        // 2) 新实例正常 add + refresh 不受旧实例中止影响
        const add2 = await fetch(`${apiBase}/repositories/add`, {
          method: "POST",
          headers,
          body: JSON.stringify({ url: repoUrl, subdirectory: "skills" }),
        });
        assert.equal(add2.status, 200);
        const repo2Id = (await add2.json()).data.id;
        const refresh2 = await fetch(`${apiBase}/repositories/refresh`, {
          method: "POST",
          headers,
          body: JSON.stringify({ id: repo2Id }),
        });
        assert.equal(refresh2.status, 200);
        const stateFinal = JSON.parse(await readFile(join(process.env.DSH_HOME, "skills-manager/repositories.json"), "utf8"));
        assert.equal(stateFinal.repositories.length, 1);
        assert.ok(stateFinal.repositories.find((r) => r.id === repo2Id)?.commit);
      } finally {
        holdRefsGate = null;
        await ctx.fiber.dispose().catch(() => {});
        apiServer.closeAllConnections?.();
        apiServer.close();
      }
    });
  });

  await test("fetch 完成后或 serialize 排队期间中止时仍拦截写盘并清理 stageDir", async () => {
    await withIsolatedEnv("case-post-fetch-guards", async () => {
      // 1) 预先中止的 add 与 refresh 直接拒绝，不调用 gitFetch
      const preAborted = new AbortController();
      preAborted.abort();
      let fetchCalled = 0;
      const preManager = createRepositoryManager({
        signal: preAborted.signal,
        probeRemote: false,
        gitFetch: async () => {
          fetchCalled += 1;
          return { commit: "a".repeat(40) };
        },
      });
      await assert.rejects(
        preManager.add({ url: "example/pre-aborted", skipProbe: true }),
        (err) => err?.code === "error.repo.aborted"
      );
      await assert.rejects(
        preManager.refresh({ id: "0".repeat(24) }),
        (err) => err?.code === "error.repo.aborted"
      );
      assert.equal(fetchCalled, 0);

      // 2) gitFetch 成功写盘后、返回前被中止：不进入写盘且清理 stageDir
      const postFetchController = new AbortController();
      const postFetchManager = createRepositoryManager({
        signal: postFetchController.signal,
        probeRemote: false,
        gitFetch: async (_repo, stageDir) => {
          await mkdir(join(stageDir, "skills/post-fetch"), { recursive: true });
          await writeFile(
            join(stageDir, "skills/post-fetch/SKILL.md"),
            "---\nname: post-fetch\ndescription: Post-fetch abort guard\n---\nBody\n",
            "utf8"
          );
          postFetchController.abort();
          return { commit: "b".repeat(40) };
        },
      });
      const added1 = await postFetchManager.add({ url: "example/post-fetch", skipProbe: true });
      await assert.rejects(
        postFetchManager.refresh({ id: added1.id }),
        (err) => err?.code === "error.repo.aborted"
      );
      const cache1 = await readdir(join(process.env.DSH_HOME, "skills-manager/repository-cache"));
      assert.deepEqual(cache1, [], "fetch 后中止必须清理 stageDir 且不落盘缓存");
      const saved1 = JSON.parse(await readFile(join(process.env.DSH_HOME, "skills-manager/repositories.json"), "utf8"));
      assert.equal(saved1.repositories[0].commit, null);
      assert.equal(saved1.repositories[0].error, null);

      // 3) fetch 与扫描完成，但在第二段 serialize 排队等待写盘期间被中止：不写入 repositories.json 且清理 stageDir
      const queueController = new AbortController();
      let holdPresets = false;
      let releasePresets;
      let presetsGate;
      let presetsEntered;
      const queueManager = createRepositoryManager({
        signal: queueController.signal,
        probeRemote: false,
        getPresetRoots: async () => {
          if (holdPresets) {
            presetsEntered?.();
            await presetsGate;
          }
          return [];
        },
        gitFetch: async (_repo, stageDir) => {
          await mkdir(join(stageDir, "skills/queued-abort"), { recursive: true });
          await writeFile(
            join(stageDir, "skills/queued-abort/SKILL.md"),
            "---\nname: queued-abort\ndescription: Queued serialize abort guard\n---\nBody\n",
            "utf8"
          );
          let holdingList;
          // 启动一个占用 serialize 队列的 list()，使 refresh 的第二段 serialize 排队等待
          holdPresets = true;
          presetsGate = new Promise((r) => { releasePresets = r; });
          const entered = new Promise((r) => { presetsEntered = r; });
          holdingList = queueManager.list();
          await entered;
          setTimeout(() => {
            queueController.abort();
            holdPresets = false;
            releasePresets();
          }, 20);
          queueMicrotask(() => void holdingList.catch(() => {}));
          return { commit: "c".repeat(40) };
        },
      });
      const added2 = await queueManager.add({ url: "example/queued-abort", skipProbe: true });
      await assert.rejects(
        queueManager.refresh({ id: added2.id }),
        (err) => err?.code === "error.repo.aborted"
      );
      const cache2 = await readdir(join(process.env.DSH_HOME, "skills-manager/repository-cache"));
      assert.deepEqual(cache2, [], "第二段 serialize 排队期间被中止必须清理 stageDir 且不移入缓存");
      const saved2 = JSON.parse(await readFile(join(process.env.DSH_HOME, "skills-manager/repositories.json"), "utf8"));
      const target2 = saved2.repositories.find((r) => r.id === added2.id);
      assert.equal(target2?.commit, null);
      assert.equal(target2?.error, null);
    });

    // 4) add 在 serialize 排队期间被中止：不写入新仓库
    await withIsolatedEnv("case-add-queue-guard", async () => {
      const addQueueController = new AbortController();
      let addHold = false;
      let addRelease;
      let addGate;
      let addEntered;
      const addQueueManager = createRepositoryManager({
        signal: addQueueController.signal,
        probeRemote: false,
        getPresetRoots: async () => {
          if (addHold) {
            addEntered?.();
            await addGate;
          }
          return [];
        },
      });
      addHold = true;
      addGate = new Promise((r) => { addRelease = r; });
      const addEnteredReady = new Promise((r) => { addEntered = r; });
      const blockingList = addQueueManager.list();
      await addEnteredReady;
      const pendingAdd = addQueueManager.add({ url: "example/queued-add-abort", skipProbe: true });
      addQueueController.abort();
      addHold = false;
      addRelease();
      await blockingList;
      await assert.rejects(pendingAdd, (err) => err?.code === "error.repo.aborted");
      const hasStateFile = await stat(join(process.env.DSH_HOME, "skills-manager/repositories.json")).then(() => true, () => false);
      assert.equal(hasStateFile, false, "add 排队期间被中止不能写入 repositories.json");
    });
  });
} finally {
  killMatchedGitProcesses(String(gitPort));
  gitHttpServer.closeAllConnections?.();
  gitHttpServer.close();
  await rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
