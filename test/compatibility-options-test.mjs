import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// 回归：标志顺序、非法组合与必需 peer 缺失必须被检测。
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, readFile } from "node:fs/promises";
import { parseOptions } from "../scripts/compatibility-options.mjs";
import { sameExistingPath, resolveTempRoot } from "../scripts/compat-paths.mjs";
import { assertHostPeers, supportedHosts, peerRange, developmentHost } from "../scripts/hosts.mjs";
import { cordisPin, hostCordisOverrides, pinHostDependencies, pluginPins } from "../scripts/compat-dependencies.mjs";
const mixed = { dependencies: { "@deepseek-ai/dsh-app-boot": "^0.2.2-rc.1", other: "^2" }, peerDependencies: { "@deepseek-ai/dsh-base": "*" } };
const pinned = pinHostDependencies(mixed, "0.2.2-rc.1");
assert.equal(pinned.dependencies["@deepseek-ai/dsh-app-boot"], "0.2.2-rc.1");
assert.equal(pinned.peerDependencies["@deepseek-ai/dsh-base"], "0.2.2-rc.1");
assert.equal(pinned.dependencies.other, "^2");
assert.equal(mixed.dependencies["@deepseek-ai/dsh-app-boot"], "^0.2.2-rc.1");
assert.throws(() => cordisPin("0.1.5-rc.2"), /未支持的宿主/);
assert.throws(() => hostCordisOverrides("0.1.7-rc.1"), /未支持的宿主/);
assert.throws(() => cordisPin("0.2.0-rc.1"), /未支持的宿主/);
assert.throws(() => cordisPin("0.2.1-rc.1"), /未支持的宿主/);
assert.equal(cordisPin("0.2.2-rc.1"), "4.1.0");
assert.equal(cordisPin("0.2.2-rc.5"), "4.1.0");
assert.equal(cordisPin("0.3.0-rc.1"), "4.2.0");
assert.equal(cordisPin("0.3.0-rc.2"), "4.2.0");
assert.equal(cordisPin("0.3.0-rc.3"), "4.2.1");
assert.equal(cordisPin("0.3.0-rc.4"), "4.2.1");
assert.equal(hostCordisOverrides("0.2.2-rc.1")["@deepseek-ai/cordis-plugin-loader"], "1.1.0");
assert.equal(hostCordisOverrides("0.2.2-rc.1")["@deepseek-ai/cordis-plugin-group"], "1.1.0");
assert.equal(hostCordisOverrides("0.2.2-rc.1")["@deepseek-ai/cordis-plugin-hmr"], "1.1.0");
assert.equal(hostCordisOverrides("0.3.0-rc.1")["@deepseek-ai/cordis-plugin-loader"], "1.2.0");
assert.equal(hostCordisOverrides("0.3.0-rc.1")["@deepseek-ai/cordis-plugin-group"], "1.2.0");
assert.equal(hostCordisOverrides("0.3.0-rc.1")["@deepseek-ai/cordis-plugin-hmr"], "1.2.0");
assert.equal(hostCordisOverrides("0.3.0-rc.1")["@deepseek-ai/cordis-plugin-timer"], "1.3.0");
assert.equal(hostCordisOverrides("0.3.0-rc.2")["@deepseek-ai/cordis-plugin-loader"], "1.2.0");
assert.equal(hostCordisOverrides("0.3.0-rc.2")["@deepseek-ai/cordis-plugin-group"], "1.2.0");
assert.equal(hostCordisOverrides("0.3.0-rc.2")["@deepseek-ai/cordis-plugin-hmr"], "1.2.0");
assert.equal(hostCordisOverrides("0.3.0-rc.2")["@deepseek-ai/cordis-plugin-timer"], "1.3.0");
assert.equal(hostCordisOverrides("0.3.0-rc.3")["@deepseek-ai/cordis-plugin-loader"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.3")["@deepseek-ai/cordis-plugin-group"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.3")["@deepseek-ai/cordis-plugin-hmr"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.3")["@deepseek-ai/cordis-plugin-include"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.3")["@deepseek-ai/cordis-plugin-timer"], "1.3.1");
assert.equal(hostCordisOverrides("0.3.0-rc.4")["@deepseek-ai/cordis-plugin-loader"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.4")["@deepseek-ai/cordis-plugin-group"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.4")["@deepseek-ai/cordis-plugin-hmr"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.4")["@deepseek-ai/cordis-plugin-include"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.4")["@deepseek-ai/cordis-plugin-timer"], "1.3.1");
assert.equal(cordisPin("0.3.0-rc.5"), "4.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.5")["@deepseek-ai/cordis-plugin-loader"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.5")["@deepseek-ai/cordis-plugin-group"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.5")["@deepseek-ai/cordis-plugin-hmr"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.5")["@deepseek-ai/cordis-plugin-include"], "1.2.1");
assert.equal(hostCordisOverrides("0.3.0-rc.5")["@deepseek-ai/cordis-plugin-timer"], "1.3.1");
assert.equal(cordisPin("0.4.0-alpha.1"), "4.2.2-alpha.3");
assert.equal(hostCordisOverrides("0.4.0-alpha.1")["@deepseek-ai/cordis-plugin-loader"], "1.2.2-alpha.3");
assert.equal(hostCordisOverrides("0.4.0-alpha.1")["@deepseek-ai/cordis-plugin-group"], "1.2.2-alpha.3");
assert.equal(hostCordisOverrides("0.4.0-alpha.1")["@deepseek-ai/cordis-plugin-hmr"], "1.2.2-alpha.3");
assert.equal(hostCordisOverrides("0.4.0-alpha.1")["@deepseek-ai/cordis-plugin-include"], "1.2.2-alpha.3");
assert.equal(hostCordisOverrides("0.4.0-alpha.1")["@deepseek-ai/cordis-plugin-timer"], "1.3.2-alpha.3");
assert.equal(cordisPin("0.4.0-alpha.2"), "4.2.2-alpha.4");
assert.equal(hostCordisOverrides("0.4.0-alpha.2")["@deepseek-ai/cordis-plugin-loader"], "1.2.2-alpha.4");
assert.equal(hostCordisOverrides("0.4.0-alpha.2")["@deepseek-ai/cordis-plugin-group"], "1.2.2-alpha.4");
assert.equal(hostCordisOverrides("0.4.0-alpha.2")["@deepseek-ai/cordis-plugin-hmr"], "1.2.2-alpha.4");
assert.equal(hostCordisOverrides("0.4.0-alpha.2")["@deepseek-ai/cordis-plugin-include"], "1.2.2-alpha.4");
assert.equal(hostCordisOverrides("0.4.0-alpha.2")["@deepseek-ai/cordis-plugin-timer"], "1.3.2-alpha.4");
assert.equal(cordisPin("0.4.0-rc.1"), "4.3.0");
assert.equal(hostCordisOverrides("0.4.0-rc.1")["@deepseek-ai/cordis-plugin-loader"], "1.3.0");
assert.equal(hostCordisOverrides("0.4.0-rc.1")["@deepseek-ai/cordis-plugin-group"], "1.3.0");
assert.equal(hostCordisOverrides("0.4.0-rc.1")["@deepseek-ai/cordis-plugin-hmr"], "1.3.0");
assert.equal(hostCordisOverrides("0.4.0-rc.1")["@deepseek-ai/cordis-plugin-include"], "1.3.0");
assert.equal(hostCordisOverrides("0.4.0-rc.1")["@deepseek-ai/cordis-plugin-timer"], "1.4.0");
assert.equal(cordisPin("0.4.0-rc.2"), "4.3.0");
assert.equal(hostCordisOverrides("0.4.0-rc.2")["@deepseek-ai/cordis-plugin-loader"], "1.3.0");
assert.equal(hostCordisOverrides("0.4.0-rc.2")["@deepseek-ai/cordis-plugin-group"], "1.3.0");
assert.equal(hostCordisOverrides("0.4.0-rc.2")["@deepseek-ai/cordis-plugin-hmr"], "1.3.0");
assert.equal(hostCordisOverrides("0.4.0-rc.2")["@deepseek-ai/cordis-plugin-include"], "1.3.0");
assert.equal(hostCordisOverrides("0.4.0-rc.2")["@deepseek-ai/cordis-plugin-timer"], "1.4.0");
assert.throws(() => pluginPins("9.9.9"), /缺少 9\.9\.9 的插件 pin/);
const requiredPins = ["@deepseek-ai/cordis", "@deepseek-ai/cordis-plugin-group", "@deepseek-ai/cordis-plugin-hmr", "@deepseek-ai/cordis-plugin-include", "@deepseek-ai/cordis-plugin-loader", "@deepseek-ai/cordis-plugin-timer"];
for (const host of supportedHosts) {
  const overrides = hostCordisOverrides(host);
  for (const name of requiredPins) assert.ok(overrides[name], `${host} 缺少 ${name}`);
}
assert.equal(developmentHost, "0.4.0-rc.2");
assert.deepEqual(supportedHosts, ["0.2.2-rc.1", "0.2.2-rc.5", "0.3.0-rc.1", "0.3.0-rc.2", "0.3.0-rc.3", "0.3.0-rc.4", "0.3.0-rc.5", "0.4.0-alpha.1", "0.4.0-alpha.2", "0.4.0-rc.1", "0.4.0-rc.2"]);
assert.deepEqual(parseOptions(["--keep"]).versions, supportedHosts);
assert.equal(parseOptions(["--keep", supportedHosts[0]]).keep, true);
assert.deepEqual(parseOptions([supportedHosts[0], "--keep"]).versions, [supportedHosts[0]]);
assert.equal(parseOptions(["--list"]).list, true);
assert.equal(parseOptions(["--help"]).help, true);
for (const args of [["--wat"], ["--all", supportedHosts[0]], [supportedHosts[0], supportedHosts[1]], ["--list", "--keep"]]) {
  assert.throws(() => parseOptions(args));
}
assert.throws(() => parseOptions(["--serve"]), /单一版本/);
assert.throws(() => parseOptions(["--all", "--serve"]), /单一版本/);
assert.equal(parseOptions(["--serve", supportedHosts[0]]).serve, true);
const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
assert.equal(manifest.engines?.dsh, ">=0.2.2-rc.1 <0.5.0-0");
assertHostPeers(manifest.peerDependencies);
for (const [name, range] of Object.entries(manifest.peerDependencies)) {
  if (name.startsWith("@deepseek-ai/dsh-")) assert.equal(range, peerRange, name);
}
assert.equal(manifest.devDependencies["@deepseek-ai/cordis"], "4.3.0");
assert.equal(manifest.devDependencies["@deepseek-ai/schemastery"], "3.21.0");
for (const [name, version] of Object.entries(manifest.devDependencies)) {
  if (name.startsWith("@deepseek-ai/dsh-")) assert.equal(version, developmentHost, name);
}
const missing = { ...manifest.peerDependencies };
delete missing["@deepseek-ai/dsh-web-app"];
assert.throws(() => assertHostPeers(missing));
assert.throws(() => assertHostPeers({ ...manifest.peerDependencies, "@deepseek-ai/dsh-unknown": "1" }));
// 缺失工具必须在创建宿主沙箱前失败。
const temp = await mkdtemp(join(tmpdir(), "skills-missing-tool-"));
try {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "path"));
  Object.assign(env, { PATH: "", TEMP: temp, TMP: temp, TMPDIR: temp });
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/test-host-compatibility.mjs", import.meta.url)), supportedHosts[0]], { env, encoding: "utf8", timeout: 10000, windowsHide: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /PATH 中找不到可运行的 npm/);
  assert.deepEqual(await readdir(temp), []);
} finally { await rm(temp, { recursive: true, force: true }); }
const pathRoot = await mkdtemp(join(tmpdir(), "skills-compat-path-"));
try {
  const resolved = await resolveTempRoot(pathRoot);
  assert.equal(await sameExistingPath(pathRoot, resolved), true);
  assert.equal(await sameExistingPath(pathRoot, join(pathRoot, ".", "nested", "..")), true);
  assert.equal(await sameExistingPath(pathRoot, join(pathRoot, "missing")), false);
} finally { await rm(pathRoot, { recursive: true, force: true }); }
console.log("兼容参数、必需 peer 与缺失工具回归通过");
