'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP_ID = '1112386029';
const SOURCE_PREFIX = `${APP_ID}_3_`;
const REQUIRED_SOURCE_FILES = ['game.js', 'game.json', path.join('tsdk', 'tsdk.wasm'), 'assets'];
const ACTIVITY_ID_PATTERN = /\b20\d{8}\b/g;

function getDefaultMiniappRoot(homeDir = os.homedir(), env = process.env, platform = process.platform) {
    if (env.QQ_MINIAPP_SRC) return env.QQ_MINIAPP_SRC;
    if (platform === 'win32' && env.APPDATA) {
        return path.join(env.APPDATA, 'QQEX', 'miniapp', 'temps', 'miniapp_src');
    }
    return path.join(homeDir, 'Library', 'Containers', 'com.tencent.qqexminiprogram', 'Data',
        'Library', 'Application Support', 'QQEX', 'miniapp', 'temps', 'miniapp_src');
}

function getDefaultFsRoot(homeDir = os.homedir(), env = process.env, platform = process.platform) {
    if (env.QQ_MINIAPP_FS) return env.QQ_MINIAPP_FS;
    if (platform === 'win32' && env.APPDATA) {
        return path.join(env.APPDATA, 'QQEX', 'miniapp', 'fs');
    }
    return path.join(homeDir, 'Library', 'Containers', 'com.tencent.qqexminiprogram', 'Data',
        'Library', 'Application Support', 'QQEX', 'miniapp', 'fs');
}

function statOrNull(target) {
    try { return fs.statSync(target); } catch { return null; }
}

function isPlausibleActivityId(value) {
    const text = String(value);
    if (!/^20\d{8}$/.test(text)) return false;
    const year = Number(text.slice(0, 4));
    const month = Number(text.slice(4, 6));
    const day = Number(text.slice(6, 8));
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year
        && date.getUTCMonth() === month - 1
        && date.getUTCDate() === day;
}

function extractActivityIdsFromText(source) {
    return [...new Set(String(source || '').match(ACTIVITY_ID_PATTERN) || [])]
        .map(Number)
        .filter(isPlausibleActivityId)
        .sort((a, b) => b - a);
}

function extractActivityIds(gameJsPath) {
    return extractActivityIdsFromText(fs.readFileSync(gameJsPath, 'utf8'));
}

function collectKnownActivityIds(repoRoot = path.resolve(__dirname, '..')) {
    const ids = new Set();
    const scanDirs = [
        path.join(repoRoot, 'core', 'src', 'config'),
        path.join(repoRoot, 'core', 'src', 'services', 'activity-center'),
    ];
    for (const dir of scanDirs) {
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
        for (const entry of entries) {
            if (!entry.isFile() || !/\.(ts|js|json)$/.test(entry.name)) continue;
            try {
                for (const id of extractActivityIdsFromText(fs.readFileSync(path.join(dir, entry.name), 'utf8'))) {
                    ids.add(id);
                }
            } catch {}
        }
    }
    return [...ids].sort((a, b) => b - a);
}

function inspectCandidate(root, name) {
    const directory = path.join(root, name);
    const missing = REQUIRED_SOURCE_FILES.filter(relative => !statOrNull(path.join(directory, relative)));
    const wasmStat = statOrNull(path.join(directory, 'tsdk', 'tsdk.wasm'));
    return {
        name,
        directory,
        complete: missing.length === 0,
        missing,
        wasmModifiedAt: wasmStat?.mtimeMs || 0,
        wasmSize: wasmStat?.size || 0,
    };
}

function findLatestSource(root) {
    let names = [];
    try {
        names = fs.readdirSync(root, { withFileTypes: true })
            .filter(entry => entry.isDirectory() && entry.name.startsWith(SOURCE_PREFIX))
            .map(entry => entry.name);
    } catch {
        return { latest: null, candidates: [] };
    }
    const candidates = names.map(name => inspectCandidate(root, name))
        .sort((a, b) => b.wasmModifiedAt - a.wasmModifiedAt);
    return { latest: candidates.find(item => item.complete) || null, candidates };
}

function findGameCaches(fsRoot) {
    const results = [];
    let accounts = [];
    try {
        accounts = fs.readdirSync(fsRoot, { withFileTypes: true }).filter(entry => entry.isDirectory());
    } catch {
        return results;
    }
    for (const account of accounts) {
        const directory = path.join(fsRoot, account.name, APP_ID, 'usr', 'gamecaches');
        const cacheStat = statOrNull(path.join(directory, 'cacheList.json'));
        if (!cacheStat) continue;
        results.push({
            directory,
            cacheListModifiedAt: cacheStat.mtimeMs,
            bundles: ['mainscene', 'extraRes', 'plant', 'delayRes', 'audio', 'petdog']
                .filter(name => !!statOrNull(path.join(directory, name))),
        });
    }
    return results.sort((a, b) => b.cacheListModifiedAt - a.cacheListModifiedAt);
}

function scanActivityUpdates(options = {}) {
    const miniappRoot = options.miniappRoot || getDefaultMiniappRoot(options.homeDir);
    const fsRoot = options.fsRoot || getDefaultFsRoot(options.homeDir);
    const knownIds = options.knownActivityIds || collectKnownActivityIds(options.repoRoot);
    const knownSet = new Set(knownIds.map(Number));
    const { latest, candidates } = findLatestSource(miniappRoot);
    const caches = findGameCaches(fsRoot);
    const warnings = [];
    let detectedActivityIds = [];

    if (!latest) {
        warnings.push(`未找到完整的 QQ 农场小程序源码目录（${miniappRoot}）`);
    } else {
        try {
            detectedActivityIds = extractActivityIds(path.join(latest.directory, 'game.js'));
        } catch (error) {
            warnings.push(`读取 game.js 失败: ${error.message}`);
        }
    }
    if (!caches.length) warnings.push(`未找到 gamecaches/cacheList.json（${fsRoot}）`);

    const unknownActivityIds = knownSet.size
        ? detectedActivityIds.filter(id => !knownSet.has(id))
        : detectedActivityIds;

    return {
        scannedAt: Date.now(),
        appId: APP_ID,
        source: latest ? { version: latest.name, modifiedAt: latest.wasmModifiedAt, wasmSize: latest.wasmSize } : null,
        candidateCount: candidates.length,
        detectedActivityIds,
        unknownActivityIds,
        knownCount: knownSet.size,
        caches,
        warnings,
        status: !latest ? 'unavailable' : unknownActivityIds.length ? 'update-found' : 'up-to-date',
    };
}

function main(argv = process.argv.slice(2)) {
    const options = {};
    let asJson = false;
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--json') asJson = true;
        else if (argv[i] === '--root' && argv[i + 1]) options.miniappRoot = argv[++i];
        else if (argv[i] === '--fs-root' && argv[i + 1]) options.fsRoot = argv[++i];
    }
    const report = scanActivityUpdates(options);
    if (asJson) {
        console.log(JSON.stringify(report, null, 2));
        return;
    }
    console.log(`状态: ${report.status}`);
    if (report.source) console.log(`源码包: ${report.source.version} (tsdk.wasm ${report.source.wasmSize} B)`);
    console.log(`已知活动 ID: ${report.knownCount}，扫描发现: ${report.detectedActivityIds.length}，新增未知: ${report.unknownActivityIds.length}`);
    if (report.unknownActivityIds.length) console.log(`未知活动 ID: ${report.unknownActivityIds.join(', ')}`);
    for (const warning of report.warnings) console.log(`提示: ${warning}`);
}

if (require.main === module) main();

module.exports = {
    APP_ID,
    collectKnownActivityIds,
    extractActivityIds,
    extractActivityIdsFromText,
    findLatestSource,
    getDefaultMiniappRoot,
    isPlausibleActivityId,
    scanActivityUpdates,
};
