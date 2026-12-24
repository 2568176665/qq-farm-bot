export {};
/**
 * 留言板资料（MsgBoardService）只读封装。
 * 2026-12-24 抓包只覆盖 GetMsgBoardProfile，没有发留言/删留言协议。
 */

const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toLong, toNum } = require('../utils/utils');

async function getMsgBoardProfile(gid: number | string): Promise<any> {
    const targetGid: number = toNum(gid);
    if (!targetGid) throw new Error('无效的 GID');
    const body: Uint8Array = types.GetMsgBoardProfileRequest.encode(types.GetMsgBoardProfileRequest.create({
        gid: toLong(targetGid),
    })).finish();
    const { body: replyBody } = await sendMsgAsync('gamepb.msgboardpb.MsgBoardService', 'GetMsgBoardProfile', body);
    return types.GetMsgBoardProfileReply.decode(replyBody);
}

module.exports = {
    getMsgBoardProfile,
};
