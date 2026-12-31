/**
 * @fileoverview The DTO set the generated request-schema artifact covers.
 *
 * A hand-maintained list on purpose, rather than a directory scan: the conformance suite asserts
 * its length, so adding a DTO without adding it here fails a test instead of silently narrowing
 * what the artifact documents. A scan would have grown the set quietly and told nobody.
 *
 * Not exported from the package — nothing reachable from `src/server/index.ts` imports it, so it
 * never enters the published bundle.
 *
 * @layer OpenAPI
 */
import { AcceptInvitationDto } from '../dto/accept-invitation.dto'
import { AcceptWorkspaceInvitationSignupDto } from '../dto/accept-workspace-invitation-signup.dto'
import { AcceptWorkspaceInvitationDto } from '../dto/accept-workspace-invitation.dto'
import { CancelAccountDeletionDto } from '../dto/cancel-account-deletion.dto'
import { ChangeEmailDto } from '../dto/change-email.dto'
import { ChangeMemberRoleDto } from '../dto/change-member-role.dto'
import { ChangePasswordDto } from '../dto/change-password.dto'
import { ConfirmEmailChangeDto } from '../dto/confirm-email-change.dto'
import { CreateInvitationDto } from '../dto/create-invitation.dto'
import { CreateWorkspaceDto } from '../dto/create-workspace.dto'
import { DeleteAccountDto } from '../dto/delete-account.dto'
import { ForgotPasswordDto } from '../dto/forgot-password.dto'
import { InviteToWorkspaceDto } from '../dto/invite-to-workspace.dto'
import { LoginDto } from '../dto/login.dto'
import { MemberRouteParamsDto } from '../dto/member-route-params.dto'
import { MfaChallengeDto } from '../dto/mfa-challenge.dto'
import { MfaDisableDto } from '../dto/mfa-disable.dto'
import { MfaRegenerateRecoveryCodesDto } from '../dto/mfa-regenerate-recovery-codes.dto'
import { MfaSetupDto } from '../dto/mfa-setup.dto'
import { MfaVerifyDto } from '../dto/mfa-verify.dto'
import { MyWorkspacesQueryDto } from '../dto/my-workspaces-query.dto'
import { OAuthCallbackQueryDto } from '../dto/oauth-callback-query.dto'
import { OAuthHandoffQueryDto } from '../dto/oauth-handoff-query.dto'
import { OAuthIdTokenNonceDto } from '../dto/oauth-id-token-nonce.dto'
import { OAuthIdTokenDto } from '../dto/oauth-id-token.dto'
import { OAuthInitiateQueryDto } from '../dto/oauth-initiate-query.dto'
import { PlatformLoginDto } from '../dto/platform-login.dto'
import { PreviewWorkspaceInvitationDto } from '../dto/preview-workspace-invitation.dto'
import { RefreshTokenBodyDto } from '../dto/refresh-token-body.dto'
import { RegisterDto } from '../dto/register.dto'
import { RenameWorkspaceDto } from '../dto/rename-workspace.dto'
import { ResendOtpDto } from '../dto/resend-otp.dto'
import { ResendVerificationDto } from '../dto/resend-verification.dto'
import { ResetPasswordDto } from '../dto/reset-password.dto'
import { RevokeInvitationDto } from '../dto/revoke-invitation.dto'
import { ScheduleWorkspaceDeletionDto } from '../dto/schedule-workspace-deletion.dto'
import { SetPasswordDto } from '../dto/set-password.dto'
import { TransferOwnershipDto } from '../dto/transfer-ownership.dto'
import { UpdateProfileDto } from '../dto/update-profile.dto'
import { VerifyEmailDto } from '../dto/verify-email.dto'
import { VerifyOtpDto } from '../dto/verify-otp.dto'
import { WorkspaceAuditQueryDto } from '../dto/workspace-audit-query.dto'
import { WorkspaceInvitationEmailDto } from '../dto/workspace-invitation-email.dto'
import { WorkspacePageQueryDto } from '../dto/workspace-page-query.dto'
import type { DtoClass } from './derive-request-schemas'

/** Every DTO whose request body the library documents. */
export const REQUEST_SCHEMA_DTOS: readonly DtoClass[] = [
  AcceptInvitationDto,
  AcceptWorkspaceInvitationDto,
  AcceptWorkspaceInvitationSignupDto,
  CancelAccountDeletionDto,
  ChangeEmailDto,
  ChangeMemberRoleDto,
  ChangePasswordDto,
  ConfirmEmailChangeDto,
  CreateInvitationDto,
  CreateWorkspaceDto,
  DeleteAccountDto,
  ForgotPasswordDto,
  InviteToWorkspaceDto,
  LoginDto,
  MemberRouteParamsDto,
  MfaChallengeDto,
  MfaDisableDto,
  MfaRegenerateRecoveryCodesDto,
  MfaSetupDto,
  MfaVerifyDto,
  OAuthCallbackQueryDto,
  OAuthIdTokenDto,
  OAuthIdTokenNonceDto,
  OAuthHandoffQueryDto,
  OAuthInitiateQueryDto,
  PlatformLoginDto,
  PreviewWorkspaceInvitationDto,
  RefreshTokenBodyDto,
  RegisterDto,
  RenameWorkspaceDto,
  ResendOtpDto,
  ResendVerificationDto,
  ResetPasswordDto,
  RevokeInvitationDto,
  ScheduleWorkspaceDeletionDto,
  SetPasswordDto,
  TransferOwnershipDto,
  UpdateProfileDto,
  VerifyEmailDto,
  VerifyOtpDto,
  WorkspaceInvitationEmailDto,
  WorkspaceAuditQueryDto,
  WorkspacePageQueryDto,
  MyWorkspacesQueryDto
]
