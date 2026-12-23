// 项目页顶部选择已登记工作区：只读取所选项，来源与技能复用全局绘制及显式工作区操作。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const projectCss = await readFile(new URL("../src/client.ts", import.meta.url), "utf8");
function assertSourceCleanup() {
  assert.doesNotMatch(projectCss, /dssm-workspace|renderWorkspace|project\.searchHint/, "删除旧工作区折叠渲染、CSS和展开搜索提示");
  assert.doesNotMatch(projectCss, /\.dssm-filters \.dssm-search\{[^}]*margin-left:auto/, "搜索框紧跟筛选，不被推到工具栏最右侧");
  assert.match(projectCss, /\.dssm-filter-actions\{[^}]*margin-left:auto/, "搜索旁按钮组对齐到工具栏最右侧");
  assert.match(projectCss, /\.dssm-filter-actions\{[^}]*display:flex[^}]*gap:8px;flex:none/, "搜索右侧图标按钮组间距稳定");
  assert.match(projectCss, /\.dssm-source\{[^}]*background:transparent/, "来源卡片背景透出页面底色");
  assert.match(projectCss, /\.dssm-source-title\{[^}]*white-space:nowrap[^}]*flex:none/, "来源标题不因长路径折行");
  assert.doesNotMatch(projectCss, /\.dssm-source-title\{[^}]*overflow-wrap:anywhere/, "来源标题不再任意折行");
  assert.match(projectCss, /\.dssm-count\{[^}]*white-space:nowrap[^}]*flex:none/, "技能数量不因长路径折行");
  assert.match(projectCss, /\.dssm-source-path\{[^}]*min-width:0[^}]*max-width:50%[^}]*text-overflow:ellipsis/, "全局和项目来源路径不超过右半边并省略");
  assert.doesNotMatch(projectCss, /\.dssm-source-path\{max-width:320px\}/, "窄容器不再把路径放宽到 320px");
  assert.match(projectCss, /\.dssm-source-toggle\{[^}]*overflow:hidden/, "来源头裁切溢出的路径，避免盖住加号");
}

let definition, component, cursor = 0, state = [];
const effects = [], outerState = [];
let innerState = [], mountedKey;
const react = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter((child) => child != null && typeof child !== "boolean") }),
  useState(initial) { const index = cursor++, store = state; if (!(index in store)) store[index] = initial; return [store[index], (next) => { store[index] = typeof next === "function" ? next(store[index]) : next; }]; },
  useRef(value) { const index = cursor++; return state[index] || (state[index] = { current: value }); },
  useEffect(effect, deps) {
    const index = cursor++;
    const prev = state[index];
    const changed = !prev || !Array.isArray(deps) || !Array.isArray(prev.deps) || deps.length !== prev.deps.length || deps.some((value, i) => !Object.is(value, prev.deps[i]));
    if (changed) {
      state[index] = { deps };
      effects.push(effect);
    }
  },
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
const globalData = {
  writeDestinations: [{ key: "dsh", path: "C:/u/.dsh/skills", label: "DSH", available: true }],
  projects: [],
  trash: [],
  roots: [{ key: "dsh", mutable: true, path: "C:/u/.dsh/skills", skills: [skill("global-one")] }],
};
const workspaces = [
  { name: "alpha", path: "D:/work/alpha", projectRoot: "D:/work/alpha", registeredPaths: ["D:/work/alpha/packages/web", "D:/work/alpha"], available: true, skillCount: 2 },
  { name: "beta", path: "D:/work/beta", projectRoot: "D:/work/beta", registeredPaths: ["D:/work/beta"], available: true, skillCount: 1 },
  { name: "custom-empty", path: "D:/work/custom-empty", projectRoot: "D:/work/custom-empty", registeredPaths: ["D:/work/custom-empty"], available: true, skillCount: 0, hasCustomSources: true },
  { name: "empty", path: "D:/work/empty", projectRoot: "D:/work/empty", registeredPaths: ["D:/work/empty"], available: true, skillCount: 0 },
  { name: "ghost", path: "D:/work/ghost", registeredPaths: ["D:/work/ghost"], available: false, skillCount: 0 },
];
const details = {
  "D:/work/alpha": { project: { root: "D:/work/alpha", name: "alpha" }, warnings: [], roots: [
    { key: "project-dsh:a", scope: "project", kind: "project-dsh", localeKey: "projectDsh", label: "Project DSH", mutable: true, path: "D:/work/alpha/.dsh/skills", projectRoot: "D:/work/alpha", skills: [skill("alpha-one")] },
    { key: "project-claude:a", scope: "project", kind: "project-claude", localeKey: "claude", label: "Claude", exists: true, toggleable: true, enabled: true, path: "D:/work/alpha/.claude/skills", projectRoot: "D:/work/alpha", skills: [skill("alpha-two")] },
  ] },
  "D:/work/beta": { project: { root: "D:/work/beta", name: "beta" }, warnings: [], roots: [
    { key: "project-dsh:b", scope: "project", kind: "project-dsh", localeKey: "projectDsh", label: "Project DSH", mutable: true, path: "D:/work/beta/.dsh/skills", projectRoot: "D:/work/beta", skills: [] },
  ] },
  "D:/work/custom-empty": { project: { root: "D:/work/custom-empty", name: "custom-empty" }, warnings: [], roots: [
    { key: "project-custom:c:agent", scope: "project", kind: "project-custom", custom: true, exists: false, mutable: false, native: false, toggleable: true, enabled: true, label: "Empty Custom", path: "D:/work/custom-empty/.agent/skills", projectRoot: "D:/work/custom-empty", skills: [] },
  ] },
  "D:/work/empty": { project: { root: "D:/work/empty", name: "empty" }, warnings: [], roots: [
    { key: "project-dsh:e", scope: "project", kind: "project-dsh", localeKey: "projectDsh", label: "Project DSH", mutable: true, path: "D:/work/empty/.dsh/skills", projectRoot: "D:/work/empty", skills: [] },
  ] },
};
const calls = [];
let holdDetails = false, holdLists = false;
const detailResponses = [], listResponses = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const body = options.body ? JSON.parse(options.body) : undefined;
  calls.push({ url: String(url), method: options.method || "GET", body, headers: options.headers });
  const path = String(url).replace("/api/michengai/dsh-skills-manager", "");
  let data;
  if (path === "/state") data = globalData;
  else if (path === "/repositories") data = { repositories: [{ id: "repo-1", owner: "acme", name: "demo", skills: [] }], installRoots: [{ key: "dsh", path: "C:/u/.dsh/skills", label: "DSH", available: true }], catalogInstalls: [], catalogCopies: [], catalogUnknownIds: [], catalogWarnings: [] };
  else if (path === "/repositories/refresh") data = { id: body?.id || "repo-1", owner: "acme", name: "demo", skills: [] };
  else if (path === "/workspaces") {
    if (holdLists) return new Promise(resolve => listResponses.push({ resolve }));
    data = { items: workspaces.slice() };
  }
  else if (path === "/workspace-skills") {
    if (holdDetails) return new Promise(resolve => detailResponses.push({ workspace: body.workspace, resolve }));
    if (body.workspace === "D:/work/ghost") return { ok: false, status: 400, json: async () => ({ ok: false, code: "error.workspace.unavailable", error: "工作区目录不可用", params: { path: body.workspace } }) };
    if (!["D:/work/alpha/packages/web", "D:/work/alpha", "D:/work/beta", "D:/work/custom-empty", "D:/work/empty"].includes(body.workspace)) return { ok: false, status: 400, json: async () => ({ ok: false, code: "error.workspace.unregistered", error: "请选择已登记的工作区" }) };
    data = details[body.workspace === "D:/work/alpha/packages/web" ? "D:/work/alpha" : body.workspace];
  } else data = { name: "ok" };
  return { ok: true, json: async () => ({ ok: true, data }) };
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
        Menu: (props) => react.createElement("div", { "data-menu-open": props.open }, props.anchor, props.open ? props.items?.map(it => react.createElement("button", { key: it.id, onClick: () => props.onSelect(it.id) }, it.label)) : null),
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
    throw new Error("unexpected require: " + id);
  });
  const workspaceListListeners = new Set();
  const effectCleanups = [];
  let workspaceModelSnapshot = {
    items: [
      { workspaceId: "ws-a", path: "D:/work/alpha", title: "alpha", sessionIds: [] },
      { workspaceId: "ws-b", path: "D:/work/beta", title: "beta", sessionIds: [] },
      { workspaceId: "ws-g", path: "D:/work/ghost", title: "ghost", sessionIds: [] },
    ],
    archivedSessionIds: [],
  };
  const workspaceModel = {
    subscribe(fn) { workspaceListListeners.add(fn); return () => workspaceListListeners.delete(fn); },
    getSnapshot() { return workspaceModelSnapshot; },
  };
  const emitWorkspaceModel = (next) => {
    workspaceModelSnapshot = next;
    for (const fn of [...workspaceListListeners]) fn();
  };
  client.apply({
    effect() {},
    inject(deps, fn) {
      if (Array.isArray(deps) && deps.includes("workspaces")) {
        fn({
          workspaces: { list: workspaceModel },
          effect(cleanupFn) {
            const cleanup = cleanupFn?.();
            if (typeof cleanup === "function") effectCleanups.push(cleanup);
          },
        });
      }
    },
    slots: { inject(name, fn) { fn(); }, register(options, fn) { component = fn; } },
  });
  const t = (key, params = {}) => (client.DICT.zh[key] || key).replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? "{" + name + "}"));
  let tree, currentSession = undefined;
  function render() {
    state = outerState; cursor = 0;
    const view = component({ t, useSessions: (selector) => selector({ current: currentSession }) });
    if (mountedKey !== view.props.key) { mountedKey = view.props.key; innerState = []; }
    state = innerState; cursor = 0; tree = view.type(view.props);
  }
  function linkedNodes(value, out = []) {
    if (value == null || typeof value === "boolean" || typeof value === "string" || typeof value === "number") return out;
    if (Array.isArray(value)) { value.forEach((item) => linkedNodes(item, out)); return out; }
    out.push(value); return out;
  }
  function nodes(node = tree) {
    if (!node || typeof node !== "object" || Array.isArray(node)) return [];
    if (typeof node.type === "function" && Array.isArray(node.props?.options) && node.props.label && node.props.onChange && !node.props.action) {
      return [{
        type: "select-fixture",
        props: {
          "aria-label": node.props.ariaLabel || node.props.label,
          label: node.props.label,
          value: node.props.value,
          options: node.props.options,
          disabled: node.props.disabled,
          onChange: (event) => node.props.onChange(event?.target ? event.target.value : event)
        },
        children: []
      }];
    }
    if (typeof node.type === "function" && node.props?.action) {
      return [{
        type: "action-button-fixture",
        props: {
          "aria-label": node.props.ariaLabel || node.props.label,
          title: node.props.label,
          disabled: node.props.disabled,
          icon: node.props.icon,
          options: node.props.options,
          style: { width: 22 },
          variant: "outline",
          className: node.props.icon ? "dssm-icon-action" : undefined,
          onClick: (actionId) => {
            if (typeof actionId === "string") node.props.onChange(actionId);
            else node.props.onChange(node.props.options?.[0]?.value || "");
          },
          onChange: (event) => node.props.onChange(event?.target ? event.target.value : event),
        },
        children: []
      }];
    }
    if (node.type?.name === "SkillSwitch" || node.type?.name === "Switch" || node.props?.closeLabel || (typeof node.type === "function" && node.props && "on" in node.props && typeof node.props.label === "string")) return nodes(node.type({ ...node.props, children: node.children }));
    // 目标选择器是普通函数组件：渲染出它的子树，才能断言其中的控件。
    if (typeof node.type === "function" && node.props && "userDestinations" in node.props) return nodes(node.type(node.props));
    const nested = linkedNodes(node.children);
    if (typeof node.type === "function") {
      for (const key of ["header", "extra", "actions", "title", "description", "anchor"]) linkedNodes(node.props?.[key], nested);
      if (Array.isArray(node.props?.items)) node.props.items.forEach((item) => { linkedNodes(item?.label, nested); linkedNodes(item?.extra, nested); linkedNodes(item?.children, nested); });
    }
    return [node, ...nested.flatMap((child) => nodes(child))];
  }
  const find = (predicate) => nodes().find(predicate);
  const rows = () => nodes().filter((node) => node.props.className === "dssm-name").map((node) => node.children[0]);
  const viewCleanups = [];
  const settle = async () => {
    render();
    effects.splice(0).forEach((effect) => {
      const cleanup = effect();
      if (typeof cleanup === "function") viewCleanups.push(cleanup);
    });
    await tick(); await tick(); render();
  };
  const hasTabLabel = (label, name) => label === name || (Array.isArray(label) && label.some((part) => part === name || (part?.props?.className === "dssm-scope-tab-label" && part.children?.includes(name))));
  const tab = async (name) => {
    const tabs = find((node) => node.props?.className === "dssm-scope-tabs" && Array.isArray(node.props.items));
    const option = tabs.props.items.find((item) => hasTabLabel(item.label, name));
    tabs.props.onChange(option.value); await settle();
  };
  const workspaceGroups = () => nodes().filter((node) => node.props.className === "dssm-workspace");
  const picker = () => find(node => node.props["aria-label"] === t("filter.workspace"));
  const choose = async (path) => { picker().props.onChange({ target: { value: path } }); await settle(); };
  const textOf = (node) => JSON.stringify(nodes(node).flatMap((n) => n.children.filter((c) => typeof c === "string")));

  await settle();
  const globalFilters = find(node => node.props.className === "dssm-filters");
  const globalActions = nodes(globalFilters).find(node => node.props.className === "dssm-filter-actions");
  assert.ok(globalActions, "全局技能的操作按钮与搜索同排");
  for (const action of nodes(globalActions).filter(node => node.props["aria-label"])) {
    assert.ok(action.props.icon, "全局技能操作按钮使用图标");
    assert.equal(action.children.length, 0, "全局技能操作按钮不显示可见文字");
    assert.ok(action.props.title, "全局技能图标按钮保留悬停提示");
    assert.equal(action.props.style.width, 22, "工具栏图标按钮与技能行同尺寸");
    assert.equal(action.props.variant, "outline", "工具栏图标按钮与技能行同为带框样式");
    assert.equal(action.props.className, "dssm-icon-action", "工具栏图标按钮复用技能行边框样式");
  }
  const createAction = nodes(globalActions).find(node => node.props["aria-label"] === t("btn.add") || node.props["aria-label"] === t("btn.create"));
  assert.equal(createAction.props.style.backgroundColor, undefined, "搜索旁的创建按钮不覆盖主题背景色");
  assert.equal(createAction.props.style.color, undefined, "搜索旁的按钮不内联强调色");
  const globalCheckUpdates = nodes(globalActions).find(node => node.props["aria-label"] === t("repo.checkUpdates"));
  assert.ok(globalCheckUpdates, "全局技能工具栏应提供检查更新快捷图标按钮");
  await tab("项目技能");

  // 默认只读选择首个可用登记项，不依赖当前会话，不扫其他项目。
  assert.equal(currentSession, undefined);
  assert.ok(picker(), "顶部有工作区下拉");
  assert.equal(workspaceGroups().length, 0, "不再有外层工作区折叠");
  assert.deepEqual(picker().props.options.map(o => o.value), ["D:/work/alpha/packages/web", "D:/work/beta", "D:/work/custom-empty"], "下拉列表隐藏不可用工作区与纯空工作区，保留含自定义来源的空工作区");
  assert.equal(picker().props.options.some(o => o.value === "D:/work/ghost"), false, "不可用工作区不显示在项目技能下拉列表中");
  assert.equal(picker().props.options.some(o => o.value === "D:/work/empty"), false, "无技能且无自定义来源的工作区不显示在项目技能下拉列表中");
  assert.deepEqual(rows(), ["alpha-one", "alpha-two"]);
  const scans = calls.filter(c => c.url.endsWith("/workspace-skills"));
  assert.equal(scans.length, 1);
  assert.deepEqual(scans[0].body, { workspace: "D:/work/alpha/packages/web" }, "只请求登记路径，不推导项目根");
  assert.equal(find(node => node.props.className === "dssm-summary"), undefined);
  assert.equal(find(node => node.props.className === "dssm-source-filter"), undefined);
  const filters = find(node => node.props.className === "dssm-filters");
  const controls = nodes(filters);
  assert.deepEqual(controls.filter(node => [t("filter.status"), t("filter.workspace"), t("search")].includes(node.props["aria-label"])).map(node => node.props["aria-label"]), [t("filter.status"), t("filter.workspace"), t("search")]);
  const filterActions = nodes(filters).find(node => node.props.className === "dssm-filter-actions");
  assert.ok(filterActions, "项目技能的操作按钮与搜索同排");
  for (const action of nodes(filterActions).filter(node => node.props["aria-label"])) {
    assert.ok(action.props.icon, "操作按钮使用图标");
    assert.equal(action.children.length, 0, "操作按钮不再显示可见文字");
    assert.ok(action.props.title, "图标按钮保留悬停提示");
    assert.equal(action.props.style.width, 22, "项目页工具栏图标按钮与技能行同尺寸");
    assert.equal(action.props.variant, "outline", "项目页搜索旁按钮与技能行同为带框样式");
    assert.equal(action.props.className, "dssm-icon-action", "项目页搜索旁按钮复用技能行边框样式");
    assert.equal(action.props.style.backgroundColor, undefined, "项目页搜索旁按钮不设置强调底色");
  }
  const projectCheckUpdates = nodes(filterActions).find(node => node.props["aria-label"] === t("repo.checkUpdates"));
  assert.ok(projectCheckUpdates, "项目技能工具栏应提供检查更新快捷图标按钮");
  await choose("D:/work/ghost");
  await choose("D:/unregistered");
  await choose("D:/work/empty");
  assert.deepEqual(rows(), ["alpha-one", "alpha-two"], "合成事件也不能选择不可用、未登记或已隐藏的纯空项");
  assert.equal(calls.filter(c => c.url.endsWith("/workspace-skills")).length, 1);
  await choose("D:/work/custom-empty");
  assert.deepEqual(rows(), [], "切换含自定义来源的空工作区不泄漏 alpha 技能");
  assert.ok(find(node => node.props["data-source-key"] === "project-custom:c:agent"), "保留含自定义来源的空工作区以便管理来源");
  await choose("D:/work/beta");
  assert.deepEqual(rows(), [], "切换 beta 工作区不泄漏 alpha 技能");
  assert.ok(find(node => node.children.includes(t("workspace.noSkills"))));
  await choose("D:/work/alpha/packages/web");
  assert.deepEqual(rows(), ["alpha-one", "alpha-two"]);
  assert.equal(calls.filter(c => c.url.endsWith("/workspace-skills")).length, 3, "切回已缓存工作区不重复扫描");

  // 刷新只重读所选项目，不清缓存后永远停在 loading。
  const beforeRefresh = calls.filter(c => c.url.endsWith("/workspace-skills")).length;
  details["D:/work/alpha"].roots[0].skills.push(skill("alpha-new"));
  find(node => node.props["aria-label"] === t("btn.refresh") && node.props.onClick).props.onClick();
  await settle();
  assert.equal(calls.filter(c => c.url.endsWith("/workspace-skills")).length, beforeRefresh + 1, "刷新重新读取所选工作区");
  assert.ok(rows().includes("alpha-new"), "刷新后所选项显示新详情");
  assert.deepEqual(rows().slice(0, 2), ["alpha-one", "alpha-new"], "刷新保持所选工作区");
  details["D:/work/alpha"].roots[0].skills.pop();

  // 5. 连续刷新：只读所选工作区，最新响应获胜；旧失败不能覆盖新成功。
  holdDetails = true;
  const refreshProjects = async () => { find(node => node.props["aria-label"] === t("btn.refresh") && node.props.onClick).props.onClick(); await settle(); };
  await refreshProjects();
  assert.ok(find(node => node.children.includes(t("workspace.loading"))), "刷新时所选项目有 loading 提示");
  assert.equal(detailResponses.length, 1, "只重读所选工作区");
  await refreshProjects();
  assert.equal(detailResponses.length, 2, "再次刷新发起新请求");
  const response = (roots) => ({ ok: true, json: async () => ({ ok: true, data: { roots } }) });
  detailResponses[1].resolve(response(details["D:/work/alpha"].roots));
  await settle();
  assert.ok(rows().includes("alpha-one"), "最新详情返回后正常显示");
  detailResponses[0].resolve({ ok: false, status: 400, json: async () => ({ ok: false, error: "stale failure" }) });
  await settle();
  assert.equal(find(node => JSON.stringify(node.children).includes("stale failure")), undefined, "过期错误不能覆盖最新成功");
  await refreshProjects();
  detailResponses[2].resolve({ ok: false, status: 400, json: async () => ({ ok: false, error: "fresh failure" }) });
  await settle();
  assert.ok(find(node => node.props.role === "alert" && JSON.stringify(node.children).includes("fresh failure")), "最新错误可见且不永远 loading");
  holdDetails = false;
  await refreshProjects();
  assert.ok(rows().includes("alpha-one"), "错误后刷新可恢复");

  // 6. 启停带 workspace，只改所选工作区的副本；完成后只刷新这个工作区。
  const sw = find((node) => node.props["aria-label"] === t("skill.toggle") + " alpha-one");
  sw.props.onClick(); await tick(); await tick(); render();
  const toggle = calls.filter((c) => c.method === "POST" && c.url.endsWith("/disable")).at(-1);
  assert.deepEqual(toggle.body, { root: "project-dsh:a", name: "alpha-one", workspace: "D:/work/alpha/packages/web" }, "启停请求带所选工作区的登记路径");
  assert.ok(calls.filter((c) => c.url.endsWith("/workspace-skills")).length >= 2, "操作后重新读取该工作区");

  // 7. 来源总开关同样带 workspace。
  const sourceSwitch = find((node) => String(node.props["aria-label"] || "").includes(t("source.toggle")));
  sourceSwitch.props.onClick(); await tick(); await tick(); render();
  const sourceCall = calls.filter((c) => c.method === "POST" && /\/source-(en|dis)able$/.test(c.url)).at(-1);
  assert.equal(sourceCall.body.workspace, "D:/work/alpha/packages/web");
  assert.equal(sourceCall.body.root, "project-claude:a");

  // 被覆盖副本仍可独立启停；项目停用后显示由谁接管；提示只在发起操作的页签出现。
  const alphaClaude = details["D:/work/alpha"].roots.find((r) => r.kind === "project-claude").skills[0];
  alphaClaude.shadowedBy = { root: "project-dsh:a", name: "alpha-two" };
  await settle();
  const shadowedSwitch = find((node) => node.props["aria-label"] === t("skill.toggle") + " alpha-two");
  assert.equal(shadowedSwitch.props.disabled, false, "被覆盖副本仍允许独立设置启停");
  delete alphaClaude.shadowedBy;
  alphaClaude.enabled = false;
  alphaClaude.fallbackTo = { root: "dsh", name: "alpha-two", scope: "user" };
  await settle();
  details["D:/work/alpha"].roots.find((r) => r.kind === "project-claude").skills[0] = alphaClaude;
  // 重新读取以拿到被修改后的详情
  await refreshProjects();
  const fallbackNote = find((node) => node.props.className === "dssm-note dssm-fallback");
  assert.ok(fallbackNote, "项目停用行显示接管来源");
  assert.ok(String(fallbackNote.children[0]).startsWith("当前使用全局 ") && String(fallbackNote.children[0]).endsWith(" 副本。"), "文案来自翻译，指向用户级来源");
  assert.equal(find((node) => node.props["aria-label"] === t("skill.toggle") + " alpha-two").props["aria-checked"], false, "提示不改变副本的停用状态");

  const feedback = () => find((node) => node.props.className === "dssm-feedback" && node.children.includes(t("result.updated")));
  find((node) => node.props["aria-label"] === t("skill.toggle") + " alpha-one").props.onClick(); await tick(); await tick(); render();
  assert.ok(feedback(), "操作结果显示在发起操作的页面");
  await tab("发现技能");
  assert.equal(feedback(), undefined, "仓库页不显示项目页的操作结果");
  await tab("回收站");
  assert.equal(feedback(), undefined, "回收站不显示项目页的操作结果");
  await tab("项目技能");

  // 8. 搜索只筛选所选工作区的技能。
  const search = find((node) => node.props["aria-label"] === t("search"));
  search.props.onChange({ target: { value: "alpha-two" } }); await settle();
  assert.deepEqual(rows(), ["alpha-two"], "搜索只留命中的技能");
  search.props.onChange({ target: { value: "" } }); await settle();

  // 8b. 回收站里的项目条目：恢复请求带上该项目的登记路径，不依赖当前会话。
  globalData.trash = [
    { id: "trash-proj", name: "removed-proj", deletedAt: "2026-09-12T00:00:00Z", root: { scope: "project", projectName: "alpha", projectRoot: "D:/work/alpha" } },
    { id: "trash-orphan", name: "removed-orphan", deletedAt: "2026-09-12T00:00:00Z", root: { scope: "project", projectName: "gone", projectRoot: "D:/work/gone" } },
    { id: "trash-user", name: "removed-user", deletedAt: "2026-09-12T00:00:00Z", root: { scope: "user" } },
  ];
  await tab("项目技能"); await tab("回收站");
  assert.equal(nodes().some((node) => node.children.some((child) => typeof child === "string" && child.includes("待处理技能"))), false, "回收站列表不再重复待处理数量，页签徽标已经显示数量");
  // 回收站条目有独立容器与信息层级，操作区成组，不改变恢复请求的授权范围。
  const trashCards = nodes().filter((node) => node.props.className === "dssm-trash-item");
  assert.equal(trashCards.length, 3);
  assert.equal(trashCards[0].props.role, "group", "每个回收站条目独立成组");
  assert.equal(trashCards[0].props["aria-label"], "removed-proj");
  const trashMeta = nodes(trashCards[0]).find((node) => node.props.className === "dssm-trash-meta");
  assert.ok(trashMeta, "名称与次级信息分层");
  const trashTime = nodes(trashMeta).find((node) => node.type === "time");
  assert.equal(trashTime?.props.dateTime, globalData.trash[0].deletedAt, "删除时间保留机器可读值");
  assert.ok(nodes(trashMeta).some((node) => node.props.className === "dssm-trash-source"), "来源单独显示为次级标签");
  const trashActions = nodes(trashCards[0]).find((node) => node.props.className === "dssm-trash-actions");
  assert.ok(trashActions, "恢复与删除集中在独立操作区");
  const restoreIcon = nodes(trashActions).find((node) => node.props["aria-label"] === t("btn.restore"));
  const deleteIcon = nodes(trashActions).find((node) => node.props["aria-label"] === t("btn.delete.forever"));
  assert.ok(restoreIcon && deleteIcon, "回收站行操作统一为带可访问标签的图标按钮");
  for (const button of [restoreIcon, deleteIcon]) {
    assert.notEqual(button.props.type, "text", "行内使用描边图标，不回退为工具栏 text 按钮");
    assert.match(button.props.className, /\bdssm-icon-action\b/);
    assert.ok(button.props.size === "sm" || button.props.size === "small", "图标按钮使用紧凑尺寸");
    assert.ok(button.props.icon, "复用 16px 描边图标");
    assert.equal(button.props.style.width, 22, "操作盒与全局技能图标一致");
    assert.equal(button.props.title, button.props["aria-label"], "悬停与无障碍名称保留原动作说明");
    assert.equal(button.children.length, 0, "行内不再绘制文字按钮");
  }
  assert.ok(deleteIcon.props.danger === true || deleteIcon.props.className.includes("danger"), "永久删除保留危险图标语义");
  const css = nodes().filter((node) => node.type === "style").map((node) => node.children.join("")).join("");
  assert.match(css, /\.dssm-trash-item\{[^}]*border:0\.5px solid var\(--dsw-alias-border-l2/, "回收站条目有宿主主题细边框");
  assert.match(css, /\.dssm-trash-item\{[^}]*background:transparent/, "回收站和全局技能一样使用透明背景");
  assert.match(css, /\.dssm-trash-item\{[^}]*padding:11px 13px/, "回收站留白与技能行一致");
  assert.match(css, /\.dssm-trash-source\{[^}]*background:transparent/, "来源信息不再另铺偏亮的标签底色");
  assert.match(css, /\.dssm-trash-meta\{[^}]*color:var\(--dsw-alias-label-tertiary/, "时间等次级信息降低亮度");
  assert.match(css, /@container\(max-width:520px\)\{\.dssm-trash-item\{grid-template-columns:minmax\(0,1fr\)\}/, "窄面板操作区换行");
  const restoreButtons = () => nodes().filter((node) => node.props["aria-label"] === t("btn.restore"));
  assert.equal(restoreButtons().length, 3);
  const callsBefore = calls.length;
  restoreButtons()[0].props.onClick(); await tick(); await tick(); render();
  const restoreProj = calls.slice(callsBefore).find((c) => c.url.endsWith("/trash-restore"));
  assert.deepEqual(restoreProj.body, { id: "trash-proj", workspace: "D:/work/alpha/packages/web" }, "项目条目带原项目的登记路径");
  const afterFirst = calls.length;
  restoreButtons()[1].props.onClick(); await tick(); await tick(); render();
  const restoreOrphan = calls.slice(afterFirst).find((c) => c.url.endsWith("/trash-restore"));
  assert.deepEqual(restoreOrphan.body, { id: "trash-orphan" }, "找不到登记路径时不编造 workspace，交给服务端按当前会话判断并报错");
  const afterSecond = calls.length;
  restoreButtons()[2].props.onClick(); await tick(); await tick(); render();
  const restoreUser = calls.slice(afterSecond).find((c) => c.url.endsWith("/trash-restore"));
  assert.deepEqual(restoreUser.body, { id: "trash-user" }, "用户级条目不带 workspace");

  // 切换工作区时只显示自己的缓存/加载态，旧 alpha 响应不能盖过 beta。
  await tab("项目技能");
  holdDetails = true;
  const raceStart = detailResponses.length;
  await refreshProjects();
  await choose("D:/work/beta");
  assert.deepEqual(rows(), []);
  assert.ok(find(node => node.children.includes(t("workspace.loading"))));
  assert.equal(detailResponses.length, raceStart + 2);
  detailResponses[raceStart + 1].resolve(response([{ ...details["D:/work/beta"].roots[0], skills: [skill("beta-one")] }]));
  await settle();
  assert.deepEqual(rows(), ["beta-one"]);
  detailResponses[raceStart].resolve(response(details["D:/work/alpha"].roots));
  await settle();
  assert.deepEqual(rows(), ["beta-one"], "旧工作区响应只写自己的缓存");
  find(node => node.props["aria-label"] === t("search")).props.onChange({ target: { value: "alpha-one" } });
  await settle();
  assert.deepEqual(rows(), [], "搜索不会读未选中的 alpha 缓存");
  assert.ok(find(node => node.children.includes(t("empty.search"))));
  find(node => node.props["aria-label"] === t("search")).props.onChange({ target: { value: "" } });
  await settle();
  await tab("全局技能"); await tab("项目技能");
  assert.equal(picker().props.value, "D:/work/beta", "重读列表保留当前选择");
  await choose("D:/work/alpha/packages/web");
  assert.deepEqual(rows(), ["alpha-one", "alpha-two"]);
  holdDetails = false;

  // 刷新列表进行中打开写入弹窗：新列表请求接管后也不能让项目页卡在 loading。
  await tab("项目技能");
  holdLists = true;
  const pendingStart = listResponses.length;
  await refreshProjects();
  find(node => (node.props["aria-label"] === t("btn.add") || node.props["aria-label"] === t("btn.create")) && node.props.onClick).props.onClick();
  await settle();
  assert.equal(listResponses.length, pendingStart + 2);
  listResponses[pendingStart + 1].resolve({ ok: true, json: async () => ({ ok: true, data: { items: workspaces.slice() } }) });
  await settle();
  find(node => node.children.includes(t("btn.cancel")) && node.props.onClick).props.onClick();
  await settle();
  assert.deepEqual(rows(), ["alpha-one", "alpha-two"], "写入弹窗列表接管刷新后仍加载当前所选工作区");
  listResponses[pendingStart].resolve({ ok: false, status: 500, json: async () => ({ ok: false, error: "stale list failure" }) });
  await settle();
  assert.equal(find(node => node.props.role === "alert" && textOf(node).includes("stale list failure")), undefined);
  holdLists = false;

  // 重名用登记路径区分（仅统计可用工作区，不被已删除同名项污染）；失效/删除回落可用项，不请求失效路径。
  const originalWorkspaces = workspaces.slice();
  workspaces.push({ name: "alpha", path: "D:/work/other", registeredPaths: ["D:/work/other"], available: false, skillCount: 0 });
  await refreshProjects();
  assert.equal(picker().props.options.find(option => option.value === "D:/work/alpha/packages/web").label, "alpha", "不可用同名项不触发可见项路径消歧");
  workspaces.push({ name: "alpha", path: "D:/work/alpha-copy", registeredPaths: ["D:/work/alpha-copy"], available: true, skillCount: 1 });
  await refreshProjects();
  assert.ok(picker().props.options.filter(option => option.label.startsWith("alpha")).every(option => option.label.includes(option.value)), "多个可用重名选项附登记路径");
  workspaces.pop();
  const beforeInvalid = calls.filter(call => call.url.endsWith("/workspace-skills")).length;
  workspaces[0] = { ...workspaces[0], available: false };
  await refreshProjects();
  assert.equal(picker().props.value, "D:/work/beta");
  assert.equal(calls.filter(call => call.url.endsWith("/workspace-skills")).length, beforeInvalid + 1, "只读回落后的可用项");
  assert.deepEqual(calls.filter(call => call.url.endsWith("/workspace-skills")).at(-1).body, { workspace: "D:/work/beta" });
  workspaces.splice(0, workspaces.length, originalWorkspaces.find(row => row.path === "D:/work/empty"));
  const beforeAllEmpty = calls.filter(call => call.url.endsWith("/workspace-skills")).length;
  await refreshProjects();
  assert.deepEqual(picker().props.options, [], "全部工作区纯空时下拉列表为空");
  assert.equal(picker().props.disabled, true, "全部工作区纯空时禁用下拉");
  assert.equal(picker().props.value, "");
  assert.ok(find(node => node.children.includes(t("project.noSkills"))), "全部工作区纯空时显示 project.noSkills 空状态提示");
  assert.equal(calls.filter(call => call.url.endsWith("/workspace-skills")).length, beforeAllEmpty);
  workspaces.splice(0, workspaces.length, originalWorkspaces.find(row => !row.available));
  const beforeNoUsable = calls.filter(call => call.url.endsWith("/workspace-skills")).length;
  await refreshProjects();
  assert.deepEqual(picker().props.options, [], "全部工作区不可用时下拉列表为空");
  assert.equal(picker().props.disabled, true, "没有可用工作区时禁用下拉");
  assert.equal(picker().props.value, "");
  assert.ok(find(node => node.children.includes(t("workspace.unavailable"))));
  assert.equal(calls.filter(call => call.url.endsWith("/workspace-skills")).length, beforeNoUsable);
  workspaces.length = 0;
  await refreshProjects();
  assert.equal(picker().props.value, "");
  assert.ok(find(node => node.children.includes(t("project.empty"))));
  assert.deepEqual(rows(), []);
  workspaces.push(...originalWorkspaces);
  await refreshProjects();
  assert.deepEqual(rows(), ["alpha-one", "alpha-two"], "列表恢复后重新选择首个可用项");

  // 连续刷新列表也采用最新响应，旧成功不能把被删除的选择复活。
  holdLists = true;
  const listRaceStart = listResponses.length;
  await refreshProjects(); await refreshProjects();
  listResponses[listRaceStart + 1].resolve({ ok: true, json: async () => ({ ok: true, data: { items: [] } }) });
  await settle();
  listResponses[listRaceStart].resolve({ ok: true, json: async () => ({ ok: true, data: { items: originalWorkspaces } }) });
  await settle();
  assert.deepEqual(picker().props.options, [], "旧列表响应不能复活删除的工作区");
  assert.deepEqual(rows(), []);
  holdLists = false;
  await refreshProjects();

  // 8c. 空工作区自动隐藏与动态刷新：删除当前项目最后一个技能不立刻跳走，切走或刷新后收起；创建/导入/回收站恢复后自动出现。
  {
    // 新建弹窗里的目标选择器仍列出纯空工作区，不受项目页浏览筛选影响。
    const addMenu = find(node => node.type === "action-button-fixture" && node.props["aria-label"] === t("btn.add"));
    assert.ok(addMenu, "应找到添加操作按钮");
    addMenu.props.onClick("create");
    await settle();
    const createDialog = find(node => node.props?.role === "dialog");
    const destScope = nodes(createDialog).find(node => node.props?.label === t("dest.scope"));
    assert.ok(destScope, "打开新建弹窗后显示目标范围选择");
    destScope.props.onChange("workspace");
    render();
    const destWs = nodes(find(node => node.props?.role === "dialog")).find(node => node.props?.label === t("dest.workspace"));
    assert.ok(destWs.props.options.some(o => o.value === "D:/work/empty"), "新建弹窗仍须列出纯空工作区");
    const cancelBtn = nodes().filter(node => node.children.includes(t("btn.cancel")) && node.props.onClick).at(-1);
    cancelBtn.props.onClick();
    await settle();

    // 删除正在查看的 alpha 的最后一个技能：刷新 /workspaces 计数后暂留 alpha，不立刻跳走。
    const savedAlpha = { ...workspaces[0] };
    const savedAlphaRoots = details["D:/work/alpha"].roots.map(r => ({ ...r, skills: r.skills.slice() }));
    const listBeforeDelete = calls.filter(c => c.url.endsWith("/workspaces")).length;
    workspaces[0] = { ...workspaces[0], skillCount: 0 };
    details["D:/work/alpha"].roots = [{ ...details["D:/work/alpha"].roots[0], skills: [] }];
    const moreAction = find(node => node.type === "action-button-fixture" && node.props["aria-label"] === t("btn.more"));
    assert.ok(moreAction, "技能行应提供更多操作菜单");
    moreAction.props.onClick("trash");
    render();
    const confirmTrashBtn = nodes().filter(node => node.children.includes(t("btn.trash")) && node.props.onClick).at(-1);
    assert.ok(confirmTrashBtn, "应打开移入回收站确认弹窗");
    confirmTrashBtn.props.onClick();
    await settle();
    assert.ok(calls.filter(c => c.url.endsWith("/workspaces")).length > listBeforeDelete, "移入回收站后刷新 /workspaces 计数");
    assert.equal(picker().props.value, "D:/work/alpha/packages/web", "当前工作区删光技能后不立刻跳转");
    assert.ok(picker().props.options.some(o => o.value === "D:/work/alpha/packages/web"), "暂留的当前工作区仍在下拉中");
    assert.ok(find(node => node.children.includes(t("workspace.noSkills"))), "暂留的当前工作区展示无技能提示");

    // 切走后，刚才删空的 alpha 立刻从下拉收起。
    await choose("D:/work/beta");
    assert.equal(picker().props.options.some(o => o.value === "D:/work/alpha/packages/web"), false, "切走后已删空的 alpha 自动从下拉收起");

    // 回收站恢复 alpha 的技能后自动刷新 /workspaces，alpha 重新出现在下拉中。
    const listBeforeRestore = calls.filter(c => c.url.endsWith("/workspaces")).length;
    globalData.trash = [{ id: "trash-alpha", name: "alpha-one", deletedAt: "2026-09-12T00:00:00Z", root: { scope: "project", projectName: "alpha", projectRoot: "D:/work/alpha" } }];
    workspaces[0] = savedAlpha;
    details["D:/work/alpha"].roots = savedAlphaRoots;
    await tab("回收站");
    const restoreBtn = nodes().find(node => node.props["aria-label"] === t("btn.restore"));
    assert.ok(restoreBtn, "回收站应有恢复按钮");
    restoreBtn.props.onClick();
    await settle();
    assert.ok(calls.filter(c => c.url.endsWith("/workspaces")).length > listBeforeRestore, "回收站恢复后自动刷新 /workspaces");
    globalData.trash = [];
    await tab("项目技能");
    assert.ok(picker().props.options.some(o => o.value === "D:/work/alpha/packages/web"), "恢复后 alpha 重新出现在项目技能下拉中");
    await choose("D:/work/alpha/packages/web");

    // 再次删空 alpha 以验证：暂留时打开再取消新建/导入弹窗不会跳走；点击刷新按钮会收起暂留项。
    workspaces[0] = { ...workspaces[0], skillCount: 0 };
    details["D:/work/alpha"].roots = [{ ...details["D:/work/alpha"].roots[0], skills: [] }];
    // 先恢复一次详情以便打开更多菜单
    workspaces[0] = savedAlpha;
    details["D:/work/alpha"].roots = savedAlphaRoots;
    await refreshProjects();
    workspaces[0] = { ...workspaces[0], skillCount: 0 };
    details["D:/work/alpha"].roots = [{ ...details["D:/work/alpha"].roots[0], skills: [] }];
    find(node => node.type === "action-button-fixture" && node.props["aria-label"] === t("btn.more")).props.onClick("trash");
    render();
    nodes().filter(node => node.children.includes(t("btn.trash")) && node.props.onClick).at(-1).props.onClick();
    await settle();
    assert.equal(picker().props.value, "D:/work/alpha/packages/web", "二次删空后暂留 alpha");

    for (const action of ["create", "import"]) {
      find(node => node.type === "action-button-fixture" && node.props["aria-label"] === t("btn.add")).props.onClick(action);
      await settle();
      const cancelModalBtn = nodes(find(node => node.props?.role === "dialog")).filter(node => node.children.includes(t("btn.cancel")) && node.props.onClick).at(-1);
      assert.ok(cancelModalBtn, `打开 ${action} 弹窗后应有取消按钮`);
      cancelModalBtn.props.onClick();
      await settle();
      assert.equal(picker().props.value, "D:/work/alpha/packages/web", `暂留时打开并取消 ${action} 弹窗不得跳走`);
      assert.ok(picker().props.options.some(o => o.value === "D:/work/alpha/packages/web"), `暂留时打开并取消 ${action} 弹窗后仍保留当前选项`);
    }

    await refreshProjects();
    assert.equal(picker().props.options.some(o => o.value === "D:/work/alpha/packages/web"), false, "点刷新按钮后已删空的暂留工作区收起");
    assert.equal(picker().props.value, "D:/work/beta", "刷新收起后自动回落到下一个可用工作区");

    // 恢复 alpha 并通过新建/导入弹窗向纯空工作区 empty 写入技能，断言 /create 与 /upload 刷新 /workspaces 且无多余 /workspace-skills 请求。
    workspaces[0] = savedAlpha;
    details["D:/work/alpha"].roots = savedAlphaRoots;
    const emptyIdx = workspaces.findIndex(w => w.path === "D:/work/empty");
    const savedEmpty = { ...workspaces[emptyIdx] };
    const savedEmptyRoots = details["D:/work/empty"].roots.map(r => ({ ...r, skills: r.skills.slice() }));

    workspaces[emptyIdx] = { ...savedEmpty, skillCount: 1 };
    details["D:/work/empty"].roots = [{ ...savedEmptyRoots[0], skills: [skill("empty-created")] }];
    find(node => node.type === "action-button-fixture" && node.props["aria-label"] === t("btn.add")).props.onClick("create");
    await settle();
    let activeDialog = find(node => node.props?.role === "dialog");
    nodes(activeDialog).find(node => node.props?.label === t("dest.scope")).props.onChange("workspace");
    render();
    activeDialog = find(node => node.props?.role === "dialog");
    nodes(activeDialog).find(node => node.props?.label === t("dest.workspace")).props.onChange("D:/work/empty");
    render();
    activeDialog = find(node => node.props?.role === "dialog");
    nodes(activeDialog).find(node => node.props?.placeholder === t("create.name.placeholder")).props.onChange({ target: { value: "empty-created" } });
    render();
    activeDialog = find(node => node.props?.role === "dialog");
    nodes(activeDialog).find(node => node.props?.placeholder === t("create.description.placeholder")).props.onChange({ target: { value: "Created in empty ws" } });
    render();
    activeDialog = find(node => node.props?.role === "dialog");
    nodes(activeDialog).find(node => node.props?.placeholder === t("create.body.placeholder")).props.onChange({ target: { value: "Body content" } });
    render();
    activeDialog = find(node => node.props?.role === "dialog");
    const createNowBtn = nodes(activeDialog).filter(node => node.children.includes(t("btn.create.now")) && node.props.onClick).at(-1);
    assert.ok(createNowBtn && !createNowBtn.props.disabled, "新建弹窗填妥后确认按钮可点击");
    const listBeforeCreate = calls.filter(c => c.url.endsWith("/workspaces")).length;
    const emptyDetailBeforeCreate = calls.filter(c => c.url.endsWith("/workspace-skills") && c.body?.workspace === "D:/work/empty").length;
    createNowBtn.props.onClick();
    await settle();
    const createReq = calls.filter(c => c.url.endsWith("/create")).at(-1);
    assert.equal(createReq?.body?.workspace, "D:/work/empty", "新建请求应携带目标工作区");
    assert.equal(calls.filter(c => c.url.endsWith("/workspaces")).length, listBeforeCreate + 1, "向工作区创建技能后刷新 /workspaces");
    assert.equal(calls.filter(c => c.url.endsWith("/workspace-skills") && c.body?.workspace === "D:/work/empty").length, emptyDetailBeforeCreate + 1, "创建后只读取一次目标工作区详情");
    assert.ok(picker().props.options.some(o => o.value === "D:/work/empty"), "新建首个技能后 empty 自动出现在项目下拉中");

    // 导入 SKILL.md 到工作区也必须刷新 /workspaces。
    find(node => node.type === "action-button-fixture" && node.props["aria-label"] === t("btn.add")).props.onClick("import");
    await settle();
    activeDialog = find(node => node.props?.role === "dialog");
    const mdFileInput = nodes(activeDialog).find(node => node.type === "input" && node.props?.type === "file" && node.props?.accept === ".zip,.md");
    assert.ok(mdFileInput, "导入弹窗应有单文件 input");
    const mdBytes = new TextEncoder().encode("---\nname: imported-one\ndescription: d\n---\nbody\n");
    mdFileInput.props.onChange({ target: { files: [{ name: "SKILL.md", size: mdBytes.byteLength, arrayBuffer: async () => mdBytes.buffer }], value: "SKILL.md" } });
    render();
    activeDialog = find(node => node.props?.role === "dialog");
    nodes(activeDialog).find(node => node.props?.label === t("dest.scope")).props.onChange("workspace");
    render();
    activeDialog = find(node => node.props?.role === "dialog");
    nodes(activeDialog).find(node => node.props?.label === t("dest.workspace")).props.onChange("D:/work/empty");
    render();
    activeDialog = find(node => node.props?.role === "dialog");
    const importNowBtn = nodes(activeDialog).filter(node => node.children.includes(t("btn.import.now")) && node.props.onClick).at(-1);
    assert.ok(importNowBtn && !importNowBtn.props.disabled, "导入弹窗选妥文件与目标后确认按钮可点击");
    const listBeforeImport = calls.filter(c => c.url.endsWith("/workspaces")).length;
    importNowBtn.props.onClick();
    await settle();
    const uploadReq = calls.filter(c => c.url.endsWith("/upload")).at(-1);
    assert.equal(uploadReq?.body?.workspace, "D:/work/empty", "导入请求应携带目标工作区");
    assert.equal(calls.filter(c => c.url.endsWith("/workspaces")).length, listBeforeImport + 1, "向工作区导入技能后刷新 /workspaces");

    // 还原 empty 并切换到 alpha；验证项目页开关启停（带 workspace 但非计数路由）和全局页创建（无 workspace）都不无谓刷新 /workspaces。
    workspaces[emptyIdx] = savedEmpty;
    details["D:/work/empty"].roots = savedEmptyRoots;
    await refreshProjects();
    await choose("D:/work/alpha/packages/web");
    const listBeforeToggle = calls.filter(c => c.url.endsWith("/workspaces")).length;
    find(node => node.props["aria-label"] === t("skill.toggle") + " alpha-one").props.onClick();
    await settle();
    assert.equal(calls.filter(c => c.url.endsWith("/workspaces")).length, listBeforeToggle, "项目页技能启停不触发 /workspaces 刷新");

    await tab("全局技能");
    find(node => node.type === "action-button-fixture" && node.props["aria-label"] === t("btn.add")).props.onClick("create");
    await settle();
    const listBeforeGlobalCreate = calls.filter(c => c.url.endsWith("/workspaces")).length;
    activeDialog = find(node => node.props?.role === "dialog");
    nodes(activeDialog).find(node => node.props?.placeholder === t("create.name.placeholder")).props.onChange({ target: { value: "global-new" } });
    render();
    activeDialog = find(node => node.props?.role === "dialog");
    nodes(activeDialog).find(node => node.props?.placeholder === t("create.description.placeholder")).props.onChange({ target: { value: "Global skill" } });
    render();
    activeDialog = find(node => node.props?.role === "dialog");
    nodes(activeDialog).find(node => node.props?.placeholder === t("create.body.placeholder")).props.onChange({ target: { value: "Global body" } });
    render();
    activeDialog = find(node => node.props?.role === "dialog");
    const globalCreateNow = nodes(activeDialog).filter(node => node.children.includes(t("btn.create.now")) && node.props.onClick).at(-1);
    assert.ok(globalCreateNow && !globalCreateNow.props.disabled, "全局新建按钮可点击");
    globalCreateNow.props.onClick();
    await settle();
    assert.equal(calls.filter(c => c.url.endsWith("/workspaces")).length, listBeforeGlobalCreate, "全局新建技能不触发 /workspaces 刷新");
    await tab("项目技能");
    await choose("D:/work/alpha/packages/web");
  }

  // 9. 全局页不受影响，仍是用户级来源。
  await tab("全局技能");
  assert.equal(workspaceGroups().length, 0);
  assert.equal(find((node) => node.props.className === "dssm-source-toggle") !== undefined, true);

  // 10. 登记列表读取失败：项目页提示，不抛错、不回退到当前会话。
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, options) => String(url).endsWith("/workspaces") ? { ok: false, status: 500, json: async () => ({ ok: false, error: "boom" }) } : previous(url, options);
  await tab("项目技能");
  assert.equal(workspaceGroups().length, 0);
  assert.ok(find((node) => node.props.className === "dssm-empty" || String(node.props.className || "").includes("dssm-error")), "失败时有明确提示");
  assert.equal(picker().props.value, "", "列表失败清空选择，不使用当前 session 或旧选择");
  assert.deepEqual(rows(), []);
  globalThis.fetch = previous;
  await refreshProjects();
  assert.deepEqual(rows(), ["alpha-one", "alpha-two"], "列表失败后可刷新恢复");

  // 11. 宿主侧栏删除工作区时，项目页停留在原地也应自动同步移除并回落到剩余可用工作区。
  assert.equal(workspaceListListeners.size, 1, "订阅宿主 workspaces.list 变更");
  const listCallsBeforeSession = calls.filter(call => call.url.endsWith("/workspaces")).length;
  emitWorkspaceModel({ ...workspaceModelSnapshot, archivedSessionIds: ["sess-1"] });
  await settle();
  assert.equal(calls.filter(call => call.url.endsWith("/workspaces")).length, listCallsBeforeSession, "仅归档会话不变更工作区列表时不重复拉取");

  const listCallsBeforeDelete = calls.filter(call => call.url.endsWith("/workspaces")).length;
  workspaces.splice(0, 1);
  emitWorkspaceModel({
    items: workspaceModelSnapshot.items.filter(item => item.workspaceId !== "ws-a"),
    archivedSessionIds: ["sess-1"],
  });
  await settle();
  await tick(); await tick(); render();
  assert.equal(calls.filter(call => call.url.endsWith("/workspaces")).length, listCallsBeforeDelete + 1, "删除工作区后自动刷新工作区列表");
  assert.deepEqual(picker().props.options.map(o => o.value), ["D:/work/beta", "D:/work/custom-empty"], "被删工作区与纯空工作区不出现在下拉列表，保留含自定义来源的空工作区");
  assert.equal(picker().props.value, "D:/work/beta", "选中项被删后自动回落到剩余可用工作区");

  // 重新加回 alpha 时，此前已删除工作区的详情缓存应已清理，选回时重新拉取而非复用旧缓存。
  const skillCallsBeforeReadd = calls.filter(call => call.url.endsWith("/workspace-skills")).length;
  workspaces.unshift(originalWorkspaces[0]);
  emitWorkspaceModel({
    items: [
      { workspaceId: "ws-a", path: "D:/work/alpha", title: "alpha", sessionIds: [] },
      ...workspaceModelSnapshot.items,
    ],
    archivedSessionIds: ["sess-1"],
  });
  await settle();
  await tick(); await tick(); render();
  await choose("D:/work/alpha/packages/web");
  assert.equal(calls.filter(call => call.url.endsWith("/workspace-skills")).length, skillCallsBeforeReadd + 1, "重新加回工作区后重新请求详情，不用被删前旧缓存");

  // 12. 全局页无弹窗时不响应工作区订阅；回收站与创建/导入弹窗打开时同步刷新列表。
  await tab("全局技能");
  const baseModelItems = workspaceModelSnapshot.items.slice();
  const withoutAlphaModelItems = baseModelItems.filter(item => item.workspaceId !== "ws-a");
  const listCallsOnGlobal = calls.filter(call => call.url.endsWith("/workspaces")).length;
  workspaces.splice(0, 1);
  emitWorkspaceModel({ items: withoutAlphaModelItems, archivedSessionIds: [] });
  await settle();
  assert.equal(calls.filter(call => call.url.endsWith("/workspaces")).length, listCallsOnGlobal, "全局页无弹窗时忽略工作区变更通知");

  const openMenuAction = async (actionId) => {
    const addBtn = find(node => (node.props["aria-label"] === t("btn.add") || node.props["aria-label"] === t("btn.create")) && node.props.onClick);
    addBtn.props.onClick(actionId);
    await settle();
  };
  await openMenuAction("create");
  const listCallsBeforeCreateEmit = calls.filter(call => call.url.endsWith("/workspaces")).length;
  workspaces.unshift(originalWorkspaces[0]);
  emitWorkspaceModel({ items: baseModelItems, archivedSessionIds: [] });
  await settle();
  assert.equal(calls.filter(call => call.url.endsWith("/workspaces")).length, listCallsBeforeCreateEmit + 1, "打开创建弹窗时同步工作区列表变更");
  find(node => node.children.includes(t("btn.cancel")) && node.props.onClick).props.onClick();
  await settle();

  await openMenuAction("import");
  const listCallsBeforeImportEmit = calls.filter(call => call.url.endsWith("/workspaces")).length;
  workspaces.splice(0, 1);
  emitWorkspaceModel({ items: withoutAlphaModelItems, archivedSessionIds: [] });
  await settle();
  assert.equal(calls.filter(call => call.url.endsWith("/workspaces")).length, listCallsBeforeImportEmit + 1, "打开导入弹窗时同步工作区列表变更");
  find(node => node.children.includes(t("btn.cancel")) && node.props.onClick).props.onClick();
  await settle();

  await tab("回收站");
  const listCallsBeforeTrashEmit = calls.filter(call => call.url.endsWith("/workspaces")).length;
  workspaces.unshift(originalWorkspaces[0]);
  emitWorkspaceModel({ items: baseModelItems, archivedSessionIds: [] });
  await settle();
  assert.equal(calls.filter(call => call.url.endsWith("/workspaces")).length, listCallsBeforeTrashEmit + 1, "停留在回收站页签时同步工作区列表变更");
  await tab("项目技能");

  for (const cleanup of effectCleanups) cleanup();
  assert.equal(workspaceListListeners.size, 0, "销毁插件时取消工作区列表订阅");

  // 13. 降级宿主（无 getSnapshot 且 subscribe 不返回清理函数）仍能触发刷新；未返回 unsub 时不向宿主注册清理函数，且视图卸载后不再请求。
  const noSnapshotListeners = new Set();
  let fallbackEffectCalls = 0;
  client.apply({
    effect(_cleanupFn, label) { if (label === "skills-manager: workspace list sync") fallbackEffectCalls++; },
    inject(deps, fn) {
      if (Array.isArray(deps) && deps.includes("workspaces")) {
        fn({
          workspaces: { list: { subscribe(listener) { noSnapshotListeners.add(listener); } } },
          effect() { fallbackEffectCalls++; },
        });
      }
    },
    slots: { inject(name, fn) { fn(); }, register() {} },
  });
  assert.equal(noSnapshotListeners.size, 1, "无 getSnapshot 时仍注册 workspaces.list 订阅");
  assert.equal(fallbackEffectCalls, 0, "subscribe 返回非函数时不向宿主注册清理函数");
  // 多实例同时挂载在项目页时同步均生效；卸载其中一例不影响另一例继续同步。
  const secondOuter = [], secondInner = [];
  let secondMountedKey;
  const renderSecond = () => {
    state = secondOuter; cursor = 0;
    const view = component({ t, useSessions: (selector) => selector({ current: currentSession }) });
    if (secondMountedKey !== view.props.key) { secondMountedKey = view.props.key; secondInner.length = 0; }
    state = secondInner; cursor = 0;
    return view.type(view.props);
  };
  let secondTree = renderSecond();
  const secondCleanups = effects.splice(0).map((effect) => effect()).filter((fn) => typeof fn === "function");
  await tick(); await tick();
  secondTree = renderSecond();
  const secondTabs = nodes(secondTree).find((node) => node.props?.className === "dssm-scope-tabs" && Array.isArray(node.props.items));
  const secondProjectTab = secondTabs.props.items.find((item) => hasTabLabel(item.label, "项目技能"));
  secondTabs.props.onChange(secondProjectTab.value);
  secondTree = renderSecond();
  effects.splice(0).map((effect) => effect()).forEach((fn) => { if (typeof fn === "function") secondCleanups.push(fn); });
  await tick(); await tick();

  const listCallsBeforeMultiEmit = calls.filter(call => call.url.endsWith("/workspaces")).length;
  for (const listener of [...noSnapshotListeners]) listener();
  await settle();
  secondTree = renderSecond();
  await tick(); await tick();
  assert.equal(calls.filter(call => call.url.endsWith("/workspaces")).length, listCallsBeforeMultiEmit + 2, "多实例同时挂载时所有实例均收到工作区变更通知");

  secondCleanups.forEach((cleanup) => cleanup());
  const listCallsAfterSecondUnmount = calls.filter(call => call.url.endsWith("/workspaces")).length;
  for (const listener of [...noSnapshotListeners]) listener();
  await settle();
  assert.equal(calls.filter(call => call.url.endsWith("/workspaces")).length, listCallsAfterSecondUnmount + 1, "卸载第二实例后首实例仍能继续同步（无 getSnapshot 降级模式）");
  viewCleanups.splice(0).forEach((cleanup) => cleanup());
  const listCallsAfterAllUnmount = calls.filter(call => call.url.endsWith("/workspaces")).length;
  for (const listener of [...noSnapshotListeners]) listener();
  await tick(); await tick();
  assert.equal(calls.filter(call => call.url.endsWith("/workspaces")).length, listCallsAfterAllUnmount, "所有视图卸载后即使宿主未返回取消函数也不再请求 /workspaces");

  // 14. 词典不残留已废弃的工作区明细文案键。
  assert.equal("workspace.missing" in client.DICT.zh, false, "移除未使用的 zh.workspace.missing");
  assert.equal("workspace.unreadable" in client.DICT.zh, false, "移除未使用的 zh.workspace.unreadable");
  assert.equal("workspace.missing" in client.DICT.en, false, "移除未使用的 en.workspace.missing");
  assert.equal("workspace.unreadable" in client.DICT.en, false, "移除未使用的 en.workspace.unreadable");

  // 15. 新挂载实例在全局页点击「检查更新」快捷按钮应切到「发现技能」并触发 /repositories/refresh。
  const quickRefreshBefore = calls.filter(call => call.url.endsWith("/repositories/refresh")).length;
  const quickOuter = [], quickInner = [];
  let quickMountedKey;
  const renderQuick = () => {
    state = quickOuter; cursor = 0;
    const view = component({ t, useSessions: (selector) => selector({ current: currentSession }) });
    if (quickMountedKey !== view.props.key) { quickMountedKey = view.props.key; quickInner.length = 0; }
    state = quickInner; cursor = 0;
    return view.type(view.props);
  };
  let quickTree = renderQuick();
  const quickCleanups = effects.splice(0).map((effect) => effect()).filter((fn) => typeof fn === "function");
  await tick(); await tick();
  quickTree = renderQuick();
  effects.splice(0).forEach((effect) => { const c = effect(); if (typeof c === "function") quickCleanups.push(c); });
  const quickBtn = nodes(nodes(quickTree).find(node => node.props?.className === "dssm-filters")).find(node => node.props["aria-label"] === t("repo.checkUpdates"));
  assert.ok(quickBtn, "全局技能工具栏存在检查更新按钮");
  quickBtn.props.onClick();
  quickTree = renderQuick();
  effects.splice(0).forEach((effect) => { const c = effect(); if (typeof c === "function") quickCleanups.push(c); });
  await tick(); await tick(); await tick();
  quickTree = renderQuick();
  assert.ok(calls.filter(call => call.url.endsWith("/repositories/refresh")).length > quickRefreshBefore, "点击检查更新快捷按钮应触发仓库刷新检查");
  quickCleanups.forEach((cleanup) => cleanup());

  assertSourceCleanup();
  console.log("项目页：顶部工作区选择、所选项取数、带工作区操作、搜索与失败处理均通过");
} finally { globalThis.fetch = originalFetch; }
