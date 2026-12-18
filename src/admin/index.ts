/**
 * @fileoverview The optional `admin` subpath: administrative actions on accounts, each audited.
 *
 * @layer Admin
 */

export { BymaxAuthAdminModule } from './bymax-auth-admin.module'
export type { BymaxAuthAdminModuleOptions } from './bymax-auth-admin.module'
export { AuthAdminService } from './auth-admin.service'
export type { CreateUserInput } from './auth-admin.service'
export type { AdminActor, AdminActorInput, SystemActor } from './admin-actor'
export type {
  AdminAuditActor,
  AdminAuditEvent,
  AdminAuditOutcome,
  AdminAuditTarget
} from '@bymax-one/nest-auth'
