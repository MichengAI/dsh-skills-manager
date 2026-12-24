// 默认只校验；--write 从版本清单同步发布元数据和当前 README，历史 CHANGELOG 不参与生成。
import { readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import {
  supportedHosts,
  peerRange,
  developmentHost,
  assertHostPeers,
} from "./hosts.mjs";
const manifestUrl = new URL("../package.json", import.meta.url);
const original = await readFile(manifestUrl, "utf8");
const manifest = JSON.parse(original);
assertHostPeers(manifest.peerDependencies);
assert.equal(new Set(supportedHosts).size, supportedHosts.length);
assert(supportedHosts.includes(developmentHost));
for (const [field, value] of [
  ["peerDependencies", peerRange],
  ["devDependencies", developmentHost],
]) {
  for (const name of Object.keys(manifest[field])) {
    if (name.startsWith("@deepseek-ai/dsh-")) manifest[field][name] = value;
  }
}
if (manifest.engines && typeof manifest.engines === "object" && manifest.engines.dsh) {
  manifest.engines.dsh = peerRange;
}
const expected = JSON.stringify(manifest, null, 2) + "\n";
const write = process.argv.includes("--write");
if (write) await writeFile(manifestUrl, expected);
else
  assert.deepEqual(
    JSON.parse(original),
    manifest,
    "package.json 与 hosts.mjs 不一致；运行 node scripts/sync-hosts.mjs --write",
  );
const latestHost = supportedHosts.at(-1);
const shieldsHost = latestHost.replace(/(\d)-/g, "$1--");
for (const [file, pattern, line] of [
  [
    "README.en.md",
    /^- Plugin `[^`]+` is tested with DeepSeek Harness .*$/m,
    `- Plugin \`${manifest.version}\` is tested with DeepSeek Harness ${supportedHosts.map((v) => "`" + v + "`").join(", ")}.`,
  ],
  [
    "README.md",
    /^- `[^`]+` 已验证兼容 DeepSeek Harness .*$/m,
    `- \`${manifest.version}\` 已验证兼容 DeepSeek Harness ${supportedHosts.map((v) => "`" + v + "`").join("、")}。`,
  ],
  [
    "README.zh-CN.md",
    /^- `[^`]+` 已验证兼容 DeepSeek Harness .*$/m,
    `- \`${manifest.version}\` 已验证兼容 DeepSeek Harness ${supportedHosts.map((v) => "`" + v + "`").join("、")}。`,
  ],
  [
    "README.en.md",
    /^- Host compatibility: .*$/m,
    `- Host compatibility: DeepSeek Harness \`0.2.2-rc.1\` through \`0.4.x\` (\`${peerRange}\`), forwards-compatible with subsequent \`0.3.x\` and \`0.4.x\` releases without requiring routine plugin version bumps. Legacy versions and breaking changes in the \`0.5.0\` generation are rejected by the version gate. If you still use a \`0.1.x\` host, install plugin \`1.1.23\`; if you use a \`0.2.0.x\` or \`0.2.1.x\` host, install plugin \`1.4.12\` instead of \`@latest\`.`,
  ],
  [
    "README.md",
    /^- 宿主支持范围：.*$/m,
    `- 宿主支持范围：DeepSeek Harness \`0.2.2-rc.1\` 至 \`0.4.x\`（\`${peerRange}\`），自动支持后续全部 0.3.x 与 0.4.x 版本，同代宿主升级无需重复等待发版。早期版本与 \`0.5.0\` 代际破坏性更新由版本门拦截。仍在使用 \`0.1.x\` 的请安装插件 \`1.1.23\`；仍在使用 \`0.2.0.x\` / \`0.2.1.x\` 的请安装插件 \`1.4.12\`，不要装 \`@latest\`。`,
  ],
  [
    "README.zh-CN.md",
    /^- 宿主支持范围：.*$/m,
    `- 宿主支持范围：DeepSeek Harness \`0.2.2-rc.1\` 至 \`0.4.x\`（\`${peerRange}\`），自动支持后续全部 0.3.x 与 0.4.x 版本，同代宿主升级无需重复等待发版。早期版本与 \`0.5.0\` 代际破坏性更新由版本门拦截。仍在使用 \`0.1.x\` 的请安装插件 \`1.1.23\`；仍在使用 \`0.2.0.x\` / \`0.2.1.x\` 的请安装插件 \`1.4.12\`，不要装 \`@latest\`。`,
  ],
  [
    "README.en.md",
    /^  \[!\[DSH supported through [^[]+\]\(https:\/\/img\.shields\.io\/badge\/DSH-up%20to%20[^)]+\)\]\(#installation\)$/m,
    `  [![DSH supported through ${latestHost}](https://img.shields.io/badge/DSH-up%20to%20${shieldsHost}-2563eb.svg)](#installation)`,
  ],
  [
    "README.md",
    /^  \[!\[DSH 支持至 [^[]+\]\(https:\/\/img\.shields\.io\/badge\/DSH-%E6%94%AF%E6%8C%81%E8%87%B3%20[^)]+\)\]\(#安装\)$/m,
    `  [![DSH 支持至 ${latestHost}](https://img.shields.io/badge/DSH-%E6%94%AF%E6%8C%81%E8%87%B3%20${shieldsHost}-2563eb.svg)](#安装)`,
  ],
  [
    "README.zh-CN.md",
    /^  \[!\[DSH 支持至 [^[]+\]\(https:\/\/img\.shields\.io\/badge\/DSH-%E6%94%AF%E6%8C%81%E8%87%B3%20[^)]+\)\]\(#安装\)$/m,
    `  [![DSH 支持至 ${latestHost}](https://img.shields.io/badge/DSH-%E6%94%AF%E6%8C%81%E8%87%B3%20${shieldsHost}-2563eb.svg)](#安装)`,
  ],
  [
    "README.de.md",
    /^  \[!\[Kompatibel bis DSH [^[]+\]\(https:\/\/img\.shields\.io\/badge\/DSH-up%20to%20[^)]+\)\]\(#installation\)$/m,
    `  [![Kompatibel bis DSH ${latestHost}](https://img.shields.io/badge/DSH-up%20to%20${shieldsHost}-2563eb.svg)](#installation)`,
  ],
  [
    "README.es.md",
    /^  \[!\[Compatible hasta DSH [^[]+\]\(https:\/\/img\.shields\.io\/badge\/DSH-up%20to%20[^)]+\)\]\(#instalación\)$/m,
    `  [![Compatible hasta DSH ${latestHost}](https://img.shields.io/badge/DSH-up%20to%20${shieldsHost}-2563eb.svg)](#instalación)`,
  ],
  [
    "README.fr.md",
    /^  \[!\[Compatible jusqu'à DSH [^[]+\]\(https:\/\/img\.shields\.io\/badge\/DSH-up%20to%20[^)]+\)\]\(#installation\)$/m,
    `  [![Compatible jusqu'à DSH ${latestHost}](https://img.shields.io/badge/DSH-up%20to%20${shieldsHost}-2563eb.svg)](#installation)`,
  ],
  [
    "README.ja.md",
    /^  \[!\[DSH 対応バージョン [^[]+\]\(https:\/\/img\.shields\.io\/badge\/DSH-up%20to%20[^)]+\)\]\(#インストール\)$/m,
    `  [![DSH 対応バージョン ${latestHost}](https://img.shields.io/badge/DSH-up%20to%20${shieldsHost}-2563eb.svg)](#インストール)`,
  ],
  [
    "README.pt.md",
    /^  \[!\[Compatível até DSH [^[]+\]\(https:\/\/img\.shields\.io\/badge\/DSH-up%20to%20[^)]+\)\]\(#instalação\)$/m,
    `  [![Compatível até DSH ${latestHost}](https://img.shields.io/badge/DSH-up%20to%20${shieldsHost}-2563eb.svg)](#instalação)`,
  ],
  [
    "README.ru.md",
    /^  \[!\[Поддерживается до DSH [^[]+\]\(https:\/\/img\.shields\.io\/badge\/DSH-up%20to%20[^)]+\)\]\(#установка\)$/m,
    `  [![Поддерживается до DSH ${latestHost}](https://img.shields.io/badge/DSH-up%20to%20${shieldsHost}-2563eb.svg)](#установка)`,
  ],
]) {
  const url = new URL("../" + file, import.meta.url);
  const content = await readFile(url, "utf8");
  assert(pattern.test(content), `${file} 缺少兼容说明段落`);
  if (write) await writeFile(url, content.replace(pattern, line));
  else
    assert.equal(content.match(pattern)[0], line, `${file} 兼容说明需要同步`);
}
