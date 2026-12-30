import { byDisplay, latestVerifiedProofIds } from './domain/latest-per-display.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { requirePermission, response } from './http.js'
import { config } from './config.js'
import { ApiError, notFound } from './errors.js'
import { getDisplayConnectivity, isVerifiedCurrentPlayback } from './domain/display-health.js'
import { adminRoles } from './domain/admin-auth.js'
import { auditSummaryFields, auditUserName, describeAuditEvents, matchingAuditActions, searchAuditEntities } from './audit-queries.js'
import { redactAuditPayload } from './domain/audit-presentation.js'

/** Removed screens (deleted, or waiting for the player to confirm removal) are not managed anywhere in admin. */
export const listedDisplays = { state: { not: 'DELETED' }, NOT: { state: 'DISABLED', pairingStatus: 'REMOVAL_PENDING' } }
export const connectivityOf = (lastHeartbeatAt: Date | null) => getDisplayConnectivity(lastHeartbeatAt ?? undefined, new Date(), config.heartbeatOnlineSeconds, config.heartbeatDegradedSeconds)

const safe = (data: unknown) => JSON.parse(JSON.stringify(data,(_,v)=>typeof v==='bigint'?v.toString():v))

// AuditLog intentionally has no duplicated category column. Keep the public
// filter taxonomy derived from its existing entityType values so category
// classification cannot drift from the immutable event records.
export const auditEntityTypesByCategory = {
 CAMPAIGNS: ['RadiusBooking', 'SmbApplication', 'Campaign', 'AdSchedule', 'Creative', 'CreativeSubmission', 'PartnerCampaignSubmission'],
 SCREENS: ['Display', 'DisplayCommand', 'DisplaySponsorSlotAuthorization', 'ScreenGroup', 'DisplayZoneConfig', 'NewsAnnouncement'],
 PRICING: ['ForecastSetting', 'OrganizationPricingOverride', 'PricingPlan'],
 HIRING: ['HiringApplication', 'HiringHrGrant', 'HiringJob'],
 PEOPLE: ['DriverAccess', 'PassengerAction', 'BankBeneficiary', 'Driver', 'DriverConsent', 'DriverConsentEvent', 'DriverPermissionGrant', 'KycDocument', 'MobilityIntegration', 'SupportTicket', 'DriverShift', 'FleetRequest', 'Organization'],
 DEVICEOS: ['ApplicationRelease', 'DeploymentCampaign', 'DeploymentTarget', 'DeviceCredential', 'DeviceOsCommand', 'ManagedApplication', 'ManagedDevice'],
 ADMIN: ['PartnerLocationGrant', 'DocumentUploadSession', 'LayoutRevision', 'LayoutTemplate', 'LayoutAssignment', 'User', 'PartnerClientCredential', 'PartnerEventReceipt', 'PartnerOrganization', 'PartnerWebhookDelivery'],
} as const
const categorizedAuditEntityTypes = Object.values(auditEntityTypesByCategory).flat()
const auditCategory = z.enum(['CAMPAIGNS', 'SCREENS', 'PRICING', 'HIRING', 'PEOPLE', 'DEVICEOS', 'ADMIN', 'OTHER'])

export function registerOperations(app: FastifyInstance) {
 app.get('/api/admin/scheduler', async (request,reply) => {
  await requirePermission(request,'operations:write')
  const [screens,groups,routes,depots,vehicles] = await Promise.all([
   prisma.display.findMany({where:listedDisplays,select:{id:true,name:true,state:true,vehicleId:true,pairingStatus:true,lastHeartbeatAt:true,inventoryConfig:{select:{city:true}}},orderBy:{name:'asc'},take:1000}),
   prisma.screenGroup.findMany({include:{members:{where:{display:listedDisplays}}},orderBy:{name:'asc'}}),prisma.route.findMany(),prisma.depot.findMany(),
   prisma.vehicle.findMany({select:{id:true,registrationNumber:true,type:true,city:true,routeId:true,depotId:true}})
  ])
  // Kept as a compatibility data route for screen-group administration. No
  // scheduling rules or date-window campaign data are returned here.
  return reply.send(response(request,safe({schedules:[],campaigns:[],screens:screens.map(screen=>({...screen,connectivity:connectivityOf(screen.lastHeartbeatAt)})),groups,routes,depots,vehicles})))
 })
 // Group membership drives DeviceOS software rollouts only; ad delivery uses direct screen assignments.
 app.post('/api/admin/screen-groups',async(request,reply)=>{
  const actor=await requirePermission(request,'operations:write')
  const input=z.union([
   z.object({id:z.string().uuid(),delete:z.literal(true)}).strict(),
   z.object({id:z.string().uuid().optional(),name:z.string().trim().min(1).max(120),screenIds:z.array(z.string().uuid()).max(1000)}).strict(),
  ]).parse(request.body)
  const result=await prisma.$transaction(async tx=>{
   if('delete' in input){
    // Targets are fixed when a rollout is created, but keep the group while one is still in progress.
    const inUse=await tx.deploymentCampaign.findFirst({where:{targetingMode:'GROUP',state:{in:['ACTIVE','PAUSED']},targetingSpec:{path:['groupId'],equals:input.id},targets:{some:{state:{notIn:['HEALTHY','FAILED','CANCELLED','QUARANTINED']}}}},select:{name:true}})
    if(inUse)throw new ApiError('GROUP_IN_USE',`Software rollout “${inUse.name}” still targets this group. Delete it after the rollout finishes.`,409)
    const removed=await tx.screenGroup.findUnique({where:{id:input.id},include:{members:true}})
    if(!removed)throw notFound('Screen group not found')
    await tx.screenGroup.delete({where:{id:input.id}})
    await tx.auditLog.create({data:{actorId:actor.userId,actorRole:actor.role,action:'SCREEN_GROUP_DELETED',entityType:'ScreenGroup',entityId:input.id,before:{name:removed.name,screenIds:removed.members.map(member=>member.displayId)},requestId:request.id}})
    return {id:input.id}
   }
   const screenIds=[...new Set(input.screenIds)]
   if(await tx.display.count({where:{...listedDisplays,id:{in:screenIds}}})!==screenIds.length)throw new ApiError('SCREEN_UNAVAILABLE','A selected screen was removed. Refresh and choose again.',422)
   const group=input.id ? await tx.screenGroup.update({where:{id:input.id},data:{name:input.name}}) : await tx.screenGroup.create({data:{name:input.name}})
   await tx.screenGroupMember.deleteMany({where:{groupId:group.id}})
   await tx.screenGroupMember.createMany({data:screenIds.map(displayId=>({groupId:group.id,displayId}))})
   await tx.auditLog.create({data:{actorId:actor.userId,actorRole:actor.role,action:'SCREEN_GROUP_UPDATED',entityType:'ScreenGroup',entityId:group.id,after:input,requestId:request.id}})
   return group
  });return reply.send(response(request,result))
 })
 app.get('/api/admin/overview',async(request,reply)=>{
  await requirePermission(request,'admin:read')
  const now=new Date(); const india=new Date(now.getTime()+330*60000); const today=new Date(india.toISOString().slice(0,10)+'T00:00:00+05:30')
  const [screens,active,legacyScheduled,pending,creatives,plays,failedCommands]=await Promise.all([
   prisma.display.findMany({where:{state:{notIn:['DELETED','DISABLED']}},select:{id:true,lastHeartbeatAt:true,currentPlaybackState:true,currentCampaignId:true,currentCreativeId:true,currentPlaybackStartedAt:true}}),prisma.campaign.count({where:{status:'ACTIVE'}}),prisma.campaign.count({where:{status:'SCHEDULED'}}),prisma.campaign.count({where:{status:{in:['PENDING_REVIEW','CAMPAIGN_PENDING_REVIEW']}}}),prisma.creative.count({where:{status:'PENDING_REVIEW'}}),prisma.proofOfPlay.count({where:{playbackStartedAt:{gte:today},playbackCompleted:true,status:'VALID'}}),prisma.displayCommand.count({where:{commandType:{in:['SYNC_MANIFEST','REFRESH_MANIFEST']},status:'FAILED'}})
  ])
  const proofs=byDisplay(await prisma.proofOfPlay.findMany({where:{id:{in:await latestVerifiedProofIds(prisma,screens.map(s=>s.id))}},select:{displayId:true,campaignId:true,creativeId:true,playbackStartedAt:true,playbackCompleted:true,status:true}}))
  const online=screens.filter(s=>getDisplayConnectivity(s.lastHeartbeatAt??undefined,now,config.heartbeatOnlineSeconds,config.heartbeatDegradedSeconds)==='ONLINE')
  const playing=online.filter(s=>isVerifiedCurrentPlayback({lastHeartbeatAt:s.lastHeartbeatAt,currentCampaignId:s.currentCampaignId,currentCreativeId:s.currentCreativeId,currentPlaybackStartedAt:s.currentPlaybackStartedAt,currentPlaybackState:s.currentPlaybackState,proof:proofs.get(s.id)?.[0]},now,config.heartbeatOnlineSeconds*1000)).length
  return reply.send(response(request,{total:screens.length,online:online.length,offline:screens.length-online.length,playing,idle:online.filter(s=>['IDLE','READY'].includes(s.currentPlaybackState??'')).length,errors:screens.filter(s=>['ERROR','FAILED'].includes(s.currentPlaybackState??'')).length,activeCampaigns:active,legacyScheduledCampaigns:legacyScheduled,pendingCampaigns:pending,pendingCreatives:creatives,playsToday:plays,manifestFailures:failedCommands}))
 })
 app.get('/api/admin/audit-log',async(request,reply)=>{
  await requirePermission(request,'operations:write')
  const q=z.object({
   skip:z.coerce.number().int().min(0).max(100000).default(0),
   category:auditCategory.optional(),
   from:z.string().datetime({offset:true}).optional(),
   to:z.string().datetime({offset:true}).optional(),
   actorId:z.string().uuid().optional(),
   search:z.string().trim().max(80).optional(),
   entityId:z.string().trim().min(1).max(128).optional(),
  }).superRefine((value,context)=>{
   if(value.from&&value.to&&new Date(value.from)>new Date(value.to)) context.addIssue({code:'custom',path:['to'],message:'End date must be after start date.'})
  }).parse(request.query)
  const entityTypeFilter=q.category==='OTHER'
   ? {notIn:[...categorizedAuditEntityTypes]}
   : q.category ? {in:[...auditEntityTypesByCategory[q.category]]}
   : undefined
  const createdAt=q.from||q.to?{...(q.from?{gte:new Date(q.from)}:{}),...(q.to?{lte:new Date(q.to)}:{})}:undefined
  const where={
   ...(q.entityId?{entityId:q.entityId}:{}),
   ...(q.actorId?{actorId:q.actorId}:{}),
   ...(entityTypeFilter?{entityType:entityTypeFilter}:{}),
   ...(createdAt?{createdAt}:{}),
   ...(q.search?{action:{in:await matchingAuditActions(q.search)}}:{}),
  }
  const rows=await prisma.auditLog.findMany({where,select:auditSummaryFields,orderBy:[{createdAt:'desc'},{id:'desc'}],take:50,skip:q.skip})
  return reply.send(response(request,await describeAuditEvents(rows)))
 })
 app.get('/api/admin/audit-log/options',async(request,reply)=>{
  await requirePermission(request,'operations:write')
  const {entity}=z.object({entity:z.string().trim().max(80).optional()}).parse(request.query)
  // Probe the audit index per staff member instead of listing every actor who ever wrote an event.
  const users=await prisma.user.findMany({where:{auditLogs:{some:{}},role:{in:[...adminRoles,'HR']}},select:{id:true,name:true,email:true,role:true},orderBy:{name:'asc'},take:200})
  const actors=users.flatMap(user=>{const name=auditUserName(user);return name?[{id:user.id,name,role:user.role}]:[]})
  return reply.send(response(request,{actors,entities:entity&&entity.length>=2?await searchAuditEntities(entity):[]}))
 })
 app.get('/api/admin/audit-log/:id',async(request,reply)=>{
  await requirePermission(request,'operations:write')
  const {id}=z.object({id:z.string().uuid()}).parse(request.params)
  const row=await prisma.auditLog.findUnique({where:{id},select:{...auditSummaryFields,before:true,after:true}})
  if(!row) throw notFound('Audit event not found')
  const {before,after,...summary}=row
  const [event]=await describeAuditEvents([summary])
  return reply.send(response(request,{...event,before:redactAuditPayload(before),after:redactAuditPayload(after)}))
 })
}
