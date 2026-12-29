const test = require('node:test');
const assert = require('node:assert/strict');
const { appendMissingSceneWindows, buildActivityDirectory, registerYishuDirectoryWindow } = require('../dist/services/activity-center');
const { withDirectoryDetails } = require('../dist/services/activity-center/rules');
const { YISHU_START_MS, YISHU_END_MS, YISHU_UPDATED_AT_SEC } = require('../dist/config/yishuhuanfu-window');

test('milk tea and identically named share reward instances keep independent directory entries', () => {
    const windows = ['2026110100', '2026110101', '2026110102', '2026110103', '2026110104']
        .map(id => ({ id, name: '奶茶热销中', beginTime: 100, endTime: 200 }));
    windows.push({ id: '2026092501', name: '快乐不独享', beginTime: 100, endTime: 200 });
    const directory = buildActivityDirectory(windows, null, null, null, null);
    const milk = directory.find(entry => entry.gameplayKey === 'milk');
    assert.deepEqual(milk.activityIds, ['2026110100', '2026110101', '2026110102', '2026110103']);
    const share = directory.filter(entry => entry.gameplayKey === 'happy');
    assert.equal(share.length, 2);
    for (const id of ['2026110104', '2026092501']) {
        const instance = share.find(entry => entry.instanceId === id);
        assert.equal(instance.name, '快乐不独享');
        assert.deepEqual(instance.activityIds, [id]);
        assert.equal(instance.detailTarget, 'happy');
    }
});

test('the farm directory resolves the sweet potato group to one gameplay and retains its registered period', () => {
    const startTime = YISHU_START_MS / 1000;
    const endTime = YISHU_END_MS / 1000;
    const window = (id, begin, end) => ({ id, beginTime: begin, endTime: end });
    const unrelated = { ...window('2026110100', 100, 200), name: '奶茶热销中' };
    const getDirectory = input => buildActivityDirectory(registerYishuDirectoryWindow(input), null, null, null, null);

    const withLiveWindows = getDirectory([
        unrelated,
        window('2026111707', startTime, endTime),
        window('2026111708', startTime + 60, endTime - 60),
        window('2026111709', startTime, endTime),
    ]);
    assert.ok(withLiveWindows.some(entry => entry.gameplayKey === 'milk'), '奶茶条目仍保留');
    const yishuEntries = withLiveWindows.filter(entry => entry.gameplayKey === 'yishuhuanfu');
    assert.equal(yishuEntries.length, 1, '三个以薯换福窗口应归并为一个玩法条目');
    assert.equal(yishuEntries[0].detailTarget, 'yishuhuanfu');
    assert.equal(yishuEntries[0].name, '以薯换福');
    assert.equal(yishuEntries[0].startTime, startTime + 60);
    assert.equal(yishuEntries[0].endTime, endTime - 60);

    const registered = getDirectory([]).find(entry => entry.gameplayKey === 'yishuhuanfu');
    assert.equal(registered.startTime, startTime);
    assert.equal(registered.endTime, endTime);
    assert.equal(registered.updatedAt, YISHU_UPDATED_AT_SEC);
});

test('场景独有活动补进目录并提取安全规则，但不匹配未接入玩法', () => {
    const baseWindows = [{ id: '2026110100', name: '奶茶热销中', beginTime: 100, endTime: 200 }];
    const entries = [
        { activity: { activity_id: 810, name: '未接入新活动', begin_time: 10, end_time: 50, extra: JSON.stringify({ rules: { paragraphs: ['<p>本期活动说明</p>', 'token=私有信息'] } }) }, secret: '私有信息' },
        { activity: { activity_id: 811, name: '缺少时间' } },
        { activity: { activity_id: 812, name: '无效时间', begin_time: 30, end_time: 20 } },
        { activity: { activity_id: 813, name: '无时间分组' }, children: [{ activity: { activity_id: 814, name: '单独子项', begin_time: 1 } }] },
        { activity: { activity_id: 819, name: '奶茶热销中', begin_time: 100, end_time: 200 }, children: [{ activity: { activity_id: 2026110100, name: '奶茶热销中', begin_time: 100, end_time: 200 } }] },
    ];
    const merged = appendMissingSceneWindows(baseWindows, entries);
    assert.deepEqual(merged.map(row => row.id), ['2026110100', '810', '814']);
    const directory = buildActivityDirectory(withDirectoryDetails(merged, entries), null, null, null, null);
    const added = directory.find(row => row.id === '810');
    assert.equal(added.gameplayKey, null);
    assert.equal(added.startTime, 10);
    assert.equal(added.endTime, 50);
    assert.deepEqual(added.rules.paragraphs, ['本期活动说明']);
    assert.equal(added.rulesSource, 'activity');
    assert.doesNotMatch(JSON.stringify(directory), /私有信息/);
});

test('新手红包只在账号收到活动时展示，组和子活动合并且保留服务端名称', () => {
    const list = windows => buildActivityDirectory(windows, null, null, null, null);
    assert.equal(list([]).some(row => row.name === '新手红包'), false);
    const ids = ['2026123100', '2026123101'];
    const rows = list(ids.map(id => ({ id, beginTime: 100, endTime: 200 })));
    assert.deepEqual(rows.find(row => row.name === '新手红包').activityIds, ids);
    const scene = appendMissingSceneWindows([], [{ activity: { activity_id: ids[1], begin_time: 100, end_time: 200 } }]);
    assert.equal(scene[0].name, '新手红包');
    assert.equal(list([{ ...scene[0], name: '专属红包' }]).find(row => row.id === ids[1]).name, '专属红包');
});
