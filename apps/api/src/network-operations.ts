import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { prisma } from './prisma.js'
import { requirePermission, response } from './http.js'
import { revokeDriverAccess } from './assignments.js'
import { ApiError, notFound } from './errors.js'
import { connectivityOf, listedDisplays } from './operations.js'
export function registerNetworkOperations(app:FastifyInstance){
 app.get('/api/admin/network',async(request,reply)=>{
  await requirePermission(request,'operations:write')
  const [depots,routes,vehicles,drivers,screens,fleetOrganizations,accesses,shifts]=await Promise.all([
   prisma.depot.findMany({orderBy:{name:'asc'}}),prisma.route.findMany({orderBy:{name:'asc'}}),
   prisma.vehicle.findMany({select:{id:true,registrationNumber:true,type:true,city:true,area:true,depotId:true,routeId:true,driverId:true,status:true,fleetOrganizationId:true},orderBy:{registrationNumber:'asc'}}),
   prisma.driver.findMany({select:{id:true,onboardingStatus:true,user:{select:{name:true}}}}),
   prisma.display.findMany({where:listedDisplays,select:{id:true,name:true,vehicleId:true,state:true,tags:true,pairingStatus:true,lastHeartbeatAt:true},orderBy:{name:'asc'}}),
   prisma.organization.findMany({where:{type:'FLEET',verificationStatus:'VERIFIED'},select:{id:true,name:true},orderBy:{name:'asc'}}),
   prisma.driverAccess.findMany({where:{revokedAt:null},select:{driverId:true,vehicleId:true,displayId:true}}),
   prisma.driverShift.findMany({where:{endedAt:null},select:{driverId:true,vehicleId:true,displayId:true,startedAt:true}}),
  ])
  return reply.send(response(request,{depots,routes,vehicles,drivers,screens:screens.map(screen=>({...screen,connectivity:connectivityOf(screen.lastHeartbeatAt)})),fleetOrganizations,accesses,shifts}))
 })
 app.post('/api/admin/network',async(request,reply)=>{
  const actor=await requirePermission(request,'operations:write')
  const input=z.discriminatedUnion('kind',[
   z.object({kind:z.literal('depot'),id:z.string().uuid().optional(),name:z.string().trim().min(1).max(120),city:z.string().trim().min(1).max(120)}),
   z.object({kind:z.literal('route'),id:z.string().uuid().optional(),name:z.string().trim().min(1).max(120),city:z.string().trim().min(1).max(120),depotId:z.string().uuid().nullable().optional()}),
   z.object({kind:z.literal('vehicle'),id:z.string().uuid().optional(),registrationNumber:z.string().trim().min(1).max(40),driverId:z.string().uuid(),type:z.enum(['AUTO','CAB','BUS']),city:z.string().max(120),area:z.string().max(120).optional(),routeId:z.string().uuid().nullable().optional(),depotId:z.string().uuid().nullable().optional(),fleetOrganizationId:z.string().uuid().nullable().optional()}),
   z.object({kind:z.literal('screen'),id:z.string().uuid(),vehicleId:z.string().uuid().nullable(),state:z.enum(['READY','MAINTENANCE','BLOCKED','DISABLED']).optional(),tags:z.array(z.string().trim().min(1).max(60)).max(30)})
  ]).parse(request.body)
  const result=await prisma.$transaction(async tx=>{
   let row:unknown
   if(input.kind==='depot'){const data={name:input.name,city:input.city};row=input.id?await tx.depot.update({where:{id:input.id},data}):await tx.depot.create({data})}
   else if(input.kind==='route'){const data={name:input.name,city:input.city,depotId:input.depotId};row=input.id?await tx.route.update({where:{id:input.id},data}):await tx.route.create({data})}
   else if(input.kind==='vehicle'){if(input.fleetOrganizationId){const fleet=await tx.organization.findFirst({where:{id:input.fleetOrganizationId,type:'FLEET',verificationStatus:'VERIFIED'},select:{id:true}});if(!fleet)throw new ApiError('FLEET_NOT_VERIFIED','Only a verified fleet organization can be assigned vehicles',422)}const data={registrationNumber:input.registrationNumber,driverId:input.driverId,type:input.type,city:input.city,area:input.area,routeId:input.routeId,depotId:input.depotId,fleetOrganizationId:input.fleetOrganizationId};let unlink:{rcDocumentId?:null;status?:'PENDING'}={};if(input.id){const before=await tx.vehicle.findUnique({where:{id:input.id},select:{driverId:true,registrationNumber:true,type:true,rcDocumentId:true}});unlink=before?.rcDocumentId&&(before.driverId!==input.driverId||before.registrationNumber!==input.registrationNumber||before.type!==input.type)?{rcDocumentId:null,status:'PENDING' as const}:{};if(before&&(before.registrationNumber!==input.registrationNumber||before.type!==input.type)){if(!['ADMIN','SUPER_ADMIN'].includes(actor.role))throw new ApiError('APPROVAL_REQUIRED','Only an administrator can change the registration or type of an existing vehicle',403);await tx.auditLog.create({data:{actorId:actor.userId,actorRole:actor.role,action:'VEHICLE_IDENTITY_CHANGED',entityType:'Vehicle',entityId:input.id,before:{registrationNumber:before.registrationNumber,type:before.type},after:{registrationNumber:input.registrationNumber,type:input.type},requestId:request.id}})}if(before&&before.driverId!==input.driverId){if(!['ADMIN','SUPER_ADMIN'].includes(actor.role))throw new ApiError('APPROVAL_REQUIRED','Only an administrator can move a vehicle to another driver',403);await revokeDriverAccess(tx,{vehicleId:input.id},actor,request.id)}}row=input.id?await tx.vehicle.update({where:{id:input.id},data:{...data,...unlink}}):await tx.vehicle.create({data:{...data,manufacturer:'Unspecified',model:'Unspecified',status:['ADMIN','SUPER_ADMIN'].includes(actor.role)?'ACTIVE':'PENDING'}})}
   else {const before=await tx.display.findFirst({where:{...listedDisplays,id:input.id},select:{vehicleId:true}});if(!before)throw notFound('Screen not found');if(before.vehicleId!==input.vehicleId)await revokeDriverAccess(tx,{displayId:input.id},actor,request.id);row=await tx.display.update({where:{id:input.id},data:{vehicleId:input.vehicleId,state:input.state,tags:input.tags}});await tx.displayCommand.create({data:{displayId:input.id,commandType:'REFRESH_MANIFEST',expiresAt:null}})}
   const record=row as {id:string};await tx.auditLog.create({data:{actorId:actor.userId,actorRole:actor.role,action:'NETWORK_CONFIGURATION_UPDATED',entityType:input.kind,entityId:record.id,after:input,requestId:request.id}})
   return record
  });return reply.send(response(request,{id:result.id}))
 })
}
