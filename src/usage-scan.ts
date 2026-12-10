// 技能使用痕迹扫描：DSH 把注入的 `<skill_content name="...">` 块记进会话日志的 user/message，
// 这是"技能被真正加载过"的唯一持久信号。扫描结果用于给 /state 的每个技能挂 lastUsedAt，
// 让界面能筛出"最近 N 天没被用过"的技能并批量停用。
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { resolveDshHome } from "./core.js";

export interface SkillUsageScan {
    /** 扫描完成时间（毫秒）。 */
    computedAt: number;
    /** 参与扫描的日志文件数。 */
    files: number;
    /** 技能名 → 最后一次被会话加载的时间戳（毫秒）。日志里没有记录的名字不出现，等同于"从未使用"。 */
    lastUsed: Record<string, number>;
}

export interface SkillUsageScanOptions {
    /** 覆盖 DSH_HOME，测试用。 */
    dshHome?: string;
    /** 只统计这个时间点之前的记录，测试用；缺省取当前时间。 */
    now?: number;
}

/** 单文件读取上限：个别超大日志不参与扫描，避免拖住 /state。 */
const MAX_LOG_BYTES = 64 * 1024 * 1024;
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
/** 只认正文开头的注入块：排除日志回显、文档引用和工具输出里恰好复制了这个开头的片段。 */
const SKILL_HEAD_PATTERN = /^\s*<skill_content\b[^>]{0,400}?name="([^"]+)"/;
/** /state 会被频繁拉取，扫描结果缓存一分钟。 */
const CACHE_TTL_MS = 60_000;
const SESSION_DIRS = ["sessions", "archive-sessions"];

interface LogRecord {
    type?: string;
    time?: number;
    data?: { content?: { text?: string }[]; text?: string };
}

/** 一个 .zstd 文件里可能有多个独立帧，整块解压只会出第一帧，因此按魔数切开逐帧解。 */
function decodeZstd(buffer: Buffer): string {
    const parts: string[] = [];
    let index = 0;
    while (index < buffer.length) {
        const next = buffer.indexOf(ZSTD_MAGIC, index + 1);
        const end = next === -1 ? buffer.length : next;
        try { parts.push(zstdDecompressSync(buffer.subarray(index, end)).toString("utf8")); } catch { /* 损坏的帧跳过 */ }
        index = end;
    }
    if (parts.length) return parts.join("\n");
    try { return zstdDecompressSync(buffer).toString("utf8"); } catch { return ""; }
}

async function collectLogFiles(root: string, acc: string[] = []): Promise<string[]> {
    let entries;
    try { entries = await readdir(root, { withFileTypes: true }); } catch { return acc; }
    for (const entry of entries) {
        const path = join(root, entry.name);
        if (entry.isDirectory()) await collectLogFiles(path, acc);
        else if (entry.name.endsWith(".zstd") || entry.name.endsWith(".jsonl")) acc.push(path);
    }
    return acc;
}

function textsOf(record: LogRecord): string[] {
    const texts: string[] = [];
    const data = record && record.data;
    if (!data) return texts;
    if (Array.isArray(data.content)) for (const item of data.content) if (item && typeof item.text === "string") texts.push(item.text);
    if (typeof data.text === "string") texts.push(data.text);
    return texts;
}

/** 扫描会话日志，返回每个技能最后一次被加载的时间。日志缺失或损坏时返回空表，不抛错。 */
export async function scanSkillUsage(options: SkillUsageScanOptions = {}): Promise<SkillUsageScan> {
    const dshHome = options.dshHome || resolveDshHome();
    const now = options.now || Date.now();
    const lastUsed: Record<string, number> = {};
    const files: string[] = [];
    for (const dir of SESSION_DIRS) files.push(...await collectLogFiles(join(dshHome, dir)));
    let scanned = 0;
    for (const file of files) {
        let size = 0;
        try { size = (await stat(file)).size; } catch { continue; }
        if (size > MAX_LOG_BYTES) continue;
        let text = "";
        try {
            text = file.endsWith(".zstd") ? decodeZstd(await readFile(file)) : await readFile(file, "utf8");
        } catch { continue; }
        scanned++;
        for (const line of text.split(/\r?\n/)) {
            if (line.indexOf("skill_content") === -1) continue;
            let record: LogRecord;
            try { record = JSON.parse(line) as LogRecord; } catch { continue; }
            if (record.type !== "user/message") continue;
            const time = typeof record.time === "number" ? record.time : 0;
            if (!time || time > now) continue;
            for (const body of textsOf(record)) {
                const match = SKILL_HEAD_PATTERN.exec(body);
                if (!match) continue;
                const name = match[1];
                if (!lastUsed[name] || lastUsed[name] < time) lastUsed[name] = time;
            }
        }
    }
    return { computedAt: now, files: scanned, lastUsed };
}

const cache = new Map<string, { at: number; data: SkillUsageScan }>();
const pending = new Map<string, Promise<SkillUsageScan>>();

/** 带进程内缓存的扫描：一分钟里多次拉 /state 只扫一次日志。 */
export async function cachedSkillUsage(dshHome = resolveDshHome(), now = Date.now()): Promise<SkillUsageScan> {
    const hit = cache.get(dshHome);
    if (hit && now - hit.at < CACHE_TTL_MS) return hit.data;
    const running = pending.get(dshHome);
    if (running) return running;
    const task = scanSkillUsage({ dshHome, now }).then((data) => {
        cache.set(dshHome, { at: now, data });
        pending.delete(dshHome);
        return data;
    }, (error) => {
        pending.delete(dshHome);
        throw error;
    });
    pending.set(dshHome, task);
    return task;
}

/** 测试用：清空缓存。 */
export function clearSkillUsageCache() {
    cache.clear();
    pending.clear();
}