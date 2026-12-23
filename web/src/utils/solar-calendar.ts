// 服务端可能还没把进行中的节令归属到任何季度，这类事件不能随季度过滤被隐藏。
export function filterSolarEvents(events: any[], currentSeason: any, seasons: any[]): any[] {
  const list = events || []
  if (!currentSeason)
    return list
  const assigned = new Set<number>((seasons || []).flatMap((entry: any) => entry.eventIds || []))
  return list.filter((v: any) => (currentSeason.eventIds || []).includes(v.id) || !assigned.has(v.id))
}
