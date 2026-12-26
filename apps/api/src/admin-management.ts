import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { prisma } from './prisma.js'
import { requireOwner, requirePermission, response } from './http.js'
import { findAccountConflicts, isPrimaryOwner, summaryFields, type AccountSummary } from './domain/account-owner.js'
import { revokeDriverAccess } from './assignments.js'
import { adminRoles } from './domain/admin-auth.js'
import { normalizeIndianPhone } from './domain/phone.js'
import { config } from './config.js'
import { ApiError } from './errors.js'
import { createPasswordToken, issuePasswordReset, markAdminLoginFailure, hashPassword, normalizeAdminEmail, passwordTokenHash, validateAdminPassword, verifyPassword } from './domain/admin-password-auth.js'
import { sendAdminInvitationEmail } from './domain/transactional-email.js'

const manageableRoles = ['ADMIN','SUPER_ADMIN','OPERATIONS','FINANCE','SUPPORT'] as const
const roleSchema = z.enum(manageableRoles)
// Lower-cased because Postgres matches any case, while the owner and self checks compare strings.
const uuid = z.string().uuid().transform((value) => value.toLowerCase())
const emailSchema = z.email().max(254).transform(normalizeAdminEmail)
const forbiddenAdmin = () => new ApiError('ADMIN_MANAGEMENT_FORBIDDEN', 'Administrator management not allowed', 403)
const conflict = (message: string) => new ApiError('ADMIN_MANAGEMENT_CONFLICT', message, 409)
const invitationExpired = () => new ApiError('INVALID_ADMIN_INVITATION','Invitation is invalid or expired',400)
const userFields = { id:true, name:true, email:true, phone:true, role:true, accountStatus:true, deactivatedAt:true, deletedAt:true, passwordChangedAt:true, lockedUntil:true, createdAt:true, updatedAt:true } as const

async function acceptedInvitationReplay(token: string, phone: string, password: string) {
  const invite = await prisma.adminInvitation.findUnique({where:{tokenHash:passwordTokenHash(token)}})
  if (!invite || !invite.acceptedAt || invite.revokedAt || !adminRoles.includes(invite.role)) return null
  const user = await prisma.user.findUnique({where:{email:invite.email},select:{id:true,phone:true,passwordHash:true,role:true,accountStatus:true}})
  if (!user || normalizeIndianPhone(user.phone ?? '') !== phone || user.role !== invite.role || user.accountStatus !== 'ACTIVE' || !await verifyPassword(user.passwordHash,password)) return null
  return prisma.user.findUnique({where:{id:user.id},select:userFields})
}

async function audit(tx: Prisma.TransactionClient, actor: {userId:string;role:string}, action: string, targetId: string, details?: Record<string,string>) {
  await tx.auditLog.create({ data: { actorId:actor.userId, actorRole:actor.role, action, entityType:'User', entityId:targetId, after:details ?? {} } })
}

const reasonSchema = z.string().trim().min(3).max(500)
const inviteConflict = () => conflict('Email or phone already belongs to an account. Ask the account owner to resolve it.')
const isOwnerSession = (auth: { userId: string; role: string }) => auth.role === 'SUPER_ADMIN' && isPrimaryOwner(auth.userId)

function sendConflict(request: FastifyRequest, reply: FastifyReply, conflicts: AccountSummary[]) {
  return reply.code(409).send({ data: null, error: { code: 'ACCOUNT_CONFLICT', message: 'Email or phone already belongs to an account.', conflicts }, requestId: request.id })
}

type Change = Record<string, Prisma.InputJsonValue | null>
async function recordChange(tx: Prisma.TransactionClient, request: FastifyRequest, actor: { userId: string; role: string }, action: string, targetId: string, reason: string, before: Change, after: Change) {
  await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action, entityType: 'User', entityId: targetId, before: before as Prisma.InputJsonObject, after: { ...after, reason } as Prisma.InputJsonObject, requestId: request.id } })
}

const revokeSessions = (tx: Prisma.TransactionClient, userId: string) =>
  tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } })
const clearedPasswordLinks = { passwordSetupTokenHash: null, passwordSetupTokenExpiresAt: null, passwordResetTokenHash: null, passwordResetTokenExpiresAt: null }

/** Unused invitations must not survive a change they could undo when accepted. */
const revokeInvitations = (tx: Prisma.TransactionClient, userId: string, emails: (string | null | undefined)[] = []) =>
  tx.adminInvitation.updateMany({ where: { acceptedAt: null, revokedAt: null, OR: [{ targetUserId: userId }, { email: { in: emails.filter((v): v is string => Boolean(v)).map((v) => v.toLowerCase()) } }] }, data: { revokedAt: new Date() } })

/** Backstop behind the owner protections: no change may leave OORO without an active Super Admin. */
async function keepASuperAdmin(tx: Prisma.TransactionClient, before: { role: string; accountStatus: string }) {
  if (before.role !== 'SUPER_ADMIN' || before.accountStatus !== 'ACTIVE') return
  if (!await tx.user.count({ where: { role: 'SUPER_ADMIN', accountStatus: 'ACTIVE' } })) throw conflict('Cannot disable or demote the last active Super Admin')
}

/**
 * Serialises account changes: duplicate email or number claims, roles and the Super Admin
 * count. Take it before touching any account or invitation row, so writers cannot deadlock.
 */
const lockAccounts = (tx: Prisma.TransactionClient) => tx.$queryRaw`SELECT 1 AS acquired FROM pg_advisory_xact_lock(847293051)`

/** Loads and row-locks an account about to change. */
async function lockTarget(tx: Prisma.TransactionClient, id: string) {
  await lockAccounts(tx)
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id}::uuid FOR UPDATE`
  const target = await tx.user.findUnique({ where: { id }, include: { driver: { select: { id: true } } } })
  if (!target) throw new ApiError('ADMIN_USER_NOT_FOUND', 'Account not found', 404)
  return target
}

/** Deactivation and soft deletion close every way in while keeping all records. */
async function closeAccount(request: FastifyRequest, actor: { userId: string; role: string }, id: string, reason: string, mode: 'DEACTIVATED' | 'DELETED') {
  if (isPrimaryOwner(id)) throw new ApiError('OWNER_PROTECTED', 'The primary owner account cannot be deactivated or deleted.', 409)
  return prisma.$transaction(async (tx) => {
    const target = await lockTarget(tx, id)
    if (target.deletedAt || (mode === 'DEACTIVATED' && target.deactivatedAt)) throw conflict(`Account is already ${target.deletedAt ? 'deleted' : 'deactivated'}`)
    const now = new Date()
    const changed = await tx.user.update({ where: { id }, data: {
      accountStatus: mode,
      deactivatedAt: target.deactivatedAt ?? now,
      deletedAt: mode === 'DELETED' ? now : null,
      statusBeforeDeactivation: target.statusBeforeDeactivation ?? target.accountStatus,
      ...clearedPasswordLinks,
    }, select: userFields })
    await keepASuperAdmin(tx, target)
    await revokeSessions(tx, id)
    await tx.adminMfaChallenge.deleteMany({ where: { userId: id } })
    await revokeInvitations(tx, id, [target.email])
    if (target.driver) await revokeDriverAccess(tx, { driverId: target.driver.id }, actor, request.id)
    await recordChange(tx, request, actor, mode === 'DELETED' ? 'ACCOUNT_DELETED' : 'ACCOUNT_DEACTIVATED', id, reason, { accountStatus: target.accountStatus }, { accountStatus: mode })
    return changed
  })
}

/** Records that make permanent deletion unsafe. Any non-zero count blocks it. */
async function dependencies(tx: Prisma.TransactionClient, id: string) {
  const [driverProfile, auditEntries, invitationsSent, hrGrants, fleetActions, organizations] = await Promise.all([
    tx.driver.count({ where: { userId: id } }),
    tx.auditLog.count({ where: { actorId: id } }),
    tx.adminInvitation.count({ where: { createdById: id } }),
    tx.hiringHrGrant.count({ where: { OR: [{ userId: id }, { grantedById: id }] } }),
    tx.fleetRequestHistory.count({ where: { actorUserId: id } }),
    tx.organizationMember.count({ where: { userId: id } }),
  ])
  return { driverProfile, auditEntries, invitationsSent, hrGrants, fleetActions, organizations }
}

export function registerAdminManagement(app: FastifyInstance) {
  app.get('/api/admin/hiring/hr-access', async (request, reply) => {
    await requirePermission(request, 'admin-users:manage')
    const grants = await prisma.hiringHrGrant.findMany({ where: { revokedAt: null }, select: { id: true, userId: true, createdAt: true, user: { select: { name: true, email: true, accountStatus: true } } }, orderBy: { createdAt: 'desc' } })
    return reply.send(response(request, { grants }))
  })

  app.post('/api/admin/hiring/hr-access/:userId', async (request, reply) => {
    const actor = await requireOwner(request)
    const userId = uuid.parse((request.params as { userId: string }).userId)
    const grant = await prisma.$transaction(async (tx) => {
      await lockAccounts(tx)
      const target = await tx.user.findUnique({ where: { id: userId }, select: { id: true, role: true, accountStatus: true, email: true, passwordHash: true } })
      if (!target || !adminRoles.includes(target.role)) throw new ApiError('HIRING_USER_NOT_ELIGIBLE', 'Choose an existing active administrator account for HR access.', 422)
      if (target.accountStatus !== 'ACTIVE' || target.role === 'SUPER_ADMIN' || userId === actor.userId || !target.email || !target.passwordHash) throw new ApiError('HIRING_USER_NOT_ELIGIBLE', 'This account must be active, have an email and password, and cannot be a Super Admin or the acting user.', 422)
      const active = await tx.hiringHrGrant.findFirst({ where: { userId, revokedAt: null }, select: { id: true } })
      if (active) throw conflict('This account already has HR access.')
      const existing = await tx.hiringHrGrant.findUnique({ where: { userId } })
      const created = existing
        ? await tx.hiringHrGrant.update({ where: { id: existing.id }, data: { previousRole: target.role, grantedById: actor.userId, revokedAt: null, createdAt: new Date() } })
        : await tx.hiringHrGrant.create({ data: { userId, previousRole: target.role, grantedById: actor.userId } })
      await tx.user.update({ where: { id: userId }, data: { role: 'HR' } })
      await revokeInvitations(tx, userId, [target.email])
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } })
      await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'HIRING_HR_ACCESS_GRANTED', entityType: 'HiringHrGrant', entityId: created.id, after: { role: 'HR' }, requestId: request.id } })
      return { id: created.id, userId, createdAt: created.createdAt }
    })
    return reply.code(201).send(response(request, { grant }))
  })

  app.delete('/api/admin/hiring/hr-access/:userId', async (request, reply) => {
    const actor = await requireOwner(request)
    const userId = uuid.parse((request.params as { userId: string }).userId)
    const revoked = await prisma.$transaction(async (tx) => {
      await lockAccounts(tx)
      const grant = await tx.hiringHrGrant.findFirst({ where: { userId, revokedAt: null } })
      if (!grant) throw new ApiError('HIRING_HR_GRANT_NOT_FOUND', 'Active HR grant not found.', 404)
      const target = await tx.user.findUnique({ where: { id: userId }, select: { role: true } })
      if (!target || target.role !== 'HR') throw conflict('Account role changed; resolve the account before revoking this grant.')
      const now = new Date()
      await tx.hiringHrGrant.update({ where: { id: grant.id }, data: { revokedAt: now } })
      await tx.user.update({ where: { id: userId }, data: { role: grant.previousRole } })
      await revokeInvitations(tx, userId)
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } })
      await tx.auditLog.create({ data: { actorId: actor.userId, actorRole: actor.role, action: 'HIRING_HR_ACCESS_REVOKED', entityType: 'HiringHrGrant', entityId: grant.id, before: { role: 'HR' }, after: { role: grant.previousRole }, requestId: request.id } })
      return { revoked: true }
    })
    return reply.send(response(request, revoked))
  })

  app.get('/api/admin/users', async (request, reply) => {
    const auth = await requirePermission(request,'admin-users:manage')
    const isOwner = isOwnerSession(auth)
    const q=z.object({skip:z.coerce.number().int().min(0).max(100000).default(0),take:z.coerce.number().int().min(1).max(100).default(25),search:z.string().trim().max(120).optional(),scope:z.enum(['all','admins']).default('all')}).parse(request.query)
    // The owner manages every registered account; others only see the admin team.
    const where: Prisma.UserWhereInput = isOwner && q.scope==='all'
      ? (q.search ? { OR: ['name','email','phone'].map((field) => ({ [field]: { contains: q.search, mode: 'insensitive' } })) } : {})
      : { role: { in: adminRoles }, deletedAt: null }
    const [users,total]=await Promise.all([
      prisma.user.findMany({where,select:userFields,orderBy:{createdAt:'desc'},skip:q.skip,take:q.take}),
      prisma.user.count({where}),
    ])
    return reply.send(response(request,{users:users.map(user=>({...user,isPrimaryOwner:isPrimaryOwner(user.id)})),total,skip:q.skip,take:q.take,viewer:{isOwner}}))
  })

  app.get('/api/admin/users/:id', async (request, reply) => {
    await requireOwner(request)
    const id=uuid.parse((request.params as {id:string}).id)
    const user=await prisma.user.findUnique({where:{id},select:{...userFields,emailVerifiedAt:true,phoneVerifiedAt:true,driver:{select:{id:true,onboardingStatus:true}},authIdentities:{select:{provider:true}}}})
    if(!user) throw new ApiError('ADMIN_USER_NOT_FOUND','Account not found',404)
    const [activeSessions,linked,history]=await Promise.all([
      prisma.session.count({where:{userId:id,revokedAt:null,expiresAt:{gt:new Date()}}}),
      dependencies(prisma,id),
      prisma.auditLog.findMany({where:{entityType:'User',entityId:id},orderBy:{createdAt:'desc'},take:20,select:{id:true,action:true,createdAt:true,actorId:true,before:true,after:true}}),
    ])
    reply.header('Cache-Control','no-store')
    return reply.send(response(request,{user:{...user,isPrimaryOwner:isPrimaryOwner(id)},activeSessions,dependencies:linked,history}))
  })

  app.get('/api/admin/users/invitations',async(request,reply)=>{
    const auth=await requirePermission(request,'admin-users:manage')
    const q=z.object({skip:z.coerce.number().int().min(0).max(100000).default(0),take:z.coerce.number().int().min(1).max(100).default(25)}).parse(request.query)
    const now=new Date()
    const [items,total,pendingTotal]=await Promise.all([prisma.adminInvitation.findMany({
      orderBy:{createdAt:'desc'},skip:q.skip,take:q.take,
      select:{id:true,email:true,name:true,role:true,expiresAt:true,acceptedAt:true,revokedAt:true,createdAt:true,createdById:true,targetUserId:true,conflictUserId:true},
    }),prisma.adminInvitation.count(),prisma.adminInvitation.count({where:{acceptedAt:null,revokedAt:null,expiresAt:{gt:now}}})])
    const owner=isOwnerSession(auth)
    const visible=await Promise.all(items.map(async ({targetUserId,conflictUserId,...item})=>{
      if(!owner) return item
      let conflicts: AccountSummary[]=[]
      if(!item.acceptedAt && !item.revokedAt) {
        conflicts=await findAccountConflicts(prisma,{email:item.email,excludeId:targetUserId??undefined})
        if(conflictUserId && !conflicts.some(c=>c.id===conflictUserId)) {
          const blocker=await prisma.user.findUnique({where:{id:conflictUserId},select:summaryFields})
          if(blocker) conflicts.push(blocker)
        }
      }
      return {...item,targetUserId,conflicts}
    }))
    return reply.send(response(request,{items:visible,total,pendingTotal,skip:q.skip,take:q.take}))
  })

  app.post('/api/admin/users/invitations',async(request,reply)=>{
    const actor=await requirePermission(request,'admin-users:manage')
    const input=z.object({name:z.string().trim().min(1).max(120),email:emailSchema,role:roleSchema,existingUserId:uuid.optional()}).strict().parse(request.body)
    if(input.existingUserId) {
      // Giving an existing account a role is an account edit, so only the owner may.
      if(!isOwnerSession(actor)) await requireOwner(request)
      const target=await prisma.user.findUnique({where:{id:input.existingUserId},include:{driver:{select:{id:true}}}})
      if(!target || isPrimaryOwner(target.id) || target.deactivatedAt || target.accountStatus==='SUSPENDED' || target.email?.trim().toLowerCase()!==input.email) throw conflict('That account cannot be invited. It must be open and use this email address.')
      if(target.driver || target.role==='HR') throw conflict('Driver and HR accounts cannot be turned into administrator accounts. Invite a different email address.')
    } else {
      const conflicts=await findAccountConflicts(prisma,{email:input.email})
      if(conflicts.length) {
        if(isOwnerSession(actor)) return sendConflict(request,reply,conflicts)
        throw conflict('A user already exists for this email')
      }
    }
    const recent=await prisma.adminInvitation.count({where:{email:input.email,createdAt:{gte:new Date(Date.now()-3600000)}}})
    if(recent>=3) throw new ApiError('ADMIN_INVITE_RATE_LIMIT','Too many invitations for this address',429)
    const token=createPasswordToken()
    const expiresAt=new Date(Date.now()+48*60*60*1000)
    const invite=await prisma.$transaction(async tx=>{
      await tx.adminInvitation.updateMany({where:{email:input.email,acceptedAt:null,revokedAt:null},data:{revokedAt:new Date()}})
      const result=await tx.adminInvitation.create({data:{email:input.email,name:input.name,role:input.role,tokenHash:passwordTokenHash(token),expiresAt,createdById:actor.userId,targetUserId:input.existingUserId}})
      await audit(tx,actor,'ADMIN_INVITED',result.id,{role:input.role})
      return result
    })
    try {
      await sendAdminInvitationEmail(input.email,input.name,`${config.adminWebBaseUrl}/admin/accept-invite?token=${encodeURIComponent(token)}`)
    } catch {
      // Never leave an accepted-capable invitation after the provider rejected delivery.
      await prisma.$transaction(async tx => {
        const revoked = await tx.adminInvitation.updateMany({
          where: { id: invite.id, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() },
        })
        if (revoked.count) await audit(tx,actor,'ADMIN_INVITATION_DELIVERY_FAILED',invite.id)
      })
      throw new ApiError('ADMIN_INVITATION_DELIVERY_FAILED','Unable to send invitation; please retry',502)
    }
    return reply.code(201).send(response(request,{id:invite.id,email:input.email,role:input.role,expiresAt}))
  })

  app.post('/api/admin/users/invitations/:id/revoke',async(request,reply)=>{
    const actor=await requirePermission(request,'admin-users:manage')
    const id=uuid.parse((request.params as {id:string}).id)
    const count=await prisma.$transaction(async tx=>{
      const result=await tx.adminInvitation.updateMany({where:{id,acceptedAt:null,revokedAt:null},data:{revokedAt:new Date()}})
      if(result.count===1) await audit(tx,actor,'ADMIN_INVITATION_REVOKED',id)
      return result.count
    })
    if(count!==1) throw conflict('Invitation is no longer active')
    return reply.send(response(request,{revoked:true}))
  })

  app.post('/api/auth/admin/accept-invitation',async(request,reply)=>{
    const input=z.object({token:z.string().min(32).max(256),phone:z.string().min(7).max(20),password:z.string()}).strict().parse(request.body)
    validateAdminPassword(input.password)
    const phone=normalizeIndianPhone(input.phone)
    if(!phone) throw new ApiError('VALIDATION_ERROR','A valid Indian mobile number is required',422)
    const passwordHash=await hashPassword(input.password)
    const now=new Date()
    const tokenHash=passwordTokenHash(input.token)
    const pending=await prisma.adminInvitation.findUnique({where:{tokenHash}})
    const open=pending && !pending.revokedAt && !pending.acceptedAt && pending.expiresAt>now && adminRoles.includes(pending.role)
    if(open) {
      // Checked outside the transaction so the attempt is remembered for the owner.
      const conflicts=await findAccountConflicts(prisma,{email:pending.email,phone,excludeId:pending.targetUserId??undefined})
      if(conflicts.length) {
        await prisma.adminInvitation.update({where:{id:pending.id},data:{conflictUserId:conflicts[0]!.id}})
        const replay=await acceptedInvitationReplay(input.token,phone,input.password)
        if(replay) return reply.send(response(request,{user:replay,alreadyAccepted:true}))
        throw inviteConflict()
      }
      if(pending.targetUserId) {
        // Linking proves ownership with the account's current password, if it has one.
        const target=await prisma.user.findUnique({where:{id:pending.targetUserId}})
        if(!target) throw invitationExpired()
        if(target.lockedUntil && target.lockedUntil>now) throw new ApiError('LOGIN_RATE_LIMITED','Too many attempts. Please try again later.',429)
        if(target.passwordHash && !await verifyPassword(target.passwordHash,input.password)) {
          await markAdminLoginFailure(target.id,target.failedLoginAttempts)
          throw new ApiError('EXISTING_PASSWORD_REQUIRED','Enter the current password of your existing OORO account.',401)
        }
      }
    }
    let user
    try {
      user=await prisma.$transaction(async tx=>{
        await lockAccounts(tx)
        // A consumed invite may be replayed only with the same phone and password.
        const invite=await tx.adminInvitation.findUnique({where:{tokenHash}})
        if(!invite || invite.revokedAt || invite.acceptedAt || invite.expiresAt<=now || !adminRoles.includes(invite.role)) throw invitationExpired()
        const claimed=await tx.adminInvitation.updateMany({where:{id:invite.id,acceptedAt:null,revokedAt:null,expiresAt:{gt:now}},data:{acceptedAt:now,conflictUserId:null}})
        if(claimed.count!==1) throw invitationExpired()
        let account
        let before: {role:string;accountStatus:string}|undefined
        if(invite.targetUserId) {
          const target=await lockTarget(tx,invite.targetUserId)
          if(target.deactivatedAt || target.accountStatus==='SUSPENDED' || target.role==='HR' || target.driver || isPrimaryOwner(target.id) || target.email?.trim().toLowerCase()!==invite.email) throw invitationExpired()
          if(target.phone && normalizeIndianPhone(target.phone)!==phone) throw conflict('Use the mobile number already on your account, or ask the account owner to update it.')
          before={role:target.role,accountStatus:target.accountStatus}
          account=await tx.user.update({where:{id:target.id},data:{phone,role:invite.role,accountStatus:'ACTIVE',...(target.passwordHash?{}:{passwordHash,passwordChangedAt:now})},select:userFields})
          if(invite.role!=='SUPER_ADMIN') await keepASuperAdmin(tx,target)
          await revokeSessions(tx,target.id)
        } else {
          account=await tx.user.create({data:{phone,email:invite.email,name:invite.name,role:invite.role,accountStatus:'ACTIVE',passwordHash,passwordChangedAt:now},select:userFields})
        }
        await tx.auditLog.create({data:{actorId:invite.createdById,actorRole:'SUPER_ADMIN',action:'ADMIN_INVITATION_ACCEPTED',entityType:'User',entityId:account.id,before,after:{inviteId:invite.id,role:invite.role,linkedExistingAccount:Boolean(invite.targetUserId)}}})
        return account
      })
    } catch(error) {
      if(error instanceof Prisma.PrismaClientKnownRequestError && error.code==='P2002') throw inviteConflict()
      // This also recovers a request whose first response was lost after the DB commit.
      if(error instanceof ApiError && error.code==='INVALID_ADMIN_INVITATION') {
        const replay=await acceptedInvitationReplay(input.token,phone,input.password)
        if(replay) return reply.send(response(request,{user:replay,alreadyAccepted:true}))
      }
      throw error
    }
    return reply.send(response(request,{user}))
  })

  app.patch('/api/admin/users/:id',async(request,reply)=>{
    const actor=await requireOwner(request)
    const id=uuid.parse((request.params as {id:string}).id)
    const {reason,...input}=z.object({
      name:z.string().trim().min(1).max(120).optional(), email:emailSchema.optional(), phone:z.string().min(7).max(20).optional(),
      role:roleSchema.optional(), accountStatus:z.enum(['ACTIVE','SUSPENDED']).optional(), reason:reasonSchema,
    }).strict().refine(v=>Object.keys(v).length>1,'Nothing to change').parse(request.body)
    const phone=input.phone===undefined?undefined:normalizeIndianPhone(input.phone)
    if(phone===null) throw new ApiError('VALIDATION_ERROR','A valid Indian mobile number is required',422)
    if(id===actor.userId && ((input.accountStatus && input.accountStatus!=='ACTIVE') || (input.role && input.role!=='SUPER_ADMIN'))) throw forbiddenAdmin()
    let conflicts: AccountSummary[]=[]
    const user=await prisma.$transaction(async tx=>{
      const current=await lockTarget(tx,id)
      if(current.deletedAt) throw conflict('Restore this account before editing it.')
      const data: Prisma.UserUpdateInput={}
      if(input.name!==undefined && input.name!==current.name) data.name=input.name
      if(input.email!==undefined && input.email!==current.email) Object.assign(data,{email:input.email,emailVerifiedAt:null,...clearedPasswordLinks})
      if(phone!==undefined && phone!==current.phone) Object.assign(data,{phone,phoneVerifiedAt:null})
      if(input.role!==undefined && input.role!==current.role) {
        if(!adminRoles.includes(current.role)) throw conflict('Only administrator roles can be changed here. Use an invitation or HR access for this account.')
        data.role=input.role
      }
      if(input.accountStatus!==undefined && input.accountStatus!==current.accountStatus) {
        if(current.deactivatedAt) throw conflict('Restore this account before changing its status.')
        if(!adminRoles.includes(current.role) && current.role!=='HR') throw conflict('Driver status is managed by driver approval. Use Deactivate to block sign-in.')
        data.accountStatus=input.accountStatus
      }
      conflicts=await findAccountConflicts(tx,{email:data.email as string|undefined,phone:data.phone as string|undefined,excludeId:id})
      if(conflicts.length) return null
      const changed=await tx.user.update({where:{id},data,select:userFields})
      const keys=(['name','email','phone','role','accountStatus'] as const).filter(key=>data[key]!==undefined)
      // Anything that changes how someone signs in ends their sessions.
      if(keys.some(key=>key!=='name')) await revokeSessions(tx,id)
      if(keys.some(key=>key==='role'||key==='accountStatus')) await keepASuperAdmin(tx,current)
      if(keys.some(key=>key!=='name'&&key!=='phone')) await revokeInvitations(tx,id,[current.email,data.email as string|undefined])
      await recordChange(tx,request,actor,'ACCOUNT_UPDATED',id,reason,
        Object.fromEntries(keys.map(key=>[key,current[key]])), Object.fromEntries(keys.map(key=>[key,changed[key]])))
      return changed
    })
    if(!user) return sendConflict(request,reply,conflicts)
    return reply.send(response(request,{user}))
  })

  const action=(request: FastifyRequest)=>({ id:uuid.parse((request.params as {id:string}).id), ...z.object({reason:reasonSchema}).strict().parse(request.body) })

  app.post('/api/admin/users/:id/deactivate',async(request,reply)=>{
    const actor=await requireOwner(request)
    const {id,reason}=action(request)
    return reply.send(response(request,{user:await closeAccount(request,actor,id,reason,'DEACTIVATED')}))
  })

  app.delete('/api/admin/users/:id',async(request,reply)=>{
    const actor=await requireOwner(request)
    const {id,reason}=action(request)
    return reply.send(response(request,{user:await closeAccount(request,actor,id,reason,'DELETED')}))
  })

  app.post('/api/admin/users/:id/restore',async(request,reply)=>{
    const actor=await requireOwner(request)
    const {id,reason}=action(request)
    const user=await prisma.$transaction(async tx=>{
      const target=await lockTarget(tx,id)
      if(!target.deactivatedAt) throw conflict('Account is not deactivated or deleted')
      const accountStatus=target.statusBeforeDeactivation??'PENDING'
      const changed=await tx.user.update({where:{id},data:{accountStatus,deactivatedAt:null,deletedAt:null,statusBeforeDeactivation:null},select:userFields})
      await recordChange(tx,request,actor,'ACCOUNT_RESTORED',id,reason,{accountStatus:target.accountStatus},{accountStatus})
      return changed
    })
    return reply.send(response(request,{user}))
  })

  app.post('/api/admin/users/:id/purge',async(request,reply)=>{
    const actor=await requireOwner(request)
    const id=uuid.parse((request.params as {id:string}).id)
    const input=z.object({reason:reasonSchema,confirm:z.string().min(1).max(254)}).strict().parse(request.body)
    if(isPrimaryOwner(id)) throw new ApiError('OWNER_PROTECTED','The primary owner account cannot be deleted.',409)
    await prisma.$transaction(async tx=>{
      const target=await lockTarget(tx,id)
      if(!target.deletedAt) throw conflict('Delete the account first. Permanent deletion applies to deleted accounts only.')
      if(input.confirm.trim().toLowerCase()!==(target.email??target.phone??target.id).toLowerCase()) throw new ApiError('CONFIRMATION_MISMATCH','Type the account email exactly to confirm.',422)
      const linked=await dependencies(tx,id)
      const blocking=Object.entries(linked).filter(([,count])=>count>0).map(([name])=>name)
      if(blocking.length) throw conflict(`This account has records that must be kept (${blocking.join(', ')}). It stays deleted.`)
      await recordChange(tx,request,actor,'ACCOUNT_PURGED',id,input.reason,{name:target.name,email:target.email,phone:target.phone,role:target.role},{purged:true})
      await tx.adminMfa.deleteMany({where:{userId:id}})
      await tx.adminRecoveryCode.deleteMany({where:{userId:id}})
      await tx.adminMfaEnrollment.deleteMany({where:{userId:id}})
      await tx.adminMfaChallenge.deleteMany({where:{userId:id}})
      await tx.user.delete({where:{id}})
    })
    return reply.send(response(request,{purged:true}))
  })

  app.post('/api/admin/users/:id/password-reset',async(request,reply)=>{
    const actor=await requireOwner(request)
    const {id,reason}=action(request)
    const target=await prisma.user.findUnique({where:{id},select:{email:true,name:true,role:true,accountStatus:true}})
    if(!target) throw new ApiError('ADMIN_USER_NOT_FOUND','Account not found',404)
    if(!target.email || !adminRoles.includes(target.role) || target.accountStatus!=='ACTIVE') throw conflict('A reset link can only be sent to an active administrator account with an email address.')
    // Recorded before sending, so a failed or interrupted delivery still leaves a trace.
    await recordChange(prisma,request,actor,'ACCOUNT_PASSWORD_RESET_REQUESTED',id,reason,{},{})
    // The link goes to the account's own inbox and is never returned to the caller.
    try { await issuePasswordReset(id,target.email,target.name) }
    catch(error) { request.log.error({err:error},'owner password reset email failed'); throw new ApiError('PASSWORD_RESET_DELIVERY_FAILED','Unable to send the reset link; please retry',502) }
    await recordChange(prisma,request,actor,'ACCOUNT_PASSWORD_RESET_SENT',id,reason,{},{})
    return reply.send(response(request,{sent:true}))
  })

  app.post('/api/admin/users/:id/revoke-sessions',async(request,reply)=>{
    const actor=await requireOwner(request)
    const {id,reason}=action(request)
    const revokedSessions=await prisma.$transaction(async tx=>{
      await lockTarget(tx,id)
      const result=await revokeSessions(tx,id)
      await recordChange(tx,request,actor,'ADMIN_SESSIONS_REVOKED',id,reason,{activeSessions:result.count},{activeSessions:0})
      return result.count
    })
    return reply.send(response(request,{revokedSessions}))
  })
}
