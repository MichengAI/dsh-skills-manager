import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

const source = await readFile(new URL("../src/client.ts", import.meta.url), "utf8");
const DAY = 86_400_000;
const now = 1_700_000_000_000;

const start = source.indexOf("    function skillStatus(");
const end = source.indexOf("    function countSkillStatuses(");
assert.ok(start >= 0 && end > start, "skillStatus / isSkillUnused / matchesStatusFilter 必须存在");
const block = stripTypeScriptTypes(source.slice(start, end));
const helpers = new Function("isSkillEnabled", block + "\nreturn { skillStatus, isSkillUnused, matchesStatusFilter, UNUSED_DAYS }");
const { isSkillUnused, matchesStatusFilter, UNUSED_DAYS } = helpers((skill) => skill.enabled !== false);

assert.equal(UNUSED_DAYS, 15, "阈值固定 15 天");

// 1. 时间窗口判定
assert.equal(isSkillUnused({}, now), false, "缺 lastUsedAt（没扫到）不判定为未使用，避免整柜误判");
assert.equal(isSkillUnused({ lastUsedAt: 0 }, now), true, "0 表示日志里从未出现过");
assert.equal(isSkillUnused({ lastUsedAt: now - 1 * DAY }, now), false, "昨天用过");
assert.equal(isSkillUnused({ lastUsedAt: now - 14 * DAY }, now), false, "14 天前用过仍在窗口内");
assert.equal(isSkillUnused({ lastUsedAt: now - 15 * DAY }, now), true, "刚好 15 天算未使用");
assert.equal(isSkillUnused({ lastUsedAt: now - 40 * DAY }, now), true, "40 天前用过");

// 2. 调用状态筛选：启停状态沿用 skillStatus，"unused" 走时间窗口
assert.equal(matchesStatusFilter({ enabled: true }, "", now), true, "空状态返回全部");
assert.equal(matchesStatusFilter({ enabled: true }, "enabled", now), true);
assert.equal(matchesStatusFilter({ enabled: false }, "enabled", now), false);
assert.equal(matchesStatusFilter({ enabled: false }, "disabled", now), true);
assert.equal(matchesStatusFilter({ shadowedBy: { root: "r", name: "n" } }, "shadowed", now), true);
assert.equal(matchesStatusFilter({ loadable: false }, "invalid", now), true);
assert.equal(matchesStatusFilter({ enabled: true, lastUsedAt: now - 30 * DAY }, "unused", now), true, "启用但 30 天没用过也要能筛出来");
assert.equal(matchesStatusFilter({ enabled: true, lastUsedAt: now - DAY }, "unused", now), false);
assert.equal(matchesStatusFilter({ enabled: false, lastUsedAt: 0 }, "unused", now), true, "未启用的从未使用技能同样出现在筛选里");

// 3. 接线检查：下拉选项、过滤链与两种语言文案都接上了
assert.ok(source.includes('{ value: "status:unused", label: t("status.unused") }'), "下拉框要有 15 天未使用选项");
assert.ok(source.includes("matchesStatusFilter(row.skill, filters.status, Date.now())"), "列表过滤要走新判定");
assert.ok(source.includes('"status.unused": "15 天未使用"'), "中文文案");
assert.ok(source.includes('"status.unused": "Unused for 15+ days"'), "英文文案");

console.log("unused-status-filter tests passed");