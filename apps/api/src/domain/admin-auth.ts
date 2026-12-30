export const adminRoles: string[] = ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS', 'SUPPORT', 'FINANCE']
export const deviceOsWriteRoles: string[] = ['ADMIN', 'SUPER_ADMIN', 'OPERATIONS']
// Publishing executable artifacts and changing their rollout targets are
// higher-impact than routine device operations (for example credential
// rotation or recovery commands).
export const deviceOsReleaseRoles: string[] = ['SUPER_ADMIN']
export const deviceOsDeploymentRoles: string[] = ['SUPER_ADMIN']

export function isAdminRole(role: string | null | undefined) {
  return role !== undefined && role !== null && adminRoles.includes(role)
}

/** Accounts that never get a session without a second factor. */
export function requiresMfa(role: string | null | undefined) {
  return isAdminRole(role) || role === 'HR'
}

export function canWriteDeviceOs(role: string | null | undefined) {
  return role !== undefined && role !== null && deviceOsWriteRoles.includes(role)
}

export type AdminPermission = 'admin:read' | 'admin:write' | 'admin-users:manage' | 'campaign:read' | 'campaign:create' | 'campaign:update' | 'campaign:approve' | 'campaign:schedule' | 'creative:write' | 'device:read' | 'device:write' | 'driver:read' | 'ride:read' | 'verification:read' | 'fraud:read' | 'operations:write' | 'finance:read' | 'support:read' | 'support:write' | 'pulse:read' | 'link:read'

export const adminPermissions: Record<string, readonly AdminPermission[]> = {
  SUPER_ADMIN: ['admin-users:manage','admin:read','admin:write','campaign:read','campaign:create','campaign:update','campaign:approve','campaign:schedule','creative:write','device:read','device:write','driver:read','ride:read','verification:read','fraud:read','operations:write','finance:read','support:read','support:write','pulse:read','link:read'],
  ADMIN: ['admin:read','admin:write','campaign:read','campaign:create','campaign:update','campaign:approve','campaign:schedule','creative:write','device:read','device:write','driver:read','ride:read','verification:read','fraud:read','operations:write','finance:read','support:read','support:write','pulse:read','link:read'],
  OPERATIONS: ['admin:read','campaign:read','campaign:create','campaign:update','campaign:schedule','device:read','device:write','driver:read','ride:read','verification:read','fraud:read','operations:write','support:read','support:write','pulse:read','link:read'],
  FINANCE: ['admin:read','finance:read'],
  SUPPORT: ['admin:read','support:read','support:write','campaign:read'],
}

export function canAdmin(role: string | null | undefined, permission: AdminPermission): boolean {
  return !!role && (adminPermissions[role]?.includes(permission) ?? false)
}
