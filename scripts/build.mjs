// 统一从 src 生成可发布的 lib，避免运行产物成为手工维护入口。
// 先在同级暂存目录完成两端构建，成功后再替换，避免失败时破坏可安装产物。

import { access, readFile, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve, join } from "node:path";
import { build } from "esbuild";

// 客户端模块 id 跟随包名，fork 改名后无需手改 banner。
const packageName = JSON.parse(await readFile("package.json", "utf8")).name;

const outputDirectory = resolve("lib");
const stagingDirectory = resolve(`.dsh-skills-manager-build-${randomUUID()}`);
const backupDirectory = resolve(`.dsh-skills-manager-build-backup-${randomUUID()}`);
let previousOutputMoved = false;
let published = false;

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

try {
  await build({
    entryPoints: ["src/core.ts", "src/readonly-discovery.ts", "src/preset-skills.ts", "src/destination-picker.ts", "src/index.ts", "src/repositories.ts", "src/repository-updates.ts", "src/repository-git.ts", "src/repository-stars.ts", "src/skills-sh-catalog.ts", "src/catalog-skill.ts", "src/clawhub-catalog.ts", "src/provenance.ts", "src/token-count.ts"],
    outdir: stagingDirectory,
    outbase: "src",
    bundle: false,
    format: "esm",
    platform: "node",
    target: "node20",
  });

  await build({
    entryPoints: ["src/client.ts"],
    outfile: join(stagingDirectory, "client.js"),
    bundle: true,
    format: "cjs",
    platform: "browser",
    target: "es2022",
    external: ["react", "react-dom", "react/jsx-runtime", "react-dom/client", "@deepseek-ai/dsh-client-ui-primitives"],
    minify: true,
    define: { "process.env.NODE_ENV": "\"production\"" },
    banner: {
      js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(packageName)}, factory: (require) => {\nvar module = { exports: {} };\nvar exports = module.exports;`,
    },
    footer: { js: "return module.exports;\n} });" },
  });

  if (process.env.DSH_SKILLS_MANAGER_TEST_FAIL_BEFORE_PUBLISH === "1") {
    throw new Error("测试：在发布构建产物前中断");
  }

  if (await exists(outputDirectory)) {
    await rename(outputDirectory, backupDirectory);
    previousOutputMoved = true;
  }

  try {
    await rename(stagingDirectory, outputDirectory);
    published = true;
  } catch (error) {
    if (previousOutputMoved) await rename(backupDirectory, outputDirectory);
    throw error;
  }

  if (published && previousOutputMoved) await rm(backupDirectory, { recursive: true, force: true });
} finally {
  await rm(stagingDirectory, { recursive: true, force: true });
  if (published && previousOutputMoved && (await exists(backupDirectory))) {
    await rm(backupDirectory, { recursive: true, force: true });
  }
}

console.log("[dsh-skills-manager] 已从 src 生成 Host 与客户端发布产物");
