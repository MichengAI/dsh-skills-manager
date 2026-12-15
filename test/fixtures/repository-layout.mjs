// 在隔离的 Chromium 中测量仓库行。复用实际渲染树和生产样式，不依赖外网或用户配置。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function renderNode(node) {
  if (typeof node !== "object") return node;
  if (node.type === "host-checkbox") return createElement("span", null, node.props.label);
  return createElement(node.type, node.props, ...node.children.map(renderNode));
}

/** 用页面返回的几何数据验证长版本文字收缩，星标与折叠按钮仍完整可见。 */
export async function checkRepositoryLayout(row, css) {
  const browser = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(p => p && existsSync(p));
  if (!browser) return console.warn("未找到 Chromium，跳过布局测量，可设置 CHROME_PATH 指定浏览器");
  const source = await readFile(new URL("../../src/client.ts", import.meta.url), "utf8");
  const base = source.match(/\.dssm-(?:source-[\w-]+|count)\{[^}]+\}/g).filter(rule => !rule.includes("display:none")).join("\n");
  const dir = await mkdtemp(join(tmpdir(), "dssm-row-"));
  try {
    const path = join(dir, "layout.html");
    await writeFile(path, `<!doctype html><meta charset="utf-8"><style>${base}\n${css}</style>
      <main>${renderToStaticMarkup(renderNode(row))}</main><output></output><script>
      const get = cls => document.querySelector('.dssm-' + cls);
      const results = [700, 480].map(width => {
        document.querySelector('main').style.width = width + 'px';
        const label = get('repo-version'), bounds = get('source-path').getBoundingClientRect();
        const badge = get('repo-stars'), stars = badge.getBoundingClientRect();
        return { width, visible: stars.width > 0 && stars.left >= bounds.left - 0.5 && stars.right <= bounds.right + 0.5,
          clipped: label.scrollWidth > label.clientWidth && getComputedStyle(label).textOverflow === 'ellipsis',
          gap: parseFloat(getComputedStyle(badge).columnGap), toggle: get('source-toggle').clientWidth };
      });
      document.querySelector('output').textContent = JSON.stringify(results);
      </script>`, "utf8");
    const args = [
      "--headless=new",
      "--disable-gpu",
      "--disable-background-networking",
      "--disable-extensions",
      "--no-default-browser-check",
      "--disable-crash-reporter",
      "--no-first-run",
      // Ubuntu 24.04 CI 默认禁用非特权 user namespace，Linux 无头测量需关闭沙箱。
      ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : []),
      `--user-data-dir=${join(dir, "profile")}`,
      "--dump-dom",
      pathToFileURL(path).href,
    ];
    const output = execFileSync(browser, args,
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000, windowsHide: true });
    const results = JSON.parse(output.match(/<output>(\[.*?\])<\/output>/)[1]);
    assert.equal(results.length, 2);
    for (const r of results) {
      assert.ok(r.visible && r.clipped && r.gap > 0 && r.toggle > 0, `仓库行布局异常 ${JSON.stringify(r)}`);
    }
    console.log("仓库行布局测量通过", results);
  } finally {
    // 调用方可能启用 mock.timers 冻结 setTimeout，不能使用带定时器重试的异步 rm。
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}
