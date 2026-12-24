// Issue #123 方案 B UI 回归：总开关/单项开关/分类禁用/按需提示/仓库视图/空目录清空/中英俄/失败刷新
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

let definition, component, cursor = 0, state = [];
const effects = [], outerState = [];
let innerState = [], mountedKey;
let activeLocale = "zh";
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

const skill = (name, extra = {}) => ({ name, description: "DESC_" + name, enabled: false, loadable: true, hasFrontmatter: true, invocationPolicyValid: true, ...extra });
let globalData = {
  writeDestinations: [{ key: "dsh", path: "C:/u/.dsh/skills", label: "DSH", available: true }],
  projects: [], trash: [], warnings: [],
  roots: [
    {
      key: "workbuddy",
      label: "WorkBuddy",
      exists: true,
      mutable: false,
      native: false,
      toggleable: true,
      enabled: false,
      selectionCount: 0,
      unavailableSelectionCount: 0,
      path: "D:/wb/skills",
      categories: [{ id: "cat1", name: "报告" }],
      categoryOrder: {},
      skills: [
        skill("weekly-report", { categoryId: "cat1", provenance: { kind: "root", repo: null, identity: null, url: null, category: null, path: null } }),
        skill("broken-skill", { loadable: false, hasFrontmatter: false }),
        skill("selected-missing", { selectedWhileOff: true, loadable: false }),
      ],
    },
    {
      key: "legacy-off",
      label: "Legacy Off",
      exists: true,
      mutable: false,
      native: false,
      toggleable: true,
      enabled: false,
      // 无 selectionCount → 旧后端兼容，不开放单项开关
      path: "D:/legacy/skills",
      categories: [],
      skills: [skill("legacy-one")],
    },
    {
      key: "empty-selected",
      label: "Empty Selected",
      exists: true,
      mutable: false,
      native: false,
      toggleable: true,
      enabled: false,
      selectionCount: 2,
      unavailableSelectionCount: 2,
      path: "D:/empty-sel/skills",
      categories: [],
      skills: [],
    },
  ],
};
const workspaces = [
  { name: "sel-only", path: "D:/work/sel", projectRoot: "D:/work/sel", registeredPaths: ["D:/work/sel"], available: true, skillCount: 0, hasSkillSelections: true },
  { name: "truly-empty", path: "D:/work/empty", projectRoot: "D:/work/empty", registeredPaths: ["D:/work/empty"], available: true, skillCount: 0, hasSkillSelections: false },
];
const calls = [];
let nextError = null;
let nextStatus = 400;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const body = options.body ? JSON.parse(options.body) : undefined;
  calls.push({ url: String(url), method: options.method || "GET", body });
  const path = String(url).replace("/api/michengai/dsh-skills-manager", "");
  if (nextError && path !== "/state" && path !== "/workspaces") {
    const err = nextError;
    const status = nextStatus;
    nextError = null;
    nextStatus = 400;
    return { ok: false, status, json: async () => err };
  }
  const data = path === "/state" ? globalData : path === "/workspaces" ? { items: workspaces } : path === "/workspace-skills" ? { warnings: [], roots: [] } : { name: body?.name || "ok" };
  return { ok: true, json: async () => ({ ok: true, data }) };
};
const tick = () => new Promise((resolve) => setImmediate(resolve));
const nodes = (node, result = []) => {
  if (!node || typeof node !== "object") return result;
  if (Array.isArray(node)) { node.forEach((item) => nodes(item, result)); return result; }
  if (typeof node.type === "function") {
    try {
      const rendered = node.type(node.props || {});
      return nodes(rendered, result);
    } catch {
      return result;
    }
  }
  result.push(node);
  if (Array.isArray(node.children)) node.children.forEach((child) => nodes(child, result));
  return result;
};
const textOf = (node) => typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(textOf).join("") : node?.children ? node.children.map(textOf).join("") : "";

try {
  new Function("window", await readFile(process.env.DSH_CLIENT_TEST_BUNDLE || new URL("../lib/client.js", import.meta.url), "utf8"))({ __ModuleLoader__: { load(value) { definition = value; } } });
  const client = definition.factory((id) => {
    if (id === "react") return react;
    if (id === "react/jsx-runtime") return { jsx: react.createElement, jsxs: react.createElement, Fragment: react.Fragment };
    if (id.startsWith("react-dom")) return { createPortal: (node) => node };
    if (id === "@deepseek-ai/dsh-client-ui-primitives") {
      return {
        Button: (props) => react.createElement("button", props, props.children),
        Checkbox: (props) => react.createElement("label", { className: props.className }, react.createElement("input", { type: "checkbox", checked: props.checked }), react.createElement("span", null, props.label)),
        Input: (props) => react.createElement("span", { className: props.className }, react.createElement("input", props)),
        Modal: (props) => props.open ? react.createElement("div", { role: "dialog", title: props.title }, props.children, props.footer) : null,
        Menu: (props) => react.createElement("div", { "data-menu-open": props.open, items: props.items, onSelect: props.onSelect }, props.anchor),
        SegmentedTabs: (props) => react.createElement("div", { role: "tablist" }, (props.items || []).map((item) => react.createElement("button", { type: "button", id: "dssm-tab-" + item.value, key: item.value, onClick: () => props.onChange?.(item.value) }, item.label))),
        Switch: function Switch(props) {
          return react.createElement("button", {
            type: "button",
            role: "switch",
            "aria-checked": props.checked,
            "aria-label": props.label,
            disabled: props.disabled,
            onClick: () => props.onChange?.(!props.checked),
          });
        },
      };
    }
    throw new Error("unexpected import: " + id);
  });

  let dict;
  client.apply({
    effect(fn) { fn(); },
    locale: {
      register(_ns, value) { dict = value; return () => {}; },
      getLocale() { return { active: activeLocale }; },
      bind() {
        return (key, params = {}) => {
          const table = dict[activeLocale] || dict.zh;
          const template = table[key] ?? key;
          return template.replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ""));
        };
      },
    },
    slots: {
      inject(_name, fn) { fn(); },
      register(options, fn) {
        if (options?.name === "settings.section") component = fn;
      },
    },
  });
  const t = (key, params = {}) => (dict[activeLocale][key] ?? key).replace(/\{(\w+)\}/g, (_m, name) => String(params[name] ?? ""));

  let tree;
  const render = () => {
    cursor = 0; state = outerState;
    const outer = component({ t, useSessions: (selector) => selector({ current: undefined }) });
    cursor = 0;
    const key = outer.props.key || "default";
    if (key !== mountedKey) { innerState = []; mountedKey = key; }
    state = innerState;
    tree = outer.type(outer.props);
    while (effects.length) effects.shift()();
    return tree;
  };
  const settle = async () => { for (let i = 0; i < 6; i++) await tick(); render(); };
  render(); await settle();

  const sources = () => nodes(tree).filter((n) => n.props?.className === "dssm-source");
  const find = (pred) => nodes(tree).find(pred);

  // 1. 空目录但有 selectionCount=2 的来源必须保留且总开关点亮
  const emptySelCard = sources().find((n) => n.props["data-source-key"] === "empty-selected");
  assert.ok(emptySelCard, "有保存选择的空来源必须保留清空入口");
  assert.ok(textOf(emptySelCard).includes("按需启用 · 已选 2 项"), "展示按需选择计数");
  assert.ok(textOf(emptySelCard).includes("含 2 项暂不可用"), "展示不可用选择数");
  const emptySelSwitch = nodes(emptySelCard).find((n) => n.props.role === "switch");
  assert.equal(emptySelSwitch.props["aria-checked"], true);
  assert.equal(emptySelSwitch.props["aria-label"], "关闭 Empty Selected 已选技能");

  // 2. 旧后端（缺少 selectionCount）保持旧行为：单项开关禁用
  const legacyCard = sources().find((n) => n.props["data-source-key"] === "legacy-off");
  nodes(legacyCard).find((n) => n.props.className === "dssm-source-toggle").props.onClick();
  render();
  const legacyOpen = sources().find((n) => n.props["data-source-key"] === "legacy-off");
  assert.equal(nodes(legacyOpen).find((n) => n.props["aria-label"] === t("skill.toggle") + " legacy-one").props.disabled, true, "缺 selectionCount 时不开放新交互");

  // 3. WorkBuddy 已关闭（selectionCount: 0）：总开关灭、label 为「恢复 WorkBuddy 原有配置」、提示文案正确、分类开关禁用、单项可点且发 policyMode: 'selection'
  const wbCard = sources().find((n) => n.props["data-source-key"] === "workbuddy");
  const wbSwitch = nodes(wbCard).find((n) => n.props.role === "switch");
  assert.equal(wbSwitch.props["aria-checked"], false);
  assert.equal(wbSwitch.props["aria-label"], "恢复 WorkBuddy 原有配置");
  nodes(wbCard).find((n) => n.props.className === "dssm-source-toggle").props.onClick();
  render();
  const wbOpen = sources().find((n) => n.props["data-source-key"] === "workbuddy");
  assert.ok(textOf(wbOpen).includes("可单独启用技能，打开来源将恢复原配置"));
  const catBtn = nodes(wbOpen).find((n) => n.props.className === "dssm-cat-main");
  catBtn.props.onClick();
  render();
  const wbCatOpen = sources().find((n) => n.props["data-source-key"] === "workbuddy");
  assert.equal(nodes(wbCatOpen).find((n) => n.props["aria-label"] === t("category.toggle") + " 报告").props.disabled, true, "关闭态分类批量开关保持禁用");
  const weeklySw = nodes(wbCatOpen).find((n) => n.props["aria-label"] === t("skill.toggle") + " weekly-report");
  assert.equal(!!weeklySw.props.disabled, false, "关闭态单项开关可用");
  assert.equal(weeklySw.props["aria-checked"], false);

  // 点击开启 weekly-report → 发出 policyMode: "selection"，且成功提示具备 role="status"
  weeklySw.props.onClick();
  await settle();
  const lastEnable = calls.filter((c) => c.url.endsWith("/enable")).at(-1);
  assert.deepEqual(lastEnable.body, { root: "workbuddy", name: "weekly-report", policyMode: "selection" });
  const okFeedback = find((n) => n.props?.className === "dssm-feedback");
  assert.equal(okFeedback?.props?.role, "status", "主面板成功提示必须具备 role=status");

  // 4. 模式冲突失败时不自动重放，触发 /state 重读，且主面板错误提示具备 role="alert"
  const stateCountBefore = calls.filter((c) => c.url.endsWith("/state")).length;
  nextError = { ok: false, code: "error.policy.modeChanged", error: "conflict" };
  nodes(sources().find((n) => n.props["data-source-key"] === "workbuddy"))
    .find((n) => n.props["aria-label"] === t("skill.toggle") + " weekly-report").props.onClick();
  await settle().catch(() => {});
  await settle();
  assert.ok(calls.filter((c) => c.url.endsWith("/state")).length > stateCountBefore, "modeChanged 后重读状态");
  assert.equal(calls.filter((c) => c.url.endsWith("/enable")).length, 2, "modeChanged 不自动重放");
  assert.ok(textOf(tree).includes(t("error.policy.modeChanged")));
  const errFeedback = find((n) => String(n.props?.className || "").includes("dssm-feedback") && String(n.props?.className || "").includes("dssm-error"));
  assert.equal(errFeedback?.props?.role, "alert", "主面板错误提示必须具备 role=alert");

  // 4b. HTTP 500 磁盘写失败时也必须重读 /state 且不自动重放
  const stateCountBefore500 = calls.filter((c) => c.url.endsWith("/state")).length;
  const enableCountBefore500 = calls.filter((c) => c.url.endsWith("/enable")).length;
  nextStatus = 500;
  nextError = { ok: false, code: "ENOSPC", error: "disk full" };
  nodes(sources().find((n) => n.props["data-source-key"] === "workbuddy"))
    .find((n) => n.props["aria-label"] === t("skill.toggle") + " weekly-report").props.onClick();
  await settle().catch(() => {});
  await settle();
  assert.ok(calls.filter((c) => c.url.endsWith("/state")).length > stateCountBefore500, "HTTP 500 写失败后应重读 /state");
  assert.equal(calls.filter((c) => c.url.endsWith("/enable")).length, enableCountBefore500 + 1, "HTTP 500 不应自动重放");
  const errFeedback500 = find((n) => String(n.props?.className || "").includes("dssm-feedback") && String(n.props?.className || "").includes("dssm-error"));
  assert.equal(errFeedback500?.props?.role, "alert", "HTTP 500 主面板错误提示必须具备 role=alert");

  // 4c. 窄屏 CSS（<=520px）下 .dssm-source-label 须允许换行避免按需徽章被裁切
  const styleText = textOf(find((n) => n.type === "style"));
  const narrowBlock = styleText.match(/@container\(max-width:520px\)\{([\s\S]*?)\}\.dssm-row-state/)?.[1] || "";
  assert.ok(narrowBlock.includes(".dssm-source-label{") && narrowBlock.includes("flex-wrap:wrap"), "520px 窄屏规则应允许 .dssm-source-label 换行");
  assert.ok(narrowBlock.includes("row-gap:4px"), "520px 窄屏换行后应保留 row-gap:4px");

  // 展开「未分类」检查不可加载未选项禁用 + 已选不可用项可取消并标「暂不可用」
  const wbForUncat = sources().find((n) => n.props["data-source-key"] === "workbuddy");
  const uncatBtn = nodes(wbForUncat).filter((n) => n.props.className === "dssm-cat-main").find((n) => textOf(n).includes(t("category.uncategorized")));
  assert.ok(uncatBtn, "未分类分组按钮存在");
  uncatBtn.props.onClick();
  render();
  const wbUncatOpen = sources().find((n) => n.props["data-source-key"] === "workbuddy");
  const brokenSw = nodes(wbUncatOpen).find((n) => n.props["aria-label"] === t("skill.toggle") + " broken-skill");
  assert.equal(brokenSw.props.disabled, true, "不可加载未选项禁止启用");
  const missingSelSw = nodes(wbUncatOpen).find((n) => n.props["aria-label"] === t("skill.toggle") + " selected-missing");
  assert.equal(missingSelSw.props["aria-checked"], true, "已选但不可用项开关保持选中态");
  assert.equal(!!missingSelSw.props.disabled, false, "已选但不可用项允许取消");
  assert.ok(textOf(wbUncatOpen).includes("暂不可用"), "已选但不可用项标注暂不可用");

  // 5. 按需态搜索不改变「已选」总数
  globalData.roots[0].selectionCount = 2;
  globalData.roots[0].skills[0].selectedWhileOff = true;
  render();
  find((n) => n.props.placeholder === t("search.placeholder")).props.onChange({ target: { value: "weekly" } });
  render();
  const wbFiltered = sources().find((n) => n.props["data-source-key"] === "workbuddy");
  assert.ok(textOf(wbFiltered).includes("按需启用 · 已选 2 项"), "搜索筛选不改变已选总数");
  assert.equal(nodes(wbFiltered).find((n) => n.props.role === "switch").props["aria-label"], "关闭 WorkBuddy 已选技能");
  assert.ok(textOf(wbFiltered).includes("关闭来源将清空已选项，再打开可恢复原配置"));
  find((n) => n.props.placeholder === t("search.placeholder")).props.onChange({ target: { value: "" } });
  render();

  // 6. 仓库视图同样显示按需徽章、提示与总开关语义，且保留有选择的空目录
  const groupMenu = nodes(tree).find((n) => Array.isArray(n.props?.items) && n.props.items.some((item) => item.id === "group:repo"));
  assert.ok(groupMenu, "分组菜单存在");
  groupMenu.props.onSelect("group:repo");
  render();
  const wbRepo = sources().find((n) => n.props["data-source-key"] === "workbuddy");
  assert.ok(wbRepo && textOf(wbRepo).includes("按需启用 · 已选 2 项"), "仓库视图显示按需徽章");
  assert.equal(nodes(wbRepo).find((n) => n.props.role === "switch").props["aria-label"], "关闭 WorkBuddy 已选技能");
  nodes(wbRepo).find((n) => n.props.className === "dssm-source-toggle").props.onClick();
  render();
  assert.ok(textOf(sources().find((n) => n.props["data-source-key"] === "workbuddy")).includes("关闭来源将清空已选项，再打开可恢复原配置"), "仓库视图展开后显示按需提示");
  const emptyRepo = sources().find((n) => n.props["data-source-key"] === "empty-selected");
  assert.ok(emptyRepo && textOf(emptyRepo).includes("按需启用 · 已选 2 项"), "仓库视图保留有选择的空目录来源");

  // 直接核查项目下拉保留 hasSkillSelections 的空工作区
  const projTab = find((n) => n.props.id === "dssm-tab-project");
  projTab.props.onClick();
  await settle();
  const wsDump = JSON.stringify(nodes(tree).map((n) => n.props?.items || []).flat());
  assert.ok(wsDump.includes("sel-only"), "项目下拉保留 hasSkillSelections=true 的空工作区");
  assert.equal(wsDump.includes("truly-empty"), false, "无技能无选择无自定义来源的空工作区仍隐藏");

  // 7. 英文与俄语文案 sanity check
  for (const loc of ["en", "ru"]) {
    activeLocale = loc;
    assert.notEqual(dict[loc]["source.closedHint"], undefined);
    assert.notEqual(dict[loc]["source.onDemandHint"], undefined);
    assert.notEqual(dict[loc]["source.restoreConfig"], undefined);
    assert.notEqual(dict[loc]["source.clearSelections"], undefined);
    assert.notEqual(dict[loc]["source.disableNamed"], undefined);
    assert.notEqual(dict[loc]["error.policy.invalidMode"], undefined);
    assert.notEqual(dict[loc]["error.policy.modeChanged"], undefined);
  }
  console.log("source selection ui ok");
} finally {
  globalThis.fetch = originalFetch;
}
