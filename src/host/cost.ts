import type {SessionCostRead, SessionCostUsage} from '../shared/types'

export interface CostSource {
  read(usage: SessionCostUsage | null | undefined): SessionCostRead | undefined
  usd(usage: SessionCostUsage | null | undefined): number | null
  complete(usage: SessionCostUsage | null | undefined): boolean
  ready(): boolean
  version?(): number
}

export function createCostSource(): CostSource {
  return {
    ready(): boolean {
      return true
    },
    read(usage: SessionCostUsage | null | undefined): SessionCostRead | undefined {
      if (usage === null || usage === undefined) return undefined
      return {usd: null, ready: true}
    },
    usd(): number | null {
      return null
    },
    complete(): boolean {
      return false
    },
  }
}

interface Costed {
  cost?: SessionCostUsage
}

export function withCost<T extends object>(cost: CostSource | undefined, value: T): T & {costRead?: SessionCostRead} {
  if (cost === undefined) return value
  const read = cost.read((value as Costed).cost)
  return read === undefined ? value : {...value, costRead: read}
}

export function withDetailCost<T extends object>(cost: CostSource | undefined, detail: T): T & {head?: Costed & {costRead?: SessionCostRead}} {
  const head = (detail as {head?: Costed}).head
  if (cost === undefined || head === undefined) return detail
  return {...detail, head: withCost(cost, head)}
}
