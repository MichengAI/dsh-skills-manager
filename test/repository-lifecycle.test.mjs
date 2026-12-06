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
    const out = execFileSync("powershell", ["-NoProfile", "-Command", psCmd], { encoding: "utf8" }).trim();
    if (!out) return [];
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  }
  const out = execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" });
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && line.includes("git") && line.includes(needle))
    .map((line) => {
      const [pid, ...rest] = line.split(/\s+/);
      return { ProcessId: Number(pid), CommandLine: rest.join(" ") };
    });
}

function killMatchedGitProcesses(needle) {
  for (const proc of listGitProcesses(needle)) {
    try {
      if (process.platform === "win32") {
        execFileSync("taskkill", ["/F", "/T", "/PID", String(proc.ProcessId)], { stdio: "ignore" });
      } else {
        process.kill(proc.ProcessId, "SIGKILL");
      }
    } catch {}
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
    assert.ok(listGitProcesses(String(gitPort)).length > 0, "probe 期间应存在运行中的 Git 子进程");
    probeController.abort();
    await expectAborted(probing, () => { holdRefsGate = null; refsArrived = null; releaseRefs(); }, "probeGitRemote");
    assert.equal(listGitProcesses(String(gitPort)).length, 0, "probe 中止返回时 Git 子进程应已终止");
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
    assert.ok(listGitProcesses(String(gitPort)).length > 0, "fetch 期间应存在运行中的 Git 子进程");
    fetchController.abort();
    await expectAborted(fetching, () => { holdUploadGate = null; uploadArrived = null; releaseUpload(); }, "fetchGitRepository");
    assert.equal(listGitProcesses(String(gitPort)).length, 0, "fetch 中止返回时 Git 子进程树应已终止");
    assert.equal(uploadCalls, 1, "被中止后不能继续触发后续降级 fetch");
    assert.equal(await stat(abortDest).then(() => true, () => false), false, "被中止后暂存目录应被清理");
    holdUploadGate = null;
    uploadArrived = null;
    releaseUpload();
  });

  await test("对照组正常拉取成功；停用插件立即杀掉 Git 进程树且不再写入缓存或 repositories.json", async () => {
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
      assert.ok(listGitProcesses(String(gitPort)).length > 0, "刷新进行中应有 Git 子进程在运行");

      // 停用插件
      await fiber0.dispose();
      await fiber0.await();

      // 停用后立即检查子进程应已终止
      assert.equal(listGitProcesses(String(gitPort)).length, 0, "停用插件后必须立即终止 Git 子进程树");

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

  await test("插件重启与 add 探测中途停用均不残留进程且不覆盖新实例状态", async () => {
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
      assert.ok(listGitProcesses(String(gitPort)).length > 0);
      await fiber.restart();
      assert.equal(listGitProcesses(String(gitPort)).length, 0, "插件重启时旧实例的 probe 子进程必须被终止");
      holdRefsGate = null;
      refsArrived = null;
      releaseRefs();
      const addAborted = await addInFlight;
      assert.equal((await addAborted.json()).code, "error.repo.aborted");

      const stateAfterAbortedAdd = JSON.parse(await readFile(join(process.env.DSH_HOME, "skills-manager/repositories.json"), "utf8"));
      assert.equal(stateAfterAbortedAdd.repositories.length, 1, "被中止的 add 不能把新仓库写入 repositories.json");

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
      assert.equal(stateFinal.repositories.length, 2);
      assert.ok(stateFinal.repositories.find((r) => r.id === repo2Id)?.commit);
    } finally {
      holdRefsGate = null;
      await ctx.fiber.dispose().catch(() => {});
      apiServer.closeAllConnections?.();
      apiServer.close();
    }
  });
} finally {
  killMatchedGitProcesses(String(gitPort));
  gitHttpServer.closeAllConnections?.();
  gitHttpServer.close();
  await rm(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
