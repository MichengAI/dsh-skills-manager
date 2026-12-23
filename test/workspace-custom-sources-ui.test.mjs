// 项目页工作区自定义只读来源 UI 测试：入口菜单、空状态直开添加表单、扫描/添加/改目录/移除与失效保留。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

let definition, component, cursor = 0, state = [];
const effects = [], outerState = [];
let innerState = [], mountedKey;
const react = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter((child) => child != null && typeof child !== "boolean") }),
  useState(initial) { const index = cursor++, store = state; if (!(index in store)) store[index] = initial; return [store[index], (next) => { store[index] = typeof next === "function" ? next(store[index]) : next; }]; },
  useRef(value) { const index = cursor++; return state[index] || (state[index] = { current: value }); },
  useEffect(effect) { const index = cursor++; if (!(index in state)) { state[index] = true; effects.push(effect); } },
  useLayoutEffect() { cursor++; },
  forwardRef(render) { return render; },
  createContext() { return { Provider() {}, Consumer() {} }; },
  useMemo(fn) { return fn(); }, useCallback(fn) { return fn; }, useContext() { return {}; }, useId() { return "id"; }, memo(c) { return c; },
  Fragment: Symbol.for("react.fragment"), version: "18.3.1",
  Children: { map(children, fn) { return [].concat(children ?? []).filter((c) => c != null).map(fn); }, forEach() {}, count: () => 0, toArray: (c) => [].concat(c ?? []), only: (c) => c },
  isValidElement: (v) => !!v && typeof v === "object", cloneElement: (e) => e, createRef: () => ({ current: null }),
  Component: class { constructor(props) { this.props = props; } }, PureComponent: class { constructor(props) { this.props = props; } },
};

const skill = (name) => ({ name, description: "DESC_" + name, enabled: true, loadable: true });
const clientSource = await readFile(new URL("../src/client.ts", import.meta.url), "utf8");
assert.match(clientSource, /\.dssm-custom-candidate-text\{[^}]*min-width:0;flex:1/, "候选/孤儿项文本列需 flex:1 收缩截断长路径");
assert.match(clientSource, /\.dssm-custom-candidate-state\{[^}]*white-space:nowrap;flex:none/, "候选状态标签不折行也不被长路径挤压");
assert.match(clientSource, /\.dssm-custom-candidate button\{flex:none;white-space:nowrap\}/, "候选与孤儿移除按钮不折行也不被长路径挤压");
let workspaces = [
  { name: "alpha", path: "D:/work/alpha", projectRoot: "D:/work/alpha", registeredPaths: ["D:/work/alpha/packages/web"], available: true, skillCount: 1 },
  { name: "beta", path: "D:/work/beta", projectRoot: "D:/work/beta", registeredPaths: ["D:/work/beta"], available: true, skillCount: 0, hasCustomSources: true },
];
const details = {
  "D:/work/alpha": {
    project: { root: "D:/work/alpha", name: "alpha" },
    warnings: [],
    roots: [
      { key: "project-dsh:aaaa1111bbbb2222", scope: "project", kind: "project-dsh", localeKey: "projectDsh", label: "Project DSH", mutable: true, path: "D:/work/alpha/.dsh/skills", projectRoot: "D:/work/alpha", skills: [skill("alpha-one")] },
      { key: "project-claude:aaaa1111bbbb2222", scope: "project", kind: "project-claude", localeKey: "claude", label: "Claude", exists: true, toggleable: true, enabled: true, path: "D:/work/alpha/.claude/skills", projectRoot: "D:/work/alpha", skills: [skill("alpha-claude")] },
    ],
  },
  "D:/work/beta": {
    project: { root: "D:/work/beta", name: "beta" },
    warnings: [{ code: "warning.rootPath.missing", params: { path: "D:/work/beta/.missing/skills" }, error: "自定义技能目录不存在: D:/work/beta/.missing/skills" }],
    roots: [
      { key: "project-dsh:cccc3333dddd4444", scope: "project", kind: "project-dsh", localeKey: "projectDsh", label: "Project DSH", mutable: true, path: "D:/work/beta/.dsh/skills", projectRoot: "D:/work/beta", skills: [] },
      { key: "project-custom:cccc3333dddd4444:missing-agent", scope: "project", kind: "project-custom", custom: true, exists: false, mutable: false, native: false, toggleable: true, enabled: true, label: "Missing Agent", path: "D:/work/beta/.missing/skills", projectRoot: "D:/work/beta", skills: [] },
    ],
  },
};

let orphanedProjectCustomSources = [
  { id: "project-custom:eeee5555ffff6666:gone-agent", projectRoot: "D:/work/gone", label: "Gone Agent", path: "D:/work/gone/.gone/skills" },
];
let failOrphanRemove = false;
const calls = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const body = options.body ? JSON.parse(options.body) : undefined;
  calls.push({ url: String(url), method: options.method || "GET", body });
  const path = String(url).replace("/api/michengai/dsh-skills-manager", "");
  if (path === "/state") {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          projects: [],
          trash: [],
          warnings: orphanedProjectCustomSources.length
            ? [{ code: "warning.customSource.orphan", params: { count: orphanedProjectCustomSources.length }, error: "检测到已失效工作区的自定义来源" }]
            : [],
          orphanedProjectCustomSources: orphanedProjectCustomSources.slice(),
          roots: [{ key: "dsh", mutable: true, path: "C:/u/.dsh/skills", skills: [skill("global-one")] }],
        },
      }),
    };
  }
  if (path === "/workspaces") {
    return { ok: true, json: async () => ({ ok: true, data: { items: workspaces.slice() } }) };
  }
  if (path === "/workspace-skills") {
    const key = body.workspace.startsWith("D:/work/alpha") ? "D:/work/alpha" : "D:/work/beta";
    return { ok: true, json: async () => ({ ok: true, data: details[key] }) };
  }
  if (path === "/custom-source-scan") {
    return {
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          ok: true,
          root: "D:/work/alpha",
          candidates: [
            { path: "D:/work/alpha/.my-agent/skills", label: ".my-agent", group: "alpha", depth: 1, skillCount: 2, conflict: false, registered: false },
          ],
        },
      }),
    };
  }
  if (path === "/custom-source-add") {
    details["D:/work/alpha"].roots.push({
      key: "project-custom:aaaa1111bbbb2222:my-agent",
      scope: "project",
      kind: "project-custom",
      custom: true,
      exists: true,
      mutable: false,
      native: false,
      toggleable: true,
      enabled: true,
      label: ".my-agent",
      path: "D:/work/alpha/.my-agent/skills",
      projectRoot: "D:/work/alpha",
      skills: [skill("my-agent-skill")],
    });
    return { ok: true, json: async () => ({ ok: true, data: { ok: true, added: [{ id: "project-custom:aaaa1111bbbb2222:my-agent", label: ".my-agent", path: "D:/work/alpha/.my-agent/skills" }] } }) };
  }
  if (path === "/root-path") {
    const target = details["D:/work/alpha"].roots.find((r) => r.key === body.key);
    if (target) target.path = body.path;
    return { ok: true, json: async () => ({ ok: true, data: { ok: true, root: { key: body.key, path: body.path } } }) };
  }
  if (path === "/custom-source-remove") {
    if (failOrphanRemove && !body.workspace) {
      return { ok: false, status: 400, json: async () => ({ ok: false, code: "error.customSource.unknown", error: "未知自定义来源" }) };
    }
    details["D:/work/alpha"].roots = details["D:/work/alpha"].roots.filter((r) => r.key !== body.id);
    orphanedProjectCustomSources = orphanedProjectCustomSources.filter((r) => r.id !== body.id);
    return { ok: true, json: async () => ({ ok: true, data: { ok: true, removed: body.id } }) };
  }
  return { ok: true, json: async () => ({ ok: true, data: { ok: true } }) };
};

const tick = () => new Promise((resolve) => setImmediate(resolve));

try {
  new Function("window", await readFile(process.env.DSH_CLIENT_TEST_BUNDLE || new URL("../lib/client.js", import.meta.url), "utf8"))({ __ModuleLoader__: { load(value) { definition = value; } } });
  const client = definition.factory((id) => {
    if (id === "react") return react;
    if (id === "react/jsx-runtime") return { jsx: react.createElement, jsxs: react.createElement, Fragment: react.Fragment };
    if (id.startsWith("react-dom")) return { createPortal: (node) => node };
    if (id === "@deepseek-ai/dsh-client-ui-primitives") {
      return {
        Button: (props) => react.createElement("button", props, props.children),
        Input: (props) => react.createElement("span", { className: props.className }, react.createElement("input", props)),
        Modal: (props) => props.open ? react.createElement("div", { role: "dialog", title: props.title }, props.children, props.footer) : null,
        Menu: (props) => react.createElement("div", { "data-menu-open": props.open }, props.anchor, props.open ? props.items?.map((it) => react.createElement("button", { key: it.id, onClick: () => props.onSelect(it.id) }, it.label)) : null),
        Switch: (props) => react.createElement("button", { type: "button", role: "switch", "aria-checked": props.checked, "aria-label": props.label, disabled: props.disabled, onClick: () => props.onChange?.(!props.checked) }),
      };
    }
    throw new Error("unexpected require: " + id);
  });

  client.apply({
    effect() {},
    inject() {},
    slots: { inject(name, fn) { fn(); }, register(_options, fn) { component = fn; } },
  });
  const t = (key, params = {}) => (client.DICT.zh[key] || key).replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? "{" + name + "}"));
  let tree;
  function render() {
    state = outerState; cursor = 0;
    const view = component({ t, useSessions: (selector) => selector({ current: undefined }) });
    if (mountedKey !== view.props.key) { mountedKey = view.props.key; innerState = []; }
    state = innerState; cursor = 0; tree = view.type(view.props);
  }
  function nodes(node = tree) {
    if (!node || typeof node !== "object" || Array.isArray(node)) return [];
    if (typeof node.type === "function" && Array.isArray(node.props?.options) && node.props.label && node.props.onChange && !node.props.action) {
      return [{ type: "select-fixture", props: { "aria-label": node.props.ariaLabel || node.props.label, label: node.props.label, value: node.props.value, options: node.props.options, disabled: node.props.disabled, onChange: (event) => node.props.onChange(event?.target ? event.target.value : event) }, children: [] }];
    }
    if (typeof node.type === "function" && node.props?.action) {
      return [{ type: "action-button-fixture", props: { "aria-label": node.props.ariaLabel || node.props.label, title: node.props.label, disabled: node.props.disabled, icon: node.props.icon, options: node.props.options, onClick: (actionId) => node.props.onChange(typeof actionId === "string" ? actionId : node.props.options?.[0]?.value || "") }, children: [] }];
    }
    if (node.type?.name === "SkillSwitch" || node.type?.name === "Switch" || node.props?.closeLabel || (typeof node.type === "function" && node.props && "on" in node.props && typeof node.props.label === "string")) {
      return nodes(node.type({ ...node.props, children: node.children }));
    }
    if (typeof node.type === "function" && node.props && "open" in node.props && "onClose" in node.props) {
      return nodes(node.type({ ...node.props, children: node.children }));
    }
    return [node, ...node.children.flatMap(nodes)];
  }
  const find = (pred, root = tree) => nodes(root).find(pred);
  const settle = async () => { render(); while (effects.length) effects.splice(0).forEach((fn) => fn()); await tick(); await tick(); render(); };
  const hasTabLabel = (label, name) => label === name || (Array.isArray(label) && label.some((part) => part === name || (part?.props?.className === "dssm-scope-tab-label" && part.children?.includes(name))));
  const tab = async (name) => {
    const tabs = find((node) => node.props?.className === "dssm-scope-tabs" && Array.isArray(node.props.items));
    const option = tabs.props.items.find((item) => hasTabLabel(item.label, name));
    tabs.props.onChange(option.value); await settle();
  };

  await settle();
  await tab("项目技能");

  // 1. 项目技能页的 + 菜单在有可用工作区时包含「来源目录…」入口。
  const addAction = find((node) => node.type === "action-button-fixture" && node.props["aria-label"] === t("btn.add"));
  assert.ok(addAction, "项目技能页有加号操作菜单");
  assert.ok(addAction.props.options.some((o) => o.value === "root-path"), "项目页加号菜单包含「来源目录…」");

  // 2. 内置项目来源（.dsh / .claude）不显示「修改技能目录」图标按钮。
  const dshGroup = find((node) => node.props["data-source-key"] === "project-dsh:aaaa1111bbbb2222");
  const claudeGroup = find((node) => node.props["data-source-key"] === "project-claude:aaaa1111bbbb2222");
  assert.equal(find((node) => String(node.props["aria-label"] || "").startsWith(t("rootPath.edit")), dshGroup), undefined, "DSH 来源无改目录按钮");
  assert.equal(find((node) => String(node.props["aria-label"] || "").startsWith(t("rootPath.edit")), claudeGroup), undefined, "内置只读项目来源无改目录按钮");

  // 3. 当前工作区还没有自定义来源时，点击「来源目录…」直接打开添加表单（无空路径编辑保存按钮）。
  addAction.props.onClick("root-path");
  render();
  const dialog = () => find((node) => node.props.role === "dialog");
  assert.ok(dialog(), "来源目录弹窗已打开");
  const pathInput = find((node) => node.props.placeholder === t("customSource.path.placeholder") || node.props.placeholder === t("customSource.workspacePath.placeholder"));
  assert.ok(pathInput, "无工作区自定义来源时直接展开添加自定义来源输入框");
  assert.equal(find((node) => node.children?.includes(t("rootPath.save"))), undefined, "未选择已有自定义来源时不渲染无效的保存按钮");

  // 4. 在工作区弹窗里输入 "." 扫描候选并点击添加，请求必须带上 workspace。
  pathInput.props.onChange({ target: { value: "." } });
  render();
  find((node) => node.children?.includes(t("customSource.scan"))).props.onClick();
  await settle();
  const scanReq = calls.filter((c) => c.url.endsWith("/custom-source-scan")).at(-1);
  assert.deepEqual(scanReq.body, { path: ".", workspace: "D:/work/alpha/packages/web" }, "扫描请求携带当前工作区");
  const addCandBtn = find((node) => node.props.className === "dssm-custom-scan") && nodes(find((node) => node.props.className === "dssm-custom-scan")).find((node) => node.children?.includes(t("customSource.addOne")));
  assert.ok(addCandBtn, "扫描后显示添加按钮");
  const wsListCallsBeforeAdd = calls.filter((c) => c.url.endsWith("/workspaces")).length;
  addCandBtn.props.onClick();
  await settle();
  const addReq = calls.filter((c) => c.url.endsWith("/custom-source-add")).at(-1);
  assert.equal(addReq.body.workspace, "D:/work/alpha/packages/web", "添加请求携带当前工作区");
  assert.equal(addReq.body.sources[0].path, "D:/work/alpha/.my-agent/skills");
  assert.equal(calls.filter((c) => c.url.endsWith("/workspaces")).length, wsListCallsBeforeAdd + 1, "工作区添加自定义来源后刷新 /workspaces");

  // 5. 列表刷新后出现工作区自定义来源卡片，且带「修改技能目录」图标按钮。
  const customGroup = find((node) => node.props["data-source-key"] === "project-custom:aaaa1111bbbb2222:my-agent");
  assert.ok(customGroup, "工作区列表渲染新添加的自定义来源分组");
  const editCustomBtn = find((node) => String(node.props["aria-label"] || "").startsWith(t("rootPath.edit")), customGroup);
  assert.ok(editCustomBtn, "工作区自定义来源行有「修改技能目录」按钮");

  // 6. 点击行内「修改技能目录」，保存新路径与移除登记都携带 workspace。
  editCustomBtn.props.onClick();
  render();
  const editInput = find((node) => node.props.placeholder === t("rootPath.placeholder"));
  assert.equal(editInput.props.value, "D:/work/alpha/.my-agent/skills");
  editInput.props.onChange({ target: { value: ".other-agent/skills" } });
  render();
  const wsListCallsBeforeSave = calls.filter((c) => c.url.endsWith("/workspaces")).length;
  nodes().filter((node) => node.children?.includes(t("rootPath.save"))).at(-1).props.onClick();
  await settle();
  const saveReq = calls.filter((c) => c.url.endsWith("/root-path")).at(-1);
  assert.deepEqual(saveReq.body, { key: "project-custom:aaaa1111bbbb2222:my-agent", path: ".other-agent/skills", workspace: "D:/work/alpha/packages/web" }, "保存路径带 workspace");
  assert.equal(calls.filter((c) => c.url.endsWith("/workspaces")).length, wsListCallsBeforeSave + 1, "工作区修改来源路径后刷新 /workspaces");

  // 再次打开并点击移除登记（验证移除后只多刷一次 /workspace-skills 且刷新 /workspaces）
  find((node) => String(node.props["aria-label"] || "").startsWith(t("rootPath.edit")), find((node) => node.props["data-source-key"] === "project-custom:aaaa1111bbbb2222:my-agent")).props.onClick();
  render();
  const removeBtn = find((node) => node.children?.includes(t("customSource.remove")));
  assert.ok(removeBtn, "工作区自定义来源编辑弹窗显示移除登记按钮");
  const wsSkillCallsBeforeRemove = calls.filter((c) => c.url.endsWith("/workspace-skills")).length;
  const wsListCallsBeforeRemove = calls.filter((c) => c.url.endsWith("/workspaces")).length;
  removeBtn.props.onClick();
  await settle();
  const wsSkillCallsAfterRemove = calls.filter((c) => c.url.endsWith("/workspace-skills")).length;
  assert.equal(wsSkillCallsAfterRemove - wsSkillCallsBeforeRemove, 1, "移除工作区自定义来源后只刷新一次 /workspace-skills");
  assert.equal(calls.filter((c) => c.url.endsWith("/workspaces")).length, wsListCallsBeforeRemove + 1, "移除工作区自定义来源后刷新 /workspaces");
  const removeReq = calls.filter((c) => c.url.endsWith("/custom-source-remove")).at(-1);
  assert.deepEqual(removeReq.body, { id: "project-custom:aaaa1111bbbb2222:my-agent", workspace: "D:/work/alpha/packages/web" }, "移除请求携带 workspace");
  assert.equal(find((node) => node.props["data-source-key"] === "project-custom:aaaa1111bbbb2222:my-agent"), undefined, "移除后来源分组立即消失");

  // 7. 切换到只有 0 技能但有失效自定义来源的 beta 工作区：该自定义来源卡片仍应可见，不被 workspace.noSkills 吞掉。
  const wsPicker = find((node) => node.props["aria-label"] === t("filter.workspace"));
  wsPicker.props.onChange({ target: { value: "D:/work/beta" } });
  await settle();
  assert.ok(find((node) => node.props["data-source-key"] === "project-custom:cccc3333dddd4444:missing-agent"), "即使工作区技能数为 0，失效的自定义来源卡片也必须保留以便修复或移除");
  assert.ok(find((node) => node.props.role === "alert" && String(node.children?.[0] || "").includes("D:/work/beta/.missing/skills")), "工作区失效目录告警应在项目页展示");

  // 8. 无可用工作区时，项目页 + 菜单不应提供「来源目录…」。
  workspaces = [];
  await tab("全局技能");
  await tab("项目技能");
  const noWsAdd = find((node) => node.type === "action-button-fixture" && node.props["aria-label"] === t("btn.add"));
  assert.equal(noWsAdd.props.options.some((o) => o.value === "root-path"), false, "无可用工作区时隐藏来源目录菜单项");

  // 9. 全局页可查看并清理已失效工作区的孤儿自定义来源。
  await tab("全局技能");
  const globalAdd = find((node) => node.type === "action-button-fixture" && node.props["aria-label"] === t("btn.add"));
  globalAdd.props.onClick("root-path");
  render();
  const orphanItem = find((node) => node.props.className === "dssm-custom-candidate" && JSON.stringify(node.children).includes("Gone Agent"));
  assert.ok(orphanItem, "来源目录弹窗应列出已失效工作区的孤儿自定义来源");
  const orphanRemoveBtn = find((node) => node.children?.includes(t("customSource.remove")), orphanItem);
  assert.ok(orphanRemoveBtn, "孤儿自定义来源旁应提供移除登记按钮");
  failOrphanRemove = true;
  orphanRemoveBtn.props.onClick();
  await settle();
  const orphanAlert = find((node) => node.props.role === "alert", dialog());
  assert.ok(orphanAlert && String(orphanAlert.children?.[0] || "").includes(t("error.customSource.unknown")), "无选中来源弹窗中孤儿移除失败也应在弹窗内展示错误提示");
  assert.ok(find((node) => node.props.className === "dssm-custom-candidate" && JSON.stringify(node.children).includes("Gone Agent")), "移除失败时孤儿条目仍保留");
  failOrphanRemove = false;
  const wsListCallsBeforeOrphanRemove = calls.filter((c) => c.url.endsWith("/workspaces")).length;
  find((node) => node.children?.includes(t("customSource.remove")), find((node) => node.props.className === "dssm-custom-candidate" && JSON.stringify(node.children).includes("Gone Agent"))).props.onClick();
  await settle();
  const orphanRemoveReq = calls.filter((c) => c.url.endsWith("/custom-source-remove")).at(-1);
  assert.deepEqual(orphanRemoveReq.body, { id: "project-custom:eeee5555ffff6666:gone-agent" }, "孤儿清理请求不带 workspace");
  assert.equal(calls.filter((c) => c.url.endsWith("/workspaces")).length, wsListCallsBeforeOrphanRemove, "清理孤儿自定义来源不触发无谓的 /workspaces 扫描");
  assert.equal(find((node) => node.props.className === "dssm-custom-candidate" && JSON.stringify(node.children).includes("Gone Agent")), undefined, "清理后孤儿条目从弹窗消失");
  assert.equal(find((node) => node.props.role === "alert", dialog()), undefined, "再次清理成功后弹窗内错误提示消失");

  console.log("workspace-custom-sources UI tests passed");
} finally {
  globalThis.fetch = originalFetch;
}
