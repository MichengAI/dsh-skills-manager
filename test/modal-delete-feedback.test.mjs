// 确认弹窗失败反馈回归：delete / trash-delete / category-delete 失败时留在弹窗内展示错误，避免被遮罩挡住。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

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

const skill = (name, extra = {}) => ({ name, description: "DESC_" + name, enabled: true, loadable: true, ...extra });
const globalData = {
  writeDestinations: [{ key: "dsh", path: "C:/u/.dsh/skills", label: "DSH", available: true }],
  projects: [],
  trash: [
    { id: "1700000000000-11111111-1111-1111-1111-111111111111", name: "old-skill", deletedAt: "2026-12-01T00:00:00Z", entries: ["old-skill"], root: { key: "dsh", scope: "user", label: "DSH" } },
  ],
  warnings: [],
  roots: [
    { key: "agents", mutable: true, path: "C:/u/.agents/skills", categories: [{ id: "cat1", name: "分类一" }], skills: [skill("team/nested-skill")] },
  ],
};

let failMode = new Set(["/delete", "/trash-delete", "/category-delete", "/create", "/category-create", "/category-rename", "/skill-note"]);
let deferredFetch = null;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const body = options.body ? JSON.parse(options.body) : undefined;
  const path = String(url).replace("/api/michengai/dsh-skills-manager", "");
  if (deferredFetch && deferredFetch.path === path) {
    return new Promise((resolve) => {
      deferredFetch.resolve = () => resolve({
        ok: false,
        status: 400,
        json: async () => ({ ok: false, error: `延迟失败: ${path}` }),
      });
    });
  }
  if (failMode.has(path)) {
    return {
      ok: false,
      status: 400,
      json: async () => ({ ok: false, code: "error.skill.notFound", error: `模拟失败: ${path}`, params: { name: body?.name || "x" } }),
    };
  }
  const data = path === "/state" ? globalData : path === "/workspaces" ? { items: [] } : { name: body?.name || "ok" };
  return { ok: true, json: async () => ({ ok: true, data }) };
};

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("确认弹窗失败时在弹窗内就地渲染 role=alert 错误，取消/重开/重试时清空", async () => {
  try {
    new Function("window", await readFile(process.env.DSH_CLIENT_TEST_BUNDLE || new URL("../lib/client.js", import.meta.url), "utf8"))({
      __ModuleLoader__: { load(value) { definition = value; } },
    });
    const client = definition.factory((id) => {
      if (id === "react") return react;
      if (id === "react/jsx-runtime") return { jsx: react.createElement, jsxs: react.createElement, Fragment: react.Fragment };
      if (id.startsWith("react-dom")) return { createPortal: (node) => node };
      if (id === "@deepseek-ai/dsh-client-ui-primitives") {
        return {
          Button: (props) => react.createElement("button", props, props.children),
          Checkbox: (props) => react.createElement("label", { className: props.className }, react.createElement("input", { type: "checkbox", checked: props.checked }), react.createElement("span", null, props.label)),
          Input: Object.assign(
            (props) => react.createElement("span", { className: props.className }, react.createElement("input", props)),
            { TextArea: (props) => react.createElement("textarea", props) },
          ),
          Modal: (props) => props.open ? react.createElement("div", { role: "dialog", title: props.title }, props.description ? react.createElement("p", null, props.description) : null, props.children, props.footer) : null,
          Menu: (props) => react.createElement("div", { "data-menu-open": props.open }, props.anchor, props.open ? props.items?.map(it => react.createElement("button", { key: it.id, onClick: () => props.onSelect(it.id) }, it.label)) : null),
          Switch: (props) => react.createElement("button", { type: "button", role: "switch", "aria-checked": props.checked, "aria-label": props.label, onClick: () => props.onChange?.(!props.checked) }),
          SegmentedTabs: (props) => react.createElement("div", { role: "tablist", className: props.className, items: props.items, onChange: props.onChange }),
          Tag: (props) => react.createElement("span", { className: props.className }, props.children),
        };
      }
      throw new Error(`unexpected require: ${id}`);
    });

    client.apply({
      effect() {},
      locale: { register() { return () => {}; }, bind() { return (key) => key; } },
      slots: {
        inject(_name, fn) { fn(); return () => {}; },
        register(options, fn) { if (options?.name === "settings.section") component = fn; return () => {}; },
      },
      on() { return () => {}; },
    });

    const t = (key, params = {}) => (client.DICT.zh[key] || key).replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? "{" + name + "}"));
    let tree;
    const render = () => {
      state = outerState; cursor = 0;
      const view = component({ t, useSessions: (sel) => sel({ current: undefined }) });
      if (mountedKey !== view.props.key) { mountedKey = view.props.key; innerState = []; }
      state = innerState; cursor = 0; tree = view.type(view.props);
    };
    const linkedNodes = (value, out = []) => {
      if (value == null || typeof value === "boolean" || typeof value === "string" || typeof value === "number") return out;
      if (Array.isArray(value)) { value.forEach((item) => linkedNodes(item, out)); return out; }
      out.push(value); return out;
    };
    const nodes = (node = tree) => {
      if (!node || typeof node !== "object" || Array.isArray(node)) return [];
      if (typeof node.type === "function" && node.props?.action) {
        return [{
          type: "action-button-fixture",
          props: {
            "aria-label": node.props.label,
            options: node.props.options,
            onSelect: (v) => node.props.onChange(v),
          },
          children: [],
        }];
      }
      if (node.type?.name === "SkillSwitch" || node.type?.name === "Switch" || node.props?.closeLabel || (typeof node.type === "function" && node.props && "on" in node.props && typeof node.props.label === "string")) {
        return nodes(node.type({ ...node.props, children: node.children }));
      }
      if (typeof node.type === "function" && node.props && "userDestinations" in node.props) {
        return nodes(node.type(node.props));
      }
      const nested = linkedNodes(node.children);
      if (typeof node.type === "function") {
        for (const key of ["header", "extra", "actions", "title", "description", "footer"]) linkedNodes(node.props?.[key], nested);
      }
      return [node, ...nested.flatMap((child) => nodes(child))];
    };
    const find = (predicate, root = tree) => nodes(root).find(predicate);
    const settle = async () => { render(); effects.splice(0).forEach((effect) => effect()); await tick(); await tick(); render(); };
    const findDialog = () => find((n) => n.props?.role === "dialog");

    await settle();

    // 展开来源与未分类分组
    nodes().filter((n) => n.props?.className === "dssm-source-toggle").forEach((b) => b.props.onClick());
    render();
    nodes().filter((n) => n.props?.className === "dssm-cat-main").forEach((b) => b.props.onClick());
    render();

    const openTrashModal = () => {
      const moreMenu = find((n) => n.type === "action-button-fixture" && n.props?.options?.some((o) => o.value === "trash"));
      assert.ok(moreMenu, "应找到包含移到回收站的更多菜单");
      moreMenu.props.onSelect("trash");
      render();
    };

    // 1. trash-confirm 失败必须留在弹窗内并渲染 role="alert"
    openTrashModal();
    const trashDialog = findDialog();
    assert.ok(trashDialog, "应打开移到回收站确认弹窗");
    nodes(trashDialog).filter((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.trash"))).at(-1).props.onClick();
    await settle();

    const trashDialogAfterFail = findDialog();
    assert.ok(trashDialogAfterFail, "删除失败时弹窗应保持打开");
    const trashAlert = find((n) => n.props?.role === "alert" && String(n.props?.className || "").includes("dssm-error"), trashDialogAfterFail);
    assert.ok(trashAlert, "trash-confirm 失败后必须在弹窗内部渲染 role=alert 错误横幅");
    assert.equal(
      nodes(tree).filter((n) => String(n.props?.className || "").includes("dssm-error") && !nodes(trashDialogAfterFail).includes(n)).length,
      0,
      "弹窗打开时主页面遮罩背后不应同时渲染重复错误横幅",
    );

    // 点取消关闭并重新打开，旧错误应清空
    find((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.cancel")), trashDialogAfterFail).props.onClick();
    render();
    assert.equal(findDialog(), undefined, "点取消应关闭弹窗");
    openTrashModal();
    assert.equal(find((n) => n.props?.role === "alert", findDialog()), undefined, "重新打开确认弹窗时旧报错应已清空");

    // 放行重试应成功关窗
    failMode.delete("/delete");
    nodes(findDialog()).filter((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.trash"))).at(-1).props.onClick();
    await settle();
    assert.equal(findDialog(), undefined, "重试成功后确认弹窗应关闭");

    // 2. category-delete 失败必须在弹窗内显示 role="alert"
    find((n) => typeof n.props?.onClick === "function" && n.props?.["aria-label"] === t("category.delete")).props.onClick();
    render();
    const catDialog = findDialog();
    assert.ok(catDialog, "应打开删除分类确认弹窗");
    nodes(catDialog).filter((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("category.delete"))).at(-1).props.onClick();
    await settle();
    const catDialogAfterFail = findDialog();
    assert.ok(catDialogAfterFail, "category-delete 失败时弹窗应保持打开");
    assert.ok(find((n) => n.props?.role === "alert" && String(n.props?.className || "").includes("dssm-error"), catDialogAfterFail), "category-delete 失败应在弹窗内渲染 role=alert");
    find((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.cancel")), catDialogAfterFail).props.onClick();
    render();

    // 3. delete-confirm（回收站永久删除）弹窗失败必须在弹窗内显示 role="alert"
    const tabs = find((n) => n.props?.className === "dssm-scope-tabs" && Array.isArray(n.props?.items));
    tabs.props.onChange("trash");
    await settle();
    find((n) => typeof n.props?.onClick === "function" && n.props?.["aria-label"] === t("btn.delete.forever")).props.onClick();
    render();
    const permDialog = findDialog();
    assert.ok(permDialog, "应打开永久删除确认弹窗");
    nodes(permDialog).filter((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.delete.forever"))).at(-1).props.onClick();
    await settle();
    const permDialogAfterFail = findDialog();
    assert.ok(permDialogAfterFail, "delete-confirm 失败时弹窗应保持打开");
    assert.ok(find((n) => n.props?.role === "alert" && String(n.props?.className || "").includes("dssm-error"), permDialogAfterFail), "delete-confirm 失败应在弹窗内渲染 role=alert");
    find((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.cancel")), permDialogAfterFail).props.onClick();
    render();

    // 切回全局页测试 create、category-create、category-rename、skill-note 以及关闭后在途失败回落
    tabs.props.onChange("user");
    await settle();

    // 4. category-create / category-rename 弹窗内报错
    find((n) => typeof n.props?.onClick === "function" && n.props?.["aria-label"] === t("category.create")).props.onClick();
    render();
    find((n) => n.props?.["aria-label"] === t("category.name")).props.onChange({ target: { value: "新分类" } });
    render();
    nodes(findDialog()).filter((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("category.create"))).at(-1).props.onClick();
    await settle();
    assert.ok(find((n) => n.props?.role === "alert" && String(n.props?.className || "").includes("dssm-error"), findDialog()), "category-create 失败应在弹窗内渲染 role=alert");
    find((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.cancel")), findDialog()).props.onClick();
    render();

    find((n) => typeof n.props?.onClick === "function" && n.props?.["aria-label"] === t("category.rename")).props.onClick();
    render();
    find((n) => n.props?.["aria-label"] === t("category.name")).props.onChange({ target: { value: "改名分类" } });
    render();
    nodes(findDialog()).filter((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.confirm"))).at(-1).props.onClick();
    await settle();
    assert.ok(find((n) => n.props?.role === "alert" && String(n.props?.className || "").includes("dssm-error"), findDialog()), "category-rename 失败应在弹窗内渲染 role=alert");
    find((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.cancel")), findDialog()).props.onClick();
    render();

    // 5. skill-note 弹窗内报错
    const noteMenu = find((n) => n.type === "action-button-fixture" && n.props?.options?.some((o) => o.value === "note"));
    noteMenu.props.onSelect("note");
    render();
    find((n) => n.props?.["aria-label"] === t("note.label")).props.onChange({ target: { value: "新备注" } });
    render();
    nodes(findDialog()).filter((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.confirm"))).at(-1).props.onClick();
    await settle();
    assert.ok(find((n) => n.props?.role === "alert" && String(n.props?.className || "").includes("dssm-error"), findDialog()), "skill-note 失败应在弹窗内渲染 role=alert");
    find((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.cancel")), findDialog()).props.onClick();
    render();

    // 6. create 弹窗内报错
    const addMenu = find((n) => n.type === "action-button-fixture" && n.props?.options?.some((o) => o.value === "create"));
    addMenu.props.onSelect("create");
    render();
    find((n) => n.props?.placeholder === t("create.name.placeholder"), findDialog()).props.onChange({ target: { value: "demo-skill" } });
    find((n) => n.props?.placeholder === t("create.description.placeholder"), findDialog()).props.onChange({ target: { value: "demo desc" } });
    find((n) => n.props?.placeholder === t("create.body.placeholder"), findDialog()).props.onChange({ target: { value: "demo body" } });
    render();
    nodes(findDialog()).filter((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.create.now"))).at(-1).props.onClick();
    await settle();
    assert.ok(find((n) => n.props?.role === "alert" && String(n.props?.className || "").includes("dssm-error"), findDialog()), "create 失败应在弹窗内渲染 role=alert");
    find((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.cancel")), findDialog()).props.onClick();
    render();

    // 7. 请求在途时关闭弹窗，失败应回落主页面提示而不丢失，也不污染新弹窗
    deferredFetch = { path: "/delete", resolve: null };
    openTrashModal();
    nodes(findDialog()).filter((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.trash"))).at(-1).props.onClick();
    render();
    find((n) => typeof n.props?.onClick === "function" && n.children?.includes(t("btn.cancel")), findDialog()).props.onClick();
    render();
    assert.equal(findDialog(), undefined, "在途期间允许关闭弹窗");
    deferredFetch.resolve();
    deferredFetch = null;
    await tick(); await tick(); await tick();
    await settle();
    assert.ok(find((n) => String(n.props?.className || "").includes("dssm-error") && JSON.stringify(n.children).includes("延迟失败: /delete")), "关窗后在途请求失败应回落到主页面反馈");
    openTrashModal();
    assert.equal(find((n) => n.props?.role === "alert", findDialog()), undefined, "新打开的弹窗不应被之前的在途失败污染");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
