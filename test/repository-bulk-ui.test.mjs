import { afterEach, test } from 'node:test';

afterEach(() => { globalThis.sessionStorage?.clear?.(); });
import assert from 'node:assert/strict';
import { createRepositoryUI, repositoryLocales } from '../src/repository-ui.ts';
import { destinationPayload as realDestinationPayload } from '../src/destination-picker.ts';

function harness(skills, { active = true, locale = 'en', owner = 'o', name = 'repo', workspaces = [], destinationPayloadValue = { root: 'dsh' }, destinationPayload = () => destinationPayloadValue } = {}) {
  globalThis.sessionStorage?.clear?.();
  let values = [], deps = [], effects = [], cleanup = [], cursor = 0, ui;
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(x => x != null && typeof x !== 'boolean') }),
    useState(initial) { const i = cursor++; if (!(i in values)) values[i] = typeof initial === 'function' ? initial() : initial; return [values[i], v => { values[i] = typeof v === 'function' ? v(values[i]) : v; }]; },
    useRef(initial) { const i = cursor++; return values[i] ||= { current: initial }; },
    useEffect(fn, d) { const i = cursor++; if (!deps[i] || d.some((v,n) => v !== deps[i][n])) { deps[i] = d; effects.push({i,fn}); } }, Fragment: 'fragment'
  };
  const calls = [];
  let handler = async () => ({});
  // reposSnapshot 可在用例中途更换（例如仓库被清空），用于验证选择清理。
  let reposSnapshot = null;
  const api = async (path, options) => { calls.push({path, body: options?.body && JSON.parse(options.body)}); if (path === '/repositories') return reposSnapshot ? reposSnapshot() : { repositories: [{id:'r',owner,name,skills}], installRoots:[{key:'dsh',available:true,path:'/skills'}] }; if (path === '/workspaces') return {items: workspaces}; return handler(path, options); };
  const Input = Object.assign(function Input(){}, { TextArea: 'textarea' });
  const Button = 'host-button', Modal = 'modal', SourceSelect = 'select', Checkbox = 'host-checkbox';
  const t = (key, args = {}) => Object.entries(args).reduce((s,[k,v]) => s.replaceAll(`{${k}}`,String(v)), repositoryLocales[locale][key] || key);
  const useUI = createRepositoryUI({ react, Modal, Input, Button, Checkbox, SourceSelect, destination:{DestinationPicker:'picker',defaultDestination:()=>({scope:'user',location:'dsh'}),destinationPayload,destinationReady:()=>true}, api, headers:{}, translateError: (t,e) => e?.code ? t(e.code) : e?.message });
  let installed = async () => {};
  let isActive = active;
  function render(){ cursor=0; ui=useUI({active:isActive,t,onInstalled:installed}); }
  async function settle(){ for(let j=0;j<5;j++){render(); for(const e of effects.splice(0)){cleanup[e.i]?.();cleanup[e.i]=e.fn();} await new Promise(setImmediate);} render(); }
  function nodes(n){ if(!n || typeof n !== 'object') return []; if(Array.isArray(n)) return n.flatMap(nodes); return [n,...nodes(n.children),...nodes(n.props?.footer)]; }
  const all=()=>nodes([ui.actions,ui.content]);
  const find = f => all().find(f);
  const byText = s => find(n => n.type===Button && n.children.includes(s));
  const search=()=>find(n=>n.type===Input && n.props['aria-label']===t('repo.search'));
  return {settle,render,find,all,byText,search,calls,t, getUI:()=>ui, setActive:v=>{isActive=v;}, setHandler:fn=>handler=fn, setInstalled:fn=>installed=fn, setRepos:fn=>reposSnapshot=fn, unmount:()=>{ cleanup.forEach(f=>f?.()); globalThis.sessionStorage?.clear?.(); }};
}
const skill = name => ({path:name,name,description:name,status:'available',installedRoot:null});
const copySkill = name => ({...skill(name),status:'installed',installations:[{installedRoot:'dsh',tracked:true,canUninstall:true,canRollback:true}]});
const updatable = name => ({ ...skill(name), status: 'update', installations: [
  { installedRoot: 'dsh', status: 'update', tracked: true, updateAvailable: true },
] });

test('本地仓库在列表和更新面板中都只显示名称', async () => {
  const h = harness([]);
  h.setRepos(() => ({ repositories: ['C:\\repos\\local', '/repos/local', 'file:///repos/local'].map((url, i) => ({
    id: String(i), owner: 'example', name: 'local', url, skills: [updatable('demo')],
  })) }));
  await h.settle();
  assert.equal(h.all().filter(n => n.props.className === 'dssm-source-title').length, 6);
  assert.equal(h.all().filter(n => n.type === 'a' && n.props.className === 'dssm-source-link').length, 0);
});

test('仓库链接和全选不触发折叠，折叠按钮有仓库名', async () => {
  const h = harness([updatable('demo')], { locale: 'zh' });
  await h.settle();
  const toggle = () => h.find(n => n.props.className === 'dssm-source-toggle');
  assert.match(toggle().props['aria-label'] || '', /o\/repo/);
  const link = h.find(n => n.type === 'a' && n.props.className === 'dssm-source-link' && n.props.onClick);
  assert.equal(link.props.href, 'https://github.com/o/repo');
  for (const n of [link, h.find(n => n.props.className === 'dssm-bulk-repo')]) {
    let stopped = false;
    n.props.onClick({ stopPropagation() { stopped = true; } });
    assert.ok(stopped);
  }
  assert.equal(toggle().props['aria-expanded'], false);
  toggle().props.onClick(); await h.settle();
  assert.equal(toggle().props['aria-expanded'], true);
});

test('更新面板按技能计数，按可用副本预检，并沿用本地修改确认', async () => {
  const demo = updatable('demo');
  const copy = demo.installations[0];
  demo.installations.push({ ...copy, installedWorkspace: '/project' }, { ...copy, installedWorkspace: '/gone' });
  const h = harness([demo], { locale: 'zh', workspaces: [
    { name: '项目', projectRoot: '/project', registeredPaths: ['/project/link'], available: true },
  ] });
  h.setHandler(async path => path.endsWith('/previewMany') ? { results: [
    { ok: true, changes: [{}] }, { ok: true, changes: [{}], localModified: true },
  ] } : {});
  await h.settle();
  const byClass = cls => h.find(n => n.props.className === cls);
  assert.deepEqual(byClass('dssm-upd-title').children, ['1 个技能可更新']);
  assert.deepEqual(byClass('dssm-upd-sub').children, ['2 个安装副本 · 1 个仓库']);
  assert.equal(h.all().filter(n => n.props.className === 'dssm-upd-item').length, 2);
  byClass('dssm-upd-head').props.onClick(); await h.settle();
  assert.equal(byClass('dssm-upd-head').props['aria-expanded'], false);
  assert.equal(byClass('dssm-upd-foot'), undefined);
  byClass('dssm-upd-head').props.onClick(); await h.settle();
  const action = byClass('dssm-upd-foot').children.at(-1);
  assert.deepEqual(action.children, ['批量更新 2 个副本']);
  await action.props.onClick(); await h.settle();
  const items = h.calls.find(c => c.path.endsWith('/previewMany')).body.items;
  assert.equal(items.length, 2);
  assert.deepEqual(items.map(i => i.root || i.workspace).sort(), ['/project/link', 'dsh']);
  assert.ok(items.every(i => i.id === 'r' && i.path === 'demo' && !i.rollback));
  assert.equal(h.find(n => n.type === 'host-checkbox' && n.props.label === h.t('repo.bulk.policyLocalModified')).props.checked, false);
  assert.ok(!h.calls.some(c => c.path.endsWith('/updateMany')));
});

test('更新面板和预检遵循仓库、状态和搜索条件', async () => {
  const h = harness([]);
  h.setRepos(() => ({ repositories: ['a', 'b'].map(id => ({
    id, owner: 'team', name: id, skills: [updatable('alpha'), updatable('beta')],
  })) }));
  await h.settle();
  const entries = () => h.all().filter(n => n.props.className === 'dssm-upd-item');
  const filter = async (key, value) => {
    h.find(n => n.type === 'select' && n.props.label === h.t(key)).props.onChange(value);
    await h.settle();
  };
  assert.equal(entries().length, 4);
  await filter('repo.all', 'b');
  assert.equal(entries().length, 2);
  await filter('repo.states', 'available');
  assert.equal(entries().length, 0);
  await filter('repo.states', 'update');
  h.search().props.onChange({ target: { value: 'not-found' } }); await h.settle();
  assert.equal(h.find(n => n.props.className === 'dssm-upd-head'), undefined);
  h.search().props.onChange({ target: { value: 'Beta' } }); await h.settle();
  assert.equal(entries().length, 1);
  await h.find(n => n.props.className === 'dssm-upd-foot').children.at(-1).props.onClick();
  assert.deepEqual(h.calls.find(c => c.path.endsWith('/previewMany')).body.items,
    [{ id: 'b', path: 'beta', root: 'dsh', rollback: false }]);
});

test('汇总面板跳过无效和未跟踪副本，保留需要本地修改确认的副本', async () => {
  const demo = updatable('demo');
  const [copy] = demo.installations;
  demo.installations = [{ ...copy, tracked: false }, { ...copy, status: 'invalid' },
    { ...copy, installedRoot: 'agents', status: 'conflict' }];
  const h = harness([demo]);
  await h.settle();
  assert.equal(h.all().filter(n => n.props.className === 'dssm-upd-item').length, 1);
  await h.find(n => n.props.className === 'dssm-upd-foot').children.at(-1).props.onClick();
  assert.deepEqual(h.calls.find(c => c.path.endsWith('/previewMany')).body.items,
    [{ id: 'r', path: 'demo', root: 'agents', rollback: false }]);
});

test('检查多个仓库时按钮保持忙碌，刷新结束后恢复更新面板', async () => {
  const h = harness([]);
  h.setRepos(() => ({ repositories: ['a', 'b'].map(id => ({ id, owner: 'team', name: id, skills: [updatable('demo')] })) }));
  let finish;
  h.setHandler(async (path, options) => {
    if (path.endsWith('/refresh') && JSON.parse(options.body).id === 'b') return new Promise(resolve => { finish = resolve; });
    return {};
  });
  await h.settle();
  const button = () => h.find(n => n.props.className === 'dssm-refresh-action');
  const panel = () => h.find(n => n.props.className === 'dssm-upd-head');
  const pending = button().props.onClick(); await h.settle();
  assert.equal(typeof finish, 'function');
  try {
    assert.equal(panel(), undefined);
    assert.equal(button().props['aria-busy'], true);
    assert.equal(button().props.disabled, true);
    assert.ok(button().children.includes(h.t('repo.refreshing')));
    assert.equal(h.find(n => n.props.id === 'dssm-scope-panel').props['aria-busy'], true);
  } finally { finish({}); await pending; await h.settle(); }
  assert.equal(button().props.disabled, false);
  assert.equal(button().props['aria-busy'], false);
  assert.ok(panel());
});

async function selectAll(h) { h.find(n=>n.props.label===h.t('repo.bulk.selectRepoShort')).props.onChange(); await h.settle(); }

for (const [locale, short, context] of [['en', 'Select all', 'Select all skills in '], ['zh', '全选', '全选 ']]) {
  test(`${locale} long repository name stays out of checkbox label while naming its group`, async () => {
    const owner = 'a'.repeat(80), name = 'b'.repeat(80);
    const h = harness([skill('alpha')], {locale, owner, name}); await h.settle();
    const group = h.find(n => n.props.role === 'group' && n.props['aria-label'] === h.t('repo.bulk.selectRepo', {name: `${owner}/${name}`}));
    assert.ok(group, 'named group provides repository context');
    assert.ok(group.props['aria-label'].startsWith(context));
    assert.equal(group.children.length, 1);
    const checkbox = group.children[0];
    assert.equal(checkbox.type, 'host-checkbox');
    assert.equal(checkbox.props.label, short, 'host accessible name is also the short visible label');
    assert.equal(checkbox.props['aria-label'], undefined, 'do not assume host forwards aria props');
    assert.notEqual(group.type, 'label', 'host label is not nested');
  });
  test(`${locale} skill, copy, and overwrite labels remain distinct`, async () => {
    const h = harness([copySkill('alpha')], {locale});
    h.setHandler(async path => path.endsWith('/previewMany') ? {results:[{ok:true,token:'x',changes:[{}],localModified:true}]} : {});
    await h.settle();
    h.find(n => n.type === 'button' && n.props['aria-expanded'] === false).props.onClick(); await h.settle();
    const labels = h.all().filter(n => n.type === 'host-checkbox').map(n => n.props.label);
    assert.ok(labels.includes(short));
    assert.ok(labels.includes(h.t('repo.bulk.selectSkill', {name:'alpha'})));
    assert.ok(labels.some(label => label !== short && label.includes('alpha') && label !== h.t('repo.bulk.selectSkill', {name:'alpha'})), 'copy has its own location label');
    await selectAll(h);
    h.byText(h.t('repo.bulk.update', {count:1})).props.onClick(); await h.settle();
    assert.ok(h.find(n => n.type === 'host-checkbox' && n.props.label === h.t('repo.bulk.policyLocalModified')));
  });
}

test('repository selection uses the host checkbox and toggles eligible skills', async () => {
  const h = harness([skill('alpha')]); await h.settle();
  const checkbox = () => h.find(n => n.type === 'host-checkbox' && n.props.label === 'Select all');
  assert.ok(checkbox(), 'repository checkbox uses the host primitive with a localized label');
  assert.equal(checkbox().props.disabled, false);
  assert.equal(checkbox().props.checked, false);
  checkbox().props.onChange(true); await h.settle();
  assert.equal(checkbox().props.checked, true);
  assert.ok(h.byText('Install 1'));
  checkbox().props.onChange(false); await h.settle();
  assert.equal(checkbox().props.checked, false);
});

test('skill and copy selections use labeled host checkboxes and honor unavailable targets', async () => {
  const unavailable = {...copySkill('offline'), installations:[{installedRoot:null, installedWorkspace:'/missing', tracked:true}]};
  const h = harness([copySkill('alpha'), unavailable]); await h.settle();
  h.find(n=>n.type==='button' && n.props['aria-expanded']===false).props.onClick(); await h.settle();
  const byLabel = label => h.find(n => n.type === 'host-checkbox' && n.props.label === label);
  const skillBox = () => byLabel('Select skill alpha');
  const copyBox = () => h.find(n => n.type === 'host-checkbox' && n.props.label?.startsWith('Select location ') && n.props.label.endsWith(' for alpha'));
  assert.ok(skillBox()); assert.ok(copyBox());
  assert.equal(skillBox().props.disabled, false); assert.equal(copyBox().props.disabled, false);
  copyBox().props.onChange(true); await h.settle();
  assert.equal(skillBox().props.checked, true); assert.equal(copyBox().props.checked, true);
  skillBox().props.onChange(false); await h.settle();
  assert.equal(copyBox().props.checked, false);
  assert.equal(byLabel('Select skill offline').props.disabled, true);
  assert.equal(h.find(n => n.type === 'host-checkbox' && n.props.label?.endsWith(' for offline')).props.disabled, true);
});

test('modified overwrite policy uses host checkbox and disables during execution', async () => {
  const h = harness([copySkill('alpha')]); let finish;
  h.setHandler(path => path.endsWith('/previewMany') ? Promise.resolve({results:[{ok:true,token:'x',changes:[{}],localModified:true}]}) : path.endsWith('/updateMany') ? new Promise(r=>{finish=r;}) : Promise.resolve({}));
  await h.settle();
  const repo = () => h.find(n => n.type === 'host-checkbox' && n.props.label === 'Select all');
  repo().props.onChange(true); await h.settle(); h.byText('Check updates 1').props.onClick(); await h.settle();
  const policy = () => h.find(n => n.type === 'host-checkbox' && n.props.label === 'Locally modified items: back up and overwrite');
  assert.ok(policy()); assert.equal(policy().props.checked, false); assert.equal(policy().props.disabled, false);
  policy().props.onChange(true); await h.settle(); assert.equal(policy().props.checked, true);
  h.byText('Run batch').props.onClick(); await h.settle();
  assert.equal(policy().props.disabled, true); assert.equal(repo().props.disabled, true);
  finish({results:[{ok:true}]}); await h.settle();
});

test('more than 100 eligible items allows request without limit warning', async () => {
  const h=harness(Array.from({length:101},(_,i)=>skill('s'+i))); await h.settle(); await selectAll(h);
  assert.equal(h.all().some(n=>n.props.role==='alert' && n.children.some(c=>typeof c==='string' && c.includes('100'))), false);
  assert.equal(h.byText('Install 101').props.disabled, false);
  h.byText('Install 101').props.onClick(); await h.settle();
  assert.ok(h.find(n=>n.type==='modal'), 'modal opens for > 100 items');
});

test('update progress is indeterminate while request runs', async () => {
  const h=harness([copySkill('alpha')]); let finish;
  h.setHandler(async path => path.endsWith('/previewMany') ? {results:[{ok:true,token:'x',changes:[{}]}]} : path.endsWith('/updateMany') ? new Promise(r=>{finish=r;}) : {});
  await h.settle(); await selectAll(h); h.byText('Check updates 1').props.onClick(); await h.settle();
  h.byText('Run batch').props.onClick(); await h.settle();
  assert.ok(h.all().some(n=>n.children.includes('Replacing skill files…')));
  assert.equal(h.all().some(n=>n.props.className==='dssm-bulk-progress-bar'),false);
  assert.equal(h.all().some(n=>n.children.includes('Running 0/1…')),false);
  finish({results:[{ok:true}]}); await h.settle();
});

test('bulk results are not closable before refresh finishes and stay visible', async () => {
  const h=harness([skill('alpha')]); let finishRefresh;
  h.setHandler(async path => path.endsWith('/installMany') ? {results:[{id:'r',path:'alpha',ok:true}]} : {});
  h.setInstalled(()=>new Promise(r=>{finishRefresh=r;}));
  await h.settle(); await selectAll(h);
  h.byText('Install 1').props.onClick(); await h.settle();
  h.byText('Run batch').props.onClick(); await h.settle();
  h.find(n=>n.type==='modal').props.onClose(); await h.settle();
  try { assert.ok(h.find(n=>n.type==='modal'), 'cannot close while refresh is pending'); }
  finally { finishRefresh(); await h.settle(); }
  assert.ok(h.all().some(n=>n.children.some(c=>typeof c==='string' && c.includes('Batch finished:'))));
});

test('filtering preserves selection and actions include hidden selected items', async () => {
  const h=harness([skill('alpha'),skill('beta')]); await h.settle();
  h.find(n=>n.type==='button' && n.props['aria-expanded']===false).props.onClick(); await h.settle();
  h.find(n=>n.props.label==='Select skill alpha').props.onChange(); await h.settle();
  h.search().props.onChange({target:{value:'beta'}}); await h.settle();
  assert.ok(h.byText('Install 1'), 'hidden selection remains counted and actionable');
  h.byText('Install 1').props.onClick(); await h.settle();
  assert.ok(h.find(n=>n.type==='modal'));
  assert.ok(h.all().some(n=>n.children.includes('alpha')), 'preflight identifies the hidden target');
  h.setHandler(async (path, options)=>path.endsWith('/installMany') ? {results:JSON.parse(options.body).items.map(item=>({...item,ok:true}))} : {});
  h.byText('Run batch').props.onClick(); await h.settle();
  assert.deepEqual(h.calls.find(c=>c.path.endsWith('/installMany')).body.items, [{id:'r',path:'alpha'}]);
});

test('bulk preflight does not offer unsupported stop policy', async () => {
  const h=harness([skill('alpha')]); await h.settle();
  h.find(n=>n.type==='button' && n.props['aria-expanded']===false).props.onClick(); await h.settle();
  h.find(n=>n.props.label==='Select skill alpha').props.onChange(); await h.settle();
  h.byText('Install 1').props.onClick(); await h.settle();
  assert.equal(h.all().some(n=>n.children.includes('Stop the batch on a name conflict or failure')), false);
});

for (const [op, button, endpoint] of [
  ['install', 'Install 1', '/installMany'],
  ['uninstall', 'Uninstall 1', '/uninstallMany'],
  ['update', 'Check updates 1', '/updateMany'],
  ['rollback', 'Restore previous 1', '/updateMany'],
]) test(`${op} displays item progress without requesting shared progress`, async () => {
  const originalSet = globalThis.setInterval, originalClear = globalThis.clearInterval;
  const intervals = new Set(); let finish;
  globalThis.setInterval = fn => { const handle={fn}; intervals.add(handle); return handle; };
  globalThis.clearInterval = handle => intervals.delete(handle);
  try {
    const h=harness([op === 'install' ? skill('alpha') : copySkill('alpha')]);
    h.setHandler(path => path.endsWith('/previewMany') ? Promise.resolve({results:[{ok:true,token:'x',changes:[{}]}]}) : path.endsWith(endpoint) ? new Promise(r=>{finish=r;}) : Promise.resolve({index:99}));
    await h.settle(); await selectAll(h); h.byText(button).props.onClick(); await h.settle();
    h.byText('Run batch').props.onClick(); await h.settle();
    assert.equal(typeof finish, 'function', 'batch request is pending');
    for (const timer of intervals) timer.fn();
    await h.settle();
    assert.equal(h.calls.some(c=>c.path.endsWith('/progress')), false, 'never read shared progress');
    assert.ok(h.all().some(n=>n.props.className==='dssm-bulk-progress' && n.props.role==='status'), 'running status remains visible');
    assert.ok(h.all().some(n=>n.props.className==='dssm-repo-spinner'), 'indeterminate spinner remains visible');
    assert.equal(h.all().some(n=>n.props.className==='dssm-bulk-progress-bar'), false, 'no determinate bar');
    assert.ok(h.all().some(n=>(n.props.role==='status' || n.props.className==='dssm-bulk-progress-text') && n.children.some(c=>typeof c==='string' && c.includes('1/1'))), 'displays item progress');
    finish({results:[{id:'r',path:'alpha',root:'dsh',ok:true}]}); await h.settle();
    assert.ok(h.all().some(n=>n.children.some(c=>typeof c==='string' && c.includes('Batch finished:'))), 'result remains visible');
  } finally { finish?.({results:[]}); globalThis.setInterval=originalSet; globalThis.clearInterval=originalClear; }
});

test('running batch can be stopped and records cancelled items as notRun', async () => {
  const h = harness([skill('alpha'), skill('beta')]);
  let finishAlpha;
  h.setHandler(async (path, options) => {
    if (path.endsWith('/installMany')) {
      const items = JSON.parse(options.body).items;
      if (items[0].path === 'alpha') {
        return new Promise(resolve => { finishAlpha = resolve; });
      }
      return { results: [{ id: 'r', path: items[0].path, ok: true }] };
    }
    return {};
  });
  await h.settle(); await selectAll(h);
  h.byText('Install 2').props.onClick(); await h.settle();
  h.byText('Run batch').props.onClick(); await h.settle();
  const stopBtn = h.byText('Stop');
  assert.ok(stopBtn, 'stop button is visible while running');
  assert.equal(stopBtn.props.disabled, false, '停止按钮在运行中绝不能被 busy 禁用');
  stopBtn.props.onClick(); await h.settle();
  finishAlpha({ results: [{ id: 'r', path: 'alpha', ok: true }] });
  await h.settle();
  assert.ok(h.all().some(n => n.children.some(c => typeof c === 'string' && c.includes('Batch finished:'))));
  assert.ok(h.all().some(n => n.children.includes('alpha') && n.props.className === 'dssm-bulk-name'));
  assert.ok(h.all().some(n => n.children.includes('beta') && n.props.className === 'dssm-bulk-name'));
  assert.ok(h.all().some(n => n.children.includes('Stopped')));
});

test('update preflight failures are not reported as no updates', async () => {
  const h = harness([copySkill('alpha')]);
  h.setHandler(async path => path.endsWith('/previewMany') ? { results: [{ ok: false, code: 'error.repo.network', error: '网络错误' }] } : {});
  await h.settle(); await selectAll(h);
  h.byText('Check updates 1').props.onClick(); await h.settle();
  assert.ok(h.find(n => n.type === 'modal'), '预检失败必须展示详情，不能误报无更新');
  assert.equal(h.all().some(n => n.children.some(c => typeof c === 'string' && c.includes('No updates available'))), false);
});

test('batch error codes have localized messages', () => {
  for (const locale of [repositoryLocales.zh, repositoryLocales.en]) for (const code of ['error.repo.empty','error.repo.tooMany','error.repo.duplicate']) assert.ok(locale[code], code);
});

test('clearing the repository list drops the selection instead of keeping stale keys', async () => {
  const store = new Map();
  const previousSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: {
      getItem: key => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { store.set(key, String(value)); },
      removeItem: key => { store.delete(key); },
      clear: () => { store.clear(); },
    },
    configurable: true,
    writable: true,
    enumerable: true,
  });
  try {
    const h = harness([skill('alpha')]); await h.settle();
    await selectAll(h);
    assert.ok(h.byText('Install 1'), '选择生效后才可能出现批量栏');
    const stored = () => JSON.parse(store.get('dssm-bulk-selection') || '{}');
    assert.equal(stored()['install\u0001r\u0001alpha'], true, '选择随会话持久化');
    // 仓库被移除后重新加载：陈旧键必须被清掉，否则会残留无法执行的计数。
    h.setRepos(() => ({ repositories: [], installRoots: [{ key: 'dsh', available: true, path: '/skills' }] }));
    const refreshButton = h.find(n => n.props?.['aria-label'] === h.t('repo.checkUpdates') && typeof n.props.onClick === 'function');
    assert.ok(refreshButton, '仓库刷新按钮可点击');
    refreshButton.props.onClick();
    await h.settle();
    assert.equal(h.byText('Install 1'), undefined, '选择必须随仓库清空而消失');
    assert.deepEqual(stored(), {}, '持久化的陈旧选择也要清空');
  } finally {
    if (previousSessionStorage) Object.defineProperty(globalThis, 'sessionStorage', previousSessionStorage);
    else delete globalThis.sessionStorage;
  }
});

test('retry reports when the failed items can no longer be retried', async () => {
  const skills = [skill('alpha')];
  const h = harness(skills);
  h.setHandler(async path => path.endsWith('/installMany') ? { results: [{ id: 'r', path: 'alpha', ok: false, error: 'boom', code: 'error.repo.conflict' }] } : {});
  await h.settle(); await selectAll(h);
  h.byText('Install 1').props.onClick(); await h.settle();
  h.byText('Run batch').props.onClick(); await h.settle();
  assert.ok(h.byText('Retry failed items'), '失败项结果显示重试入口');
  // 失败项在同一次加载里已不再可安装（例如已被别处装上），重试不得静默什么都不做。
  skills[0].status = 'installed';
  h.byText('Retry failed items').props.onClick(); await h.settle();
  assert.equal(h.find(n => n.type === 'modal'), undefined, '无可重试项时不弹预检');
  assert.ok(h.all().some(n => n.children.includes(h.t('repo.bulk.nothingToRetry'))), '必须给出「已不可重试」的提示');
});

test('issue 115: selecting only an already-installed skill still offers bulk install to another workspace', async () => {
  const workspaces = [
    { name: 'Workspace A', projectRoot: '/ws-a', registeredPaths: ['/ws-a'], available: true },
    { name: 'Workspace B', projectRoot: '/ws-b', registeredPaths: ['/ws-b'], available: true },
  ];
  const installedInA = {
    ...skill('alpha'),
    status: 'installed',
    installations: [{ installedRoot: 'dsh', installedWorkspace: '/ws-a', tracked: true, canUninstall: true, canRollback: false }],
  };
  const h = harness([installedInA], { workspaces, destinationPayloadValue: { workspace: '/ws-b' } });
  h.setHandler(async (path, options) => path.endsWith('/installMany') ? { results: JSON.parse(options.body).items.map(item => ({ ...item, ok: true })) } : {});
  await h.settle();
  h.find(n => n.type === 'button' && n.props['aria-expanded'] === false).props.onClick();
  await h.settle();
  h.find(n => n.type === 'host-checkbox' && n.props.label === 'Select skill alpha').props.onChange(true);
  await h.settle();

  const installBtn = h.byText('Install 1');
  assert.ok(installBtn, '只勾选已安装到工作区 A 的技能时，顶部批量操作栏也必须显示 Install 1');
  assert.equal(installBtn.props.disabled, false);
  assert.ok(h.byText('Uninstall 1'));
  installBtn.props.onClick();
  await h.settle();
  assert.ok(h.find(n => n.type === 'modal'), '点击 Install 1 应打开批量安装预检弹窗');
  h.byText('Run batch').props.onClick();
  await h.settle();

  const installCalls = h.calls.filter(c => c.path.endsWith('/installMany'));
  assert.equal(installCalls.length, 1);
  assert.deepEqual(installCalls[0].body, { items: [{ id: 'r', path: 'alpha' }], workspace: '/ws-b' });
});

test('issue 115: mixing uninstalled and already-installed skills installs both', async () => {
  const workspaces = [
    { name: 'Workspace A', projectRoot: '/ws-a', registeredPaths: ['/ws-a'], available: true },
    { name: 'Workspace B', projectRoot: '/ws-b', registeredPaths: ['/ws-b'], available: true },
  ];
  const installedInA = {
    ...skill('alpha'),
    status: 'installed',
    installations: [{ installedRoot: 'dsh', installedWorkspace: '/ws-a', tracked: true, canUninstall: true, canRollback: false }],
  };
  const h = harness([installedInA, skill('beta')], { workspaces, destinationPayloadValue: { workspace: '/ws-b' } });
  h.setHandler(async (path, options) => path.endsWith('/installMany') ? { results: JSON.parse(options.body).items.map(item => ({ ...item, ok: true })) } : {});
  await h.settle();
  await selectAll(h);

  const installBtn = h.byText('Install 2');
  assert.ok(installBtn, '混选已安装技能与未安装技能时应计入两者');
  assert.equal(installBtn.props.disabled, false);
  installBtn.props.onClick();
  await h.settle();
  h.byText('Run batch').props.onClick();
  await h.settle();

  const items = h.calls.filter(c => c.path.endsWith('/installMany')).flatMap(c => c.body.items);
  assert.deepEqual(items, [{ id: 'r', path: 'alpha' }, { id: 'r', path: 'beta' }]);
});

test('issue 115: multiple installed copies of one skill deduplicate to one install target', async () => {
  const workspaces = [
    { name: 'Workspace A', projectRoot: '/ws-a', registeredPaths: ['/ws-a'], available: true },
    { name: 'Workspace B', projectRoot: '/ws-b', registeredPaths: ['/ws-b'], available: true },
  ];
  const multiCopy = {
    ...skill('alpha'),
    status: 'installed',
    installations: [
      { installedRoot: 'dsh', tracked: true, canUninstall: true, canRollback: false },
      { installedRoot: 'dsh', installedWorkspace: '/ws-a', tracked: true, canUninstall: true, canRollback: false },
    ],
  };
  const h = harness([multiCopy], { workspaces, destinationPayloadValue: { workspace: '/ws-b' } });
  h.setHandler(async (path, options) => path.endsWith('/installMany') ? { results: JSON.parse(options.body).items.map(item => ({ ...item, ok: true })) } : {});
  await h.settle();
  await selectAll(h);

  assert.ok(h.byText('Uninstall 2'), '副本维度操作仍按 2 个副本计数');
  assert.ok(h.byText('Check updates 2'));
  const installBtn = h.byText('Install 1');
  assert.ok(installBtn, '同一技能有多个副本时批量安装去重为 1');
  installBtn.props.onClick();
  await h.settle();
  h.byText('Run batch').props.onClick();
  await h.settle();

  const items = h.calls.filter(c => c.path.endsWith('/installMany')).flatMap(c => c.body.items);
  assert.deepEqual(items, [{ id: 'r', path: 'alpha' }]);
});

test('issue 115: conflict without tracked copies and invalid skills remain non-installable', async () => {
  const untrackedConflict = { ...skill('conflict-skill'), status: 'conflict', installations: [] };
  const invalidWithCopy = {
    ...skill('broken-skill'),
    status: 'invalid',
    valid: false,
    installations: [{ installedRoot: 'dsh', tracked: true, canUninstall: true, canRollback: false }],
  };
  const h = harness([untrackedConflict, invalidWithCopy]);
  await h.settle();
  h.find(n => n.type === 'button' && n.props['aria-expanded'] === false).props.onClick();
  await h.settle();

  assert.equal(h.find(n => n.type === 'host-checkbox' && n.props.label === 'Select skill conflict-skill').props.disabled, true);
  h.find(n => n.type === 'host-checkbox' && n.props.label === 'Select skill broken-skill').props.onChange(true);
  await h.settle();
  assert.ok(h.byText('Uninstall 1'));
  assert.equal(h.byText('Install 0'), undefined, '仅选无效技能副本时不应渲染禁用的 Install 0 按钮');
  assert.equal(h.byText('Install 1'), undefined);
});

test('issue 115: selecting a single copy of a multi-copy skill still triggers deduplicated bulk install', async () => {
  const workspaces = [
    { name: 'Workspace A', projectRoot: '/ws-a', registeredPaths: ['/ws-a'], available: true },
    { name: 'Workspace B', projectRoot: '/ws-b', registeredPaths: ['/ws-b'], available: true },
  ];
  const multiCopy = {
    ...skill('alpha'),
    status: 'installed',
    installations: [
      { installedRoot: 'dsh', tracked: true, canUninstall: true, canRollback: false },
      { installedRoot: 'dsh', installedWorkspace: '/ws-a', tracked: true, canUninstall: true, canRollback: false },
    ],
  };
  const h = harness([multiCopy], { workspaces, destinationPayloadValue: { workspace: '/ws-b' } });
  h.setHandler(async (path, options) => path.endsWith('/installMany') ? { results: JSON.parse(options.body).items.map(item => ({ ...item, ok: true })) } : {});
  await h.settle();
  h.find(n => n.type === 'button' && n.props['aria-expanded'] === false).props.onClick();
  await h.settle();

  const copyBoxes = h.all().filter(n => n.type === 'host-checkbox' && n.props.label?.startsWith('Select location ') && n.props.label.endsWith(' for alpha'));
  assert.equal(copyBoxes.length, 2, '应渲染两个副本复选框');
  copyBoxes[1].props.onChange(true);
  await h.settle();

  assert.ok(h.byText('Uninstall 1'));
  assert.ok(h.byText('Check updates 1'));
  const installBtn = h.byText('Install 1');
  assert.ok(installBtn, '只勾选多副本技能中的单个副本时，仍应提供 Install 1');
  installBtn.props.onClick();
  await h.settle();
  h.byText('Run batch').props.onClick();
  await h.settle();

  const items = h.calls.filter(c => c.path.endsWith('/installMany')).flatMap(c => c.body.items);
  assert.deepEqual(items, [{ id: 'r', path: 'alpha' }]);
});

test('issue 115: failed secondary batch install of an already-installed skill remains retryable', async () => {
  const workspaces = [
    { name: 'Workspace A', projectRoot: '/ws-a', registeredPaths: ['/ws-a'], available: true },
    { name: 'Workspace B', projectRoot: '/ws-b', registeredPaths: ['/ws-b'], available: true },
  ];
  const installedInA = {
    ...skill('alpha'),
    status: 'installed',
    installations: [{ installedRoot: 'dsh', installedWorkspace: '/ws-a', tracked: true, canUninstall: true, canRollback: false }],
  };
  let attempt = 0;
  const h = harness([installedInA], { workspaces, destinationPayloadValue: { workspace: '/ws-b' } });
  h.setHandler(async (path, options) => {
    if (!path.endsWith('/installMany')) return {};
    attempt++;
    if (attempt === 1) return { results: [{ id: 'r', path: 'alpha', ok: false, error: 'boom', code: 'error.repo.network' }] };
    return { results: JSON.parse(options.body).items.map(item => ({ ...item, ok: true })) };
  });
  await h.settle();
  await selectAll(h);
  h.byText('Install 1').props.onClick();
  await h.settle();
  h.byText('Run batch').props.onClick();
  await h.settle();

  const retryBtn = h.byText('Retry failed items');
  assert.ok(retryBtn);
  retryBtn.props.onClick();
  await h.settle();
  assert.ok(h.find(n => n.type === 'modal'), '二次批量安装失败后应允许重新打开预检弹窗重试');
  assert.equal(h.all().some(n => n.children.includes(h.t('repo.bulk.nothingToRetry'))), false);

  h.byText('Run batch').props.onClick();
  await h.settle();
  const installCalls = h.calls.filter(c => c.path.endsWith('/installMany'));
  assert.equal(installCalls.length, 2, '点击重试后再次执行应真正发出第二次 /installMany 请求');
  assert.deepEqual(installCalls[1].body, { items: [{ id: 'r', path: 'alpha' }], workspace: '/ws-b' });
  assert.ok(
    h.all().some(n => n.children.some(c => typeof c === 'string' && c.includes('Batch finished: 1 succeeded · 0 failed · 0 skipped · 0 not run'))),
    '第二次重试执行后应展示成功结果'
  );
});

test('bulk checkbox CSS hides only the trailing label span and preserves host Checkbox control span', async () => {
  const h = harness([skill('alpha')]);
  await h.settle();
  const css = h.all().filter(n => n.type === 'style').map(n => n.children.join('')).join('\n');
  assert.equal(css.includes('.dssm-bulk-check>span,'), false, '不能用 .dssm-bulk-check>span 误隐藏宿主复选框控件 span');
  assert.ok(css.includes('.dssm-bulk-check>span:last-child,.dssm-bulk-check>span:last-child *'), '仅视觉隐藏末尾的文字标签 span');
});

test('issue 115: bulk install preflight dynamically marks same-destination copies as conflict and skips them', async () => {
  const workspaces = [
    { name: 'Workspace A', projectRoot: 'D:\\Real\\ws-a', registeredPaths: ['D:\\Link\\ws-a'], available: true },
    { name: 'Workspace B', projectRoot: 'D:\\Real\\ws-b', registeredPaths: ['D:\\Link\\ws-b'], available: true },
  ];
  const installedAlpha = {
    ...skill('alpha'),
    status: 'installed',
    installations: [
      { installedRoot: 'dsh', tracked: true, canUninstall: true, canRollback: false },
      { installedRoot: 'dsh', installedWorkspace: 'd:/real/ws-a/', tracked: true, canUninstall: true, canRollback: false },
    ],
  };
  const h = harness([installedAlpha, skill('beta')], { workspaces, destinationPayload: realDestinationPayload });
  h.setHandler(async (path, options) => path.endsWith('/installMany') ? { results: JSON.parse(options.body).items.map(item => ({ ...item, ok: true })) } : {});
  await h.settle();
  await selectAll(h);

  h.byText('Install 2').props.onClick();
  await h.settle();

  // 默认目标为用户目录 dsh：alpha 在 dsh 已有副本，预检应实时标记为同名冲突并跳过。
  assert.ok(h.all().some(n => n.children.includes('Name conflict · 1')), '默认 dsh 目标下应展示 Name conflict · 1');
  assert.ok(h.all().some(n => n.children.includes('Installable · 1')), 'beta 仍应为 Installable · 1');
  assert.ok(h.all().some(n => n.children.includes('1 will run, 1 will be skipped')));
  assert.equal(h.byText('Run batch').props.disabled, false);

  // 切换到未安装的 ws-b：alpha 冲突解除，两项均可安装。
  h.find(n => n.type === 'picker').props.onChange({ scope: 'workspace', workspace: 'D:\\Link\\ws-b' });
  await h.settle();
  assert.equal(h.all().some(n => n.children.includes('Name conflict · 1')), false, '切换到 ws-b 后冲突标记应解除');
  assert.ok(h.all().some(n => n.children.includes('Installable · 2')));
  assert.ok(h.all().some(n => n.children.includes('2 will run, 0 will be skipped')));

  // 切换到已安装（且登记路径与 projectRoot 不同）的 ws-a：应再次命中同名冲突。
  h.find(n => n.type === 'picker').props.onChange({ scope: 'workspace', workspace: 'D:\\Link\\ws-a' });
  await h.settle();
  assert.ok(h.all().some(n => n.children.includes('Name conflict · 1')), '切换到 ws-a 后应通过 projectRoot 归一化识别冲突');
  assert.ok(h.all().some(n => n.children.includes('1 will run, 1 will be skipped')));

  h.byText('Run batch').props.onClick();
  await h.settle();

  const installCalls = h.calls.filter(c => c.path.endsWith('/installMany'));
  assert.equal(installCalls.length, 1);
  assert.deepEqual(installCalls[0].body, { items: [{ id: 'r', path: 'beta' }], workspace: 'D:\\Link\\ws-a' });
  assert.ok(
    h.all().some(n => n.children.some(c => typeof c === 'string' && c.includes('Batch finished: 1 succeeded · 0 failed · 1 skipped · 0 not run'))),
    '执行结果应记录 1 项成功、1 项因冲突跳过'
  );
  assert.ok(h.all().some(n => n.children.includes('Skipped') && n.type === 'span'));
  assert.ok(h.all().some(n => n.children.includes('Name conflict') && n.type === 'span'));
});

test('issue 115: bulk install preflight disables Run batch when all selected items already exist at destination', async () => {
  const h = harness([copySkill('alpha')], { destinationPayload: realDestinationPayload });
  await h.settle();
  await selectAll(h);
  h.byText('Install 1').props.onClick();
  await h.settle();

  assert.ok(h.all().some(n => n.children.includes('Name conflict · 1')));
  assert.ok(h.all().some(n => n.children.includes('0 will run, 1 will be skipped')));
  assert.equal(h.byText('Run batch').props.disabled, true, '全部冲突时开始执行按钮必须禁用');

  h.find(n => n.type === 'picker').props.onChange({ scope: 'user', location: 'agents' });
  await h.settle();
  assert.ok(h.all().some(n => n.children.includes('Installable · 1')));
  assert.ok(h.all().some(n => n.children.includes('1 will run, 0 will be skipped')));
  assert.equal(h.byText('Run batch').props.disabled, false, '切换到未安装的 Shared Agent 后按钮恢复可用');
});

test('checkUpdates switches to github subsource and refreshes repos without race when activated from another tab', async () => {
  const h = harness([updatable('demo')], { active: true, locale: 'zh' });
  await h.settle();
  // 先折叠更新面板并切到 ClawHub 子源，再模拟用户切回全局页后点「检查更新」。
  h.find(n => n.props?.className === 'dssm-upd-head').props.onClick();
  await h.settle();
  assert.equal(h.find(n => n.props?.className === 'dssm-upd-body'), undefined, '前提：面板应处于折叠状态');
  const clawhubTab = h.find(n => n.type === 'button' && String(n.props?.className || '').includes('dssm-subsource-btn') && n.children?.includes(h.t('repo.subsource.clawhub')));
  assert.ok(clawhubTab, '应能切换到 ClawHub 子源');
  clawhubTab.props.onClick();
  h.setActive(false);
  await h.settle();
  assert.equal(h.find(n => n.props?.className === 'dssm-upd-head'), undefined, '非 GitHub 子源下不展示更新面板');

  h.calls.length = 0;
  assert.equal(typeof h.getUI().checkUpdates, 'function', 'repositoryUI 必须暴露 checkUpdates 快捷入口');
  h.getUI().checkUpdates();
  h.setActive(true);
  await h.settle();

  const repoLoads = h.calls.filter(c => c.path === '/repositories');
  const refreshes = h.calls.filter(c => c.path === '/repositories/refresh');
  assert.deepEqual(refreshes.map(c => c.body), [{ id: 'r' }], '激活后应刷新全部已订阅仓库');
  assert.ok(repoLoads.length >= 2, '检查前先加载最新列表，刷新完成后再次重载');
  const updHead = h.find(n => n.props?.className === 'dssm-upd-head');
  assert.ok(updHead, '应切回 Git 仓库子源并展示更新汇总面板');
  assert.equal(updHead.props['aria-expanded'], true, '更新汇总面板应自动展开');
  assert.ok(h.find(n => n.props?.className === 'dssm-upd-body'), '应渲染展开后的更新面板明细');
});

test('checkUpdates loads then refreshes when already active, and skips refresh when there are no repos', async () => {
  const h = harness([updatable('demo')], { active: true, locale: 'zh' });
  await h.settle();
  h.calls.length = 0;

  h.getUI().checkUpdates();
  await h.settle();
  assert.deepEqual(h.calls.filter(c => c.path === '/repositories/refresh').map(c => c.body), [{ id: 'r' }]);

  const empty = harness([], { active: true, locale: 'zh' });
  empty.setRepos(() => ({ repositories: [], installRoots: [{ key: 'dsh', available: true, path: '/skills' }] }));
  await empty.settle();
  empty.calls.length = 0;
  empty.getUI().checkUpdates();
  await empty.settle();
  assert.equal(empty.calls.filter(c => c.path === '/repositories/refresh').length, 0, '无订阅仓库时不触发 refresh');
  assert.equal(empty.all().some(n => n.children?.includes(empty.t('repo.refreshed'))), false, '无订阅仓库时不误报刷新完成');
});

test('checkUpdates exposes busy during initial load and ignores duplicate calls', async () => {
  let resolveLoad;
  const snapshot = { repositories: [{ id: 'r', owner: 'o', name: 'repo', skills: [updatable('demo')] }], installRoots: [{ key: 'dsh', available: true, path: '/skills' }] };
  const h = harness([updatable('demo')], { active: true, locale: 'zh' });
  await h.settle();
  let first = true;
  h.setRepos(() => {
    if (first) { first = false; return new Promise(resolve => { resolveLoad = resolve; }); }
    return snapshot;
  });
  h.calls.length = 0;

  h.getUI().checkUpdates();
  h.render();
  assert.equal(h.getUI().busy, true, '首次加载仓库列表期间 repositoryUI.busy 必须为 true');
  h.getUI().checkUpdates();
  assert.equal(h.calls.filter(c => c.path === '/repositories').length, 1, '忙碌期间重复调用不得重复请求');

  resolveLoad(snapshot);
  await h.settle();
  assert.equal(h.getUI().busy, false, '检查完成后 busy 必须复位');
  assert.equal(h.calls.filter(c => c.path === '/repositories/refresh').length, 1);
});
