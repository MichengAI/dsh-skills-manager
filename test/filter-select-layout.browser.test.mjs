// 在隔离无头 Chromium 中测量长路径筛选下拉与弹窗表单下拉布局，防止溢出容器或挤出右侧控件。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const browser = [
  process.env.CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((p) => p && existsSync(p));

function extractPrimitivesAssets(source) {
  const extractCss = (marker) => {
    const idx = source.indexOf(marker);
    assert.ok(idx >= 0, `未找到宿主模块样式 ${marker}`);
    const start = source.indexOf("`", idx) + 1;
    const end = source.indexOf("`", start);
    return source.slice(start, end);
  };
  const extractClassMap = (pattern) => {
    const match = source.match(pattern);
    assert.ok(match, `未找到宿主类名映射 ${pattern}`);
    return new Function(`return ${match[1]}`)();
  };
  return {
    css: [
      extractCss("src/client/Modal.module.css"),
      extractCss("Menu.module.css"),
      extractCss("src/client/Button.module.css"),
      extractCss("Input.module.css"),
    ].join("\n"),
    menuCss: extractClassMap(/\bMenu_module_css_default=(\{[^}]+\})/),
    buttonCss: extractClassMap(/\bButton_module_css_default=(\{[^}]+\})/),
    inputCss: extractClassMap(/\bInput_module_css_default=(\{[^}]+\})/),
    modalCss: extractClassMap(/\bModal_module_css_default=(\{[^}]+\})/),
  };
}

function measureInChromium(html) {
  const dir = mkdtemp(join(tmpdir(), "dssm-filter-layout-"));
  return dir.then(async (tmpDir) => {
    try {
      const htmlPath = join(tmpDir, "layout.html");
      await writeFile(htmlPath, html, "utf8");
      const args = [
        "--headless=new",
        "--disable-gpu",
        "--disable-background-networking",
        "--disable-extensions",
        "--no-default-browser-check",
        "--disable-crash-reporter",
        "--no-first-run",
        ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : []),
        `--user-data-dir=${join(tmpDir, "profile")}`,
        "--dump-dom",
        pathToFileURL(htmlPath).href,
      ];
      const output = execFileSync(browser, args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 60000,
        windowsHide: true,
      });
      const match = output.match(/<output>([\s\S]*?)<\/output>/);
      assert.ok(match, "无头 Chromium 未返回测量结果");
      return JSON.parse(match[1]);
    } finally {
      try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  });
}

function createHarness(primitivesAssets) {
  let cursor = 0;
  let state = [];
  const effects = [];
  const react = {
    createElement: (type, props, ...children) => ({
      type,
      props: props || {},
      children: children.flat(Infinity).filter((c) => c != null && typeof c !== "boolean"),
    }),
    useState(initial) {
      const index = cursor++;
      const store = state;
      if (!(index in store)) store[index] = initial;
      return [
        store[index],
        (next) => {
          store[index] = typeof next === "function" ? next(store[index]) : next;
        },
      ];
    },
    useRef(value) {
      const index = cursor++;
      return state[index] || (state[index] = { current: value });
    },
    useEffect(effect) {
      const index = cursor++;
      if (!(index in state)) {
        state[index] = true;
        effects.push(effect);
      }
    },
    useLayoutEffect() { cursor++; },
    forwardRef(render) { return render; },
    createContext() { return { Provider() {}, Consumer() {} }; },
    useMemo(fn) { return fn(); },
    useCallback(fn) { return fn; },
    useContext() { return {}; },
    useId() { return "id"; },
    memo(c) { return c; },
    Fragment: Symbol.for("react.fragment"),
    version: "18.3.1",
    Children: {
      map(children, fn) { return [].concat(children ?? []).filter((c) => c != null).map(fn); },
      forEach() {},
      count: () => 0,
      toArray: (c) => [].concat(c ?? []),
      only: (c) => c,
    },
    isValidElement: (v) => !!v && typeof v === "object",
    cloneElement: (e) => e,
    createRef: () => ({ current: null }),
  };

  const HostButton = Symbol("HostButton");
  const HostInput = Symbol("HostInput");
  const HostModal = Symbol("HostModal");
  const HostMenu = Symbol("HostMenu");
  const HostSwitch = Symbol("HostSwitch");
  const HostSegmentedTabs = Symbol("HostSegmentedTabs");

  const clsx = (...parts) => parts.filter(Boolean).join(" ");

  function toRealReact(node) {
    if (node == null || typeof node === "boolean") return null;
    if (typeof node === "string" || typeof node === "number") return node;
    if (Array.isArray(node)) return node.map(toRealReact);

    const { type, props = {}, children = [] } = node;
    if (type === react.Fragment) {
      return React.createElement(React.Fragment, null, ...children.map(toRealReact));
    }
    if (type === HostMenu) {
      return React.createElement(
        "span",
        { className: clsx(primitivesAssets.menuCss.root, props.className) },
        toRealReact(props.anchor),
      );
    }
    if (type === HostButton) {
      const sizeCls = primitivesAssets.buttonCss[props.size || "md"];
      const variantCls = props.variant ? primitivesAssets.buttonCss[props.variant] : "";
      return React.createElement(
        "button",
        {
          type: "button",
          className: clsx(primitivesAssets.buttonCss.button, sizeCls, variantCls, props.className),
          style: props.style,
          disabled: props.disabled,
          "aria-label": props["aria-label"],
          role: props.role,
        },
        ...(children.length ? children.map(toRealReact) : [props.children ? toRealReact(props.children) : null]),
      );
    }
    if (type === HostInput) {
      return React.createElement(
        "span",
        { className: clsx(primitivesAssets.inputCss.wrap, props.className) },
        React.createElement("input", {
          className: primitivesAssets.inputCss.input,
          value: props.value ?? "",
          placeholder: props.placeholder,
          readOnly: true,
        }),
      );
    }
    if (type === HostModal) {
      const { modalCss } = primitivesAssets;
      return React.createElement(
        "div",
        { className: clsx(modalCss.dialog, props.className), role: "dialog" },
        React.createElement(
          "div",
          { className: clsx(modalCss.content, props.contentClassName) },
          React.createElement("div", { className: modalCss.body }, ...children.map(toRealReact)),
        ),
        props.footer ? React.createElement("div", { className: modalCss.footer }, toRealReact(props.footer)) : null,
      );
    }
    if (type === HostSegmentedTabs) {
      return React.createElement("div", { className: props.className, role: "tablist" });
    }
    if (type === HostSwitch) {
      return React.createElement("button", { type: "button", role: "switch", "aria-checked": !!props.checked });
    }
    if (typeof type === "function") {
      // 仅展开当前分支用于静态结构序列化，使用独立零副作用临时 hook 槽位避免污染主状态。
      const savedState = state;
      const savedCursor = cursor;
      state = [];
      cursor = 0;
      let rendered;
      try {
        const nextProps = children.length ? { ...props, children: children.length === 1 ? children[0] : children } : props;
        rendered = type(nextProps);
      } finally {
        state = savedState;
        cursor = savedCursor;
      }
      return toRealReact(rendered);
    }
    const cleanProps = {};
    for (const [k, v] of Object.entries(props)) {
      if (k === "children" || k === "onClick" || k === "onChange" || k === "onKeyDown" || k === "onClose" || k === "onDragOver" || k === "onDragLeave" || k === "onDrop" || k === "ref") continue;
      cleanProps[k] = v;
    }
    if ((type === "input" || type === "textarea") && "value" in cleanProps && !("readOnly" in cleanProps)) {
      cleanProps.readOnly = true;
    }
    return React.createElement(type, cleanProps, ...children.map(toRealReact));
  }

  return {
    react,
    primitives: {
      Button: HostButton,
      Input: HostInput,
      Modal: HostModal,
      Menu: HostMenu,
      Switch: HostSwitch,
      SegmentedTabs: HostSegmentedTabs,
    },
    runEffects: () => effects.splice(0).forEach((fn) => fn()),
    withHookState: (outer, inner, fn) => {
      state = outer;
      cursor = 0;
      const outerView = fn();
      state = inner;
      cursor = 0;
      return outerView.type(outerView.props);
    },
    toMarkup: (vdom) => renderToStaticMarkup(toRealReact(vdom)),
  };
}

function findVdomNodes(node, out = []) {
  if (node == null || typeof node === "boolean" || typeof node === "string" || typeof node === "number") return out;
  if (Array.isArray(node)) {
    node.forEach((c) => findVdomNodes(c, out));
    return out;
  }
  if (typeof node.type === "function" && node.props && "userDestinations" in node.props) {
    return findVdomNodes(node.type(node.props), out);
  }
  out.push(node);
  if (Array.isArray(node.children)) node.children.forEach((c) => findVdomNodes(c, out));
  if (node.props?.anchor) findVdomNodes(node.props.anchor, out);
  return out;
}

test("真实构建产物：长路径工作区与来源筛选下拉及弹窗表单下拉不超出容器范围", async (t) => {
  if (!browser) {
    t.skip("未找到 Chromium，跳过浏览器布局测试");
    return;
  }

  const primJs = await readFile(new URL("../node_modules/@deepseek-ai/dsh-client-ui-primitives/lib/client.js", import.meta.url), "utf8");
  const primitivesAssets = extractPrimitivesAssets(primJs);
  const clientJs = await readFile(new URL("../lib/client.js", import.meta.url), "utf8");

  let definition;
  new Function("window", clientJs)({
    __ModuleLoader__: {
      load(value) { definition = value; },
    },
  });

  const harness = createHarness(primitivesAssets);
  const client = definition.factory((id) => {
    if (id === "react") return harness.react;
    if (id === "react/jsx-runtime") return { jsx: harness.react.createElement, jsxs: harness.react.createElement, Fragment: harness.react.Fragment };
    if (id.startsWith("react-dom")) return { createPortal: (node) => node };
    if (id === "@deepseek-ai/dsh-client-ui-primitives") return harness.primitives;
    throw new Error(`unexpected require: ${id}`);
  });

  let SkillManagerSection;
  client.apply({
    effect() {},
    slots: {
      inject(_name, fn) { fn(); },
      register(opts, fn) {
        if (opts.name === "settings.section") SkillManagerSection = fn;
      },
    },
  });
  assert.ok(SkillManagerSection, "必须注册 settings.section");

  const longWorkspacePath = "/Users/developer/Documents/Work/company/monorepo/very/long/nested/project/directory/front-end";
  const longSourceName = "very-long-organization-custom-skill-source-directory-name-example";
  const workspaces = [
    { name: "front-end", path: longWorkspacePath, projectRoot: longWorkspacePath, registeredPaths: [longWorkspacePath], available: true, skillCount: 1 },
    { name: "front-end", path: "/Users/developer/other/front-end", projectRoot: "/Users/developer/other/front-end", registeredPaths: ["/Users/developer/other/front-end"], available: true, skillCount: 0 },
    { name: "alpha", path: "/Users/developer/alpha", projectRoot: "/Users/developer/alpha", registeredPaths: ["/Users/developer/alpha"], available: true, skillCount: 1 },
  ];
  const globalData = {
    projects: [],
    trash: [],
    roots: [
      { key: "dsh", mutable: true, path: "C:/Users/dev/.dsh/skills", skills: [{ name: "s1", description: "d1", enabled: true, loadable: true }] },
      { key: "custom:long", custom: true, label: longSourceName, mutable: false, path: longWorkspacePath, skills: [{ name: "s2", description: "d2", enabled: true, loadable: true }] },
    ],
  };

  const originalFetch = globalThis.fetch;
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const outer = [];
  const inner = [];
  const translate = (key, params = {}) =>
    (client.DICT.zh[key] || key).replace(/\{(\w+)\}/g, (_, n) => String(params[n] ?? `{${n}}`));

  const renderSection = () =>
    harness.withHookState(outer, inner, () => SkillManagerSection({ t: translate, useSessions: () => undefined }));

  globalThis.fetch = async (url, options = {}) => {
    const path = String(url).replace("/api/michengai/dsh-skills-manager", "");
    const body = options.body ? JSON.parse(options.body) : {};
    if (path === "/state") return { ok: true, json: async () => ({ ok: true, data: globalData }) };
    if (path === "/workspaces") return { ok: true, json: async () => ({ ok: true, data: { items: workspaces } }) };
    if (path === "/workspace-skills") {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          data: {
            project: { root: body.workspace, name: "front-end" },
            warnings: [],
            roots: [{ key: "project-dsh:1", scope: "project", kind: "project-dsh", label: "Project DSH", mutable: true, path: `${body.workspace}/.dsh/skills`, projectRoot: body.workspace, skills: [] }],
          },
        }),
      };
    }
    return { ok: true, json: async () => ({ ok: true, data: {} }) };
  };

  try {
    let tree = renderSection();
    harness.runEffects();
    await tick(); await tick();
    tree = renderSection();

    // 1. 全局页选中超长来源名称，抓取全局筛选栏节点。
    const globalSourceSelect = findVdomNodes(tree).find((n) => n.props?.label === translate("filter.source"));
    assert.ok(globalSourceSelect, "全局页必须渲染来源筛选下拉");
    globalSourceSelect.props.onChange("custom:long");
    tree = renderSection();
    const globalFiltersNode = findVdomNodes(tree).find((n) => n.props?.className === "dssm-filters");
    const globalFiltersHtml = harness.toMarkup(globalFiltersNode);
    const styleNode = findVdomNodes(tree).find((n) => n.type === "style");
    const styleHtml = `<style>${styleNode.children.join("")}</style>`;

    // 2. 切到项目页并等待工作区列表加载（默认选中第一个同名超长路径 front-end）。
    const tabsNode = findVdomNodes(tree).find((n) => n.props?.className === "dssm-scope-tabs");
    tabsNode.props.onChange("project");
    tree = renderSection();
    harness.runEffects();
    await tick(); await tick();
    tree = renderSection();
    harness.runEffects();
    await tick(); await tick();
    tree = renderSection();

    const projectFiltersNode = findVdomNodes(tree).find((n) => n.props?.className === "dssm-filters");
    const projectFiltersHtml = harness.toMarkup(projectFiltersNode);

    // 3. 切到短工作区 alpha 作为对照组，确保短文案时紧凑显示不截断。
    const projectSelect = findVdomNodes(tree).find((n) => n.props?.label === translate("filter.workspace"));
    assert.ok(projectSelect, "项目页必须渲染工作区筛选下拉");
    projectSelect.props.onChange("/Users/developer/alpha");
    tree = renderSection();
    const shortProjectFiltersHtml = harness.toMarkup(findVdomNodes(tree).find((n) => n.props?.className === "dssm-filters"));

    // 4. 切回长路径工作区，打开创建弹窗（.dssm-destination-pair）。
    const projectSelect2 = findVdomNodes(tree).find((n) => n.props?.label === translate("filter.workspace"));
    projectSelect2.props.onChange(longWorkspacePath);
    tree = renderSection();
    const addMenu = findVdomNodes(tree).find((n) => n.props?.action === true && n.props?.label === translate("btn.add"));
    addMenu.props.onChange("create");
    tree = renderSection();
    const createModal = findVdomNodes(tree).find((n) => n.props?.title === translate("create.title"));
    assert.ok(createModal, "必须能打开创建弹窗");
    const destScope = findVdomNodes(createModal).find((n) => n.props?.label === translate("dest.scope"));
    destScope.props.onChange("workspace");
    tree = renderSection();
    const createModalWs = findVdomNodes(tree).find((n) => n.props?.title === translate("create.title"));
    const destWsSelect = findVdomNodes(createModalWs).find((n) => n.props?.label === translate("dest.workspace"));
    destWsSelect.props.onChange(longWorkspacePath);
    tree = renderSection();
    const createModalHtml = harness.toMarkup(findVdomNodes(tree).find((n) => n.props?.title === translate("create.title")));

    // 5. 切回全局页打开来源路径管理弹窗（.dssm-form > .dssm-field 独立 SourceSelect）。
    findVdomNodes(tree).find((n) => n.props?.className === "dssm-scope-tabs").props.onChange("user");
    tree = renderSection();
    findVdomNodes(tree).find((n) => n.props?.action === true && n.props?.label === translate("btn.add")).props.onChange("root-path");
    tree = renderSection();
    const rootModal = findVdomNodes(tree).find((n) => n.props?.title && findVdomNodes(n).some((c) => c.props?.label === translate("rootPath.source")));
    assert.ok(rootModal, "必须能打开来源路径管理弹窗");
    const rootSelect = findVdomNodes(rootModal).find((n) => n.props?.label === translate("rootPath.source"));
    rootSelect.props.onChange("custom:long");
    tree = renderSection();
    const rootModalLongHtml = harness.toMarkup(findVdomNodes(tree).find((n) => n.props?.title && findVdomNodes(n).some((c) => c.props?.label === translate("rootPath.source"))));

    const pageHtml = `<!doctype html><meta charset="utf-8">
      <style>${primitivesAssets.css}</style>
      ${styleHtml}
      <style>
        body { margin: 0; font-family: system-ui, -apple-system, sans-serif; }
        .host-settings-panel { box-sizing: border-box; padding: 16px; }
      </style>
      <div id="case-project-600" class="host-settings-panel" style="width:600px">
        <section class="dssm-section">${projectFiltersHtml}</section>
      </div>
      <div id="case-project-480" class="host-settings-panel" style="width:480px">
        <section class="dssm-section">${projectFiltersHtml}</section>
      </div>
      <div id="case-short-600" class="host-settings-panel" style="width:600px">
        <section class="dssm-section">${shortProjectFiltersHtml}</section>
      </div>
      <div id="case-global-600" class="host-settings-panel" style="width:600px">
        <section class="dssm-section">${globalFiltersHtml}</section>
      </div>
      <div id="case-root-modal">${rootModalLongHtml}</div>
      <div id="case-create-modal">${createModalHtml}</div>
      <output></output>
      <script>
        const must = (root, sel, name) => {
          const el = root.querySelector(sel);
          if (!el) throw new Error('missing ' + sel + ' in ' + name);
          return el;
        };
        const measureFilterBar = (containerId, selectCls) => {
          const panel = document.getElementById(containerId);
          const sec = must(panel, '.dssm-section', containerId).getBoundingClientRect();
          const filter = must(panel, '.' + selectCls, containerId);
          const wrap = must(filter, '.dssm-menu-select-wrap', containerId);
          const root = must(filter, 'span[class*="_root"]', containerId);
          const trigger = must(filter, '.dssm-menu-select-trigger', containerId);
          const label = must(filter, '.dssm-menu-select-label', containerId);
          const statusLabel = must(panel, '.dssm-status-filter .dssm-menu-select-label', containerId);
          const search = must(panel, '.dssm-search', containerId).getBoundingClientRect();
          const actions = must(panel, '.dssm-filter-actions', containerId).getBoundingClientRect();
          return {
            secRight: sec.right,
            filterRight: filter.getBoundingClientRect().right,
            wrapRight: wrap.getBoundingClientRect().right,
            rootRight: root.getBoundingClientRect().right,
            triggerRight: trigger.getBoundingClientRect().right,
            searchRight: search.right,
            searchWidth: search.width,
            actionsRight: actions.right,
            labelScrollW: label.scrollWidth,
            labelClientW: label.clientWidth,
            textOverflow: getComputedStyle(label).textOverflow,
            statusScrollW: statusLabel.scrollWidth,
            statusClientW: statusLabel.clientWidth,
          };
        };
        const measureModal = (containerId) => {
          const box = document.getElementById(containerId);
          const dlg = box.querySelector('[role="dialog"]').getBoundingClientRect();
          const wraps = [...box.querySelectorAll('.dssm-menu-select-wrap')];
          const roots = [...box.querySelectorAll('span[class*="_root"]')];
          const triggers = [...box.querySelectorAll('.dssm-menu-select-trigger')];
          const inputs = [...box.querySelectorAll('input')];
          const labels = [...box.querySelectorAll('.dssm-menu-select-label')];
          return {
            dlgRight: dlg.right,
            maxWrapRight: Math.max(...wraps.map((el) => el.getBoundingClientRect().right)),
            maxRootRight: Math.max(...roots.map((el) => el.getBoundingClientRect().right)),
            maxTriggerRight: Math.max(...triggers.map((el) => el.getBoundingClientRect().right)),
            maxInputRight: inputs.length ? Math.max(...inputs.map((el) => (el.parentElement || el).getBoundingClientRect().right)) : dlg.right,
            lastLabelEllipsis: labels.at(-1).scrollWidth > labels.at(-1).clientWidth && getComputedStyle(labels.at(-1)).textOverflow === 'ellipsis',
          };
        };
        try {
          document.querySelector('output').textContent = JSON.stringify({
            project600: measureFilterBar('case-project-600', 'dssm-project-filter'),
            project480: measureFilterBar('case-project-480', 'dssm-project-filter'),
            short600: measureFilterBar('case-short-600', 'dssm-project-filter'),
            global600: measureFilterBar('case-global-600', 'dssm-source-filter'),
            rootModal: measureModal('case-root-modal'),
            createModal: measureModal('case-create-modal'),
          });
        } catch (err) {
          document.querySelector('output').textContent = JSON.stringify({ scriptError: String(err && err.stack || err) });
        }
      </script>`;

    const metrics = await measureInChromium(pageHtml);
    assert.equal(metrics.scriptError, undefined, `页面测量脚本异常: ${metrics.scriptError}`);

    // 1. 600px 项目页长路径：工作区下拉、Host Menu root、触发按钮、搜索框与操作按钮全部不得超出容器，且状态文案完整、路径触发省略。
    assert.ok(metrics.project600.filterRight <= metrics.project600.secRight + 0.5, `项目下拉外层溢出容器: ${JSON.stringify(metrics.project600)}`);
    assert.ok(metrics.project600.rootRight <= metrics.project600.secRight + 0.5, `宿主 Menu root 溢出容器: ${JSON.stringify(metrics.project600)}`);
    assert.ok(metrics.project600.triggerRight <= metrics.project600.secRight + 0.5, `触发按钮溢出容器: ${JSON.stringify(metrics.project600)}`);
    assert.ok(metrics.project600.actionsRight <= metrics.project600.secRight + 0.5, `右侧操作按钮被挤出容器: ${JSON.stringify(metrics.project600)}`);
    assert.ok(metrics.project600.searchWidth >= 159, `搜索框宽度被过度挤压: ${JSON.stringify(metrics.project600)}`);
    assert.ok(metrics.project600.statusScrollW <= metrics.project600.statusClientW + 0.5, `状态筛选短文案不应被裁断: ${JSON.stringify(metrics.project600)}`);
    assert.ok(metrics.project600.labelScrollW > metrics.project600.labelClientW && metrics.project600.textOverflow === "ellipsis", `长工作区路径必须省略号截断: ${JSON.stringify(metrics.project600)}`);

    // 2. 480px 窄容器分支：所有包装层均不溢出 480px 容器，并触发省略号截断。
    assert.ok(metrics.project480.rootRight <= metrics.project480.secRight + 0.5, `窄容器下宿主 Menu root 溢出: ${JSON.stringify(metrics.project480)}`);
    assert.ok(metrics.project480.triggerRight <= metrics.project480.secRight + 0.5, `窄容器下触发按钮溢出: ${JSON.stringify(metrics.project480)}`);
    assert.ok(metrics.project480.actionsRight <= metrics.project480.secRight + 0.5, `窄容器下右侧操作按钮溢出: ${JSON.stringify(metrics.project480)}`);
    assert.ok(metrics.project480.labelScrollW > metrics.project480.labelClientW && metrics.project480.textOverflow === "ellipsis", `窄容器长路径必须省略号截断: ${JSON.stringify(metrics.project480)}`);

    // 3. 对照组：短工作区名称保持紧凑完整显示，不被截断。
    assert.ok(metrics.short600.labelScrollW <= metrics.short600.labelClientW + 0.5, `短工作区文案不应被截断: ${JSON.stringify(metrics.short600)}`);
    assert.ok(metrics.short600.actionsRight <= metrics.short600.secRight + 0.5, `对照组操作按钮应在容器内: ${JSON.stringify(metrics.short600)}`);

    // 4. 600px 全局页长来源名称：同样收缩并省略，不挤出搜索框与按钮。
    assert.ok(metrics.global600.triggerRight <= metrics.global600.secRight + 0.5, `全局页长来源触发器溢出: ${JSON.stringify(metrics.global600)}`);
    assert.ok(metrics.global600.actionsRight <= metrics.global600.secRight + 0.5, `全局页操作按钮被挤出: ${JSON.stringify(metrics.global600)}`);
    assert.ok(metrics.global600.labelScrollW > metrics.global600.labelClientW && metrics.global600.textOverflow === "ellipsis", `全局页长来源名必须省略号截断: ${JSON.stringify(metrics.global600)}`);

    // 5. 来源路径管理弹窗（.dssm-form > .dssm-field）与创建弹窗（.dssm-destination-pair）：长名称下不溢出弹窗边界。
    assert.ok(metrics.rootModal.maxRootRight <= metrics.rootModal.dlgRight + 0.5, `来源管理弹窗 Menu root 超出弹窗: ${JSON.stringify(metrics.rootModal)}`);
    assert.ok(metrics.rootModal.maxTriggerRight <= metrics.rootModal.dlgRight + 0.5, `来源管理弹窗下拉触发器超出弹窗: ${JSON.stringify(metrics.rootModal)}`);
    assert.ok(metrics.rootModal.maxInputRight <= metrics.rootModal.dlgRight + 0.5, `来源管理弹窗路径输入框超出弹窗: ${JSON.stringify(metrics.rootModal)}`);
    assert.ok(metrics.rootModal.lastLabelEllipsis, `来源管理弹窗长名称应省略号截断: ${JSON.stringify(metrics.rootModal)}`);
    assert.ok(metrics.createModal.maxRootRight <= metrics.createModal.dlgRight + 0.5, `创建弹窗 Menu root 超出弹窗: ${JSON.stringify(metrics.createModal)}`);
    assert.ok(metrics.createModal.maxTriggerRight <= metrics.createModal.dlgRight + 0.5, `创建弹窗目标工作区下拉超出弹窗: ${JSON.stringify(metrics.createModal)}`);
    assert.ok(metrics.createModal.maxInputRight <= metrics.createModal.dlgRight + 0.5, `创建弹窗输入框超出弹窗: ${JSON.stringify(metrics.createModal)}`);
    assert.ok(metrics.createModal.lastLabelEllipsis, `创建弹窗长工作区名应省略号截断: ${JSON.stringify(metrics.createModal)}`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
