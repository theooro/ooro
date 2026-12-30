import type { PrismaClient } from '@prisma/client'
import { UNASSIGNABLE_DISPLAY_STATES } from './campaign-publish.js'
import { getDisplayConnectivity } from './display-health.js'

/**
 * What an advertiser may know about the vehicles booked for one campaign: which vehicle,
 * whether it is delivering, and how often it has played. Never screen names (free text),
 * drivers or positions. The caller must already have checked the campaign belongs to them.
 */
export async function campaignFleet(db: PrismaClient, campaignId: string, now = new Date()) {
  const [assignments, plays] = await Promise.all([
    db.displayCampaignAssignment.findMany({ where: { campaignId, active: true }, select: { display: { select: { id: true, state: true, lastHeartbeatAt: true, currentCampaignId: true, vehicle: { select: { registrationNumber: true } } } } } }),
    db.proofOfPlay.groupBy({ by: ['displayId'], where: { campaignId, status: 'VALID' }, _count: { _all: true }, _max: { playbackStartedAt: true } }),
  ])
  const byDisplay = new Map(plays.map(item => [item.displayId, item]))
  const screens = assignments.map(({ display }) => {
    const connected = getDisplayConnectivity(display.lastHeartbeatAt ?? undefined, now) === 'ONLINE'
    const state = UNASSIGNABLE_DISPLAY_STATES.includes(display.state) ? 'UNAVAILABLE' : !connected ? 'OFFLINE' : display.currentCampaignId === campaignId ? 'PLAYING' : 'ONLINE'
    return { reference: display.id.slice(0, 8), vehicle: display.vehicle?.registrationNumber ?? null, state, validPlays: byDisplay.get(display.id)?._count._all ?? 0, lastPlayedAt: byDisplay.get(display.id)?._max.playbackStartedAt ?? null }
  }).sort((a, b) => (a.vehicle ?? a.reference).localeCompare(b.vehicle ?? b.reference))
  const count = (state: string) => screens.filter(item => item.state === state).length
  return { booked: screens.length, playing: count('PLAYING'), offline: count('OFFLINE'), unavailable: count('UNAVAILABLE'), screens }
}
