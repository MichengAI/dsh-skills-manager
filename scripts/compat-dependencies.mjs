// 只给当前支持的宿主钉 Cordis。插件版本跟该宿主自己的 Cordis 线。
const CORDIS_PINS = Object.freeze({
  // 只覆盖仍支持的里程碑宿主；0.3.0-rc.1 起官方把 Cordis 转为稳定版。
  "0.2.2-rc.1": "4.1.0",
  "0.2.2-rc.5": "4.1.0",
  "0.3.0-rc.1": "4.2.0",
  "0.3.0-rc.2": "4.2.0",
  "0.3.0-rc.3": "4.2.1",
  "0.3.0-rc.4": "4.2.1",
  "0.3.0-rc.5": "4.2.1",
  "0.4.0-alpha.1": "4.2.2-alpha.3",
  "0.4.0-alpha.2": "4.2.2-alpha.4",
  "0.4.0-rc.1": "4.3.0",
  "0.4.0-rc.2": "4.3.0",
});
const CORDIS_PLUGIN_PINS = Object.freeze({
  // 只保留里程碑宿主用到的 Cordis 线：4.1.0（0.2.2 代）、4.2.0（0.3.0-rc.1/rc.2）、4.2.1（0.3.0-rc.3~rc.5）、4.2.2-alpha.3（0.4.0-alpha.1）、4.2.2-alpha.4（0.4.0-alpha.2）、4.3.0（0.4.0-rc.1/rc.2）。
  "4.1.0": {
    "@deepseek-ai/cordis-plugin-group": "1.1.0",
    "@deepseek-ai/cordis-plugin-hmr": "1.1.0",
    "@deepseek-ai/cordis-plugin-include": "1.1.0",
    "@deepseek-ai/cordis-plugin-loader": "1.1.0",
    "@deepseek-ai/cordis-plugin-timer": "1.2.0",
  },
  "4.2.0": {
    "@deepseek-ai/cordis-plugin-group": "1.2.0",
    "@deepseek-ai/cordis-plugin-hmr": "1.2.0",
    "@deepseek-ai/cordis-plugin-include": "1.2.0",
    "@deepseek-ai/cordis-plugin-loader": "1.2.0",
    "@deepseek-ai/cordis-plugin-timer": "1.3.0",
  },
  "4.2.1": {
    "@deepseek-ai/cordis-plugin-group": "1.2.1",
    "@deepseek-ai/cordis-plugin-hmr": "1.2.1",
    "@deepseek-ai/cordis-plugin-include": "1.2.1",
    "@deepseek-ai/cordis-plugin-loader": "1.2.1",
    "@deepseek-ai/cordis-plugin-timer": "1.3.1",
  },
  "4.2.2-alpha.3": {
    "@deepseek-ai/cordis-plugin-group": "1.2.2-alpha.3",
    "@deepseek-ai/cordis-plugin-hmr": "1.2.2-alpha.3",
    "@deepseek-ai/cordis-plugin-include": "1.2.2-alpha.3",
    "@deepseek-ai/cordis-plugin-loader": "1.2.2-alpha.3",
    "@deepseek-ai/cordis-plugin-timer": "1.3.2-alpha.3",
  },
  "4.2.2-alpha.4": {
    "@deepseek-ai/cordis-plugin-group": "1.2.2-alpha.4",
    "@deepseek-ai/cordis-plugin-hmr": "1.2.2-alpha.4",
    "@deepseek-ai/cordis-plugin-include": "1.2.2-alpha.4",
    "@deepseek-ai/cordis-plugin-loader": "1.2.2-alpha.4",
    "@deepseek-ai/cordis-plugin-timer": "1.3.2-alpha.4",
  },
  "4.3.0": {
    "@deepseek-ai/cordis-plugin-group": "1.3.0",
    "@deepseek-ai/cordis-plugin-hmr": "1.3.0",
    "@deepseek-ai/cordis-plugin-include": "1.3.0",
    "@deepseek-ai/cordis-plugin-loader": "1.3.0",
    "@deepseek-ai/cordis-plugin-timer": "1.4.0",
  },
});

export function cordisPin(hostVersion) {
  const pin = CORDIS_PINS[hostVersion];
  if (!pin) throw new Error(`未支持的宿主：${hostVersion}`);
  return pin;
}

export function pluginPins(cordis) {
  const plugins = CORDIS_PLUGIN_PINS[cordis];
  if (!plugins) throw new Error(`缺少 ${cordis} 的插件 pin`);
  return plugins;
}

export function hostCordisOverrides(hostVersion) {
  const cordis = cordisPin(hostVersion);
  return { "@deepseek-ai/cordis": cordis, ...pluginPins(cordis) };
}

// pnpm 的包名通配 override 不保证匹配传递依赖；在解析每个包时锁定官方依赖。
export function pinHostDependencies(manifest, version) {
  const pinned = { ...manifest };
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    if (!manifest[field]) continue;
    pinned[field] = Object.fromEntries(Object.entries(manifest[field]).map(([name, range]) =>
      [name, name === "@deepseek-ai/dsh" || name.startsWith("@deepseek-ai/dsh-") ? version : range]));
  }
  return pinned;
}
