export const CLOSE_HELP_HARVEST_KEY = 'friend_close_help_harvest'
export const CLOSE_HELP_PLANT_KEY = 'friend_close_help_plant'
export const CLOSE_HELP_MIN_RELATION_LEVEL = 4

export type CloseHelpKind = 'helpHarvest' | 'helpPlant'

export interface CloseHelpAutomationConfig {
  friend_close_help_harvest?: boolean
  friend_close_help_plant?: boolean
  [key: string]: unknown
}

export function getCloseFriendLevel(friend: any): number {
  const raw = friend?.closeFriendLevel ?? friend?.closeFriend?.relationLevel ?? 0
  const level = Number(raw)
  if (!Number.isFinite(level) || level <= 0)
    return 0
  return Math.trunc(level)
}

export function closeFriendTitle(friend: any): string {
  const level = getCloseFriendLevel(friend)
  const relation = String(friend?.closeFriendTypeName || friend?.closeFriend?.relationTypeName || '').trim()
  const remark = String(friend?.closeFriendRemark || friend?.closeFriend?.remark || '').trim()
  return `密友${relation ? `（${remark || relation}）` : ''} ${level} 级`
}

export function closeFriendHelpDisabled(friend: any, kind: CloseHelpKind): boolean {
  if (getCloseFriendLevel(friend) < CLOSE_HELP_MIN_RELATION_LEVEL)
    return true
  const setting = friend?.closeFriendPrivilegeSetting || friend?.closeFriend?.privilegeSetting
  if (kind === 'helpHarvest') {
    if (setting?.disableHelpHarvest === true)
      return true
    return friend?.closeFriendCanHelpHarvest === false
  }
  if (setting?.disableHelpPlant === true)
    return true
  return friend?.closeFriendCanHelpPlant === false
}

export function closeFriendHelpDisabledTitle(friend: any, kind: CloseHelpKind): string {
  if (getCloseFriendLevel(friend) < CLOSE_HELP_MIN_RELATION_LEVEL)
    return '密友关系等级未达 4 级'
  if (closeFriendHelpDisabled(friend, kind))
    return `对方已关闭${kind === 'helpHarvest' ? '帮收' : '帮种'}权限`
  return ''
}
