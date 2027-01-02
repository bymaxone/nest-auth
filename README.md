<p align="center">
  <img src="https://img.shields.io/badge/%40bymax--one-nest--auth-000000?style=for-the-badge&logo=nestjs&logoColor=E0234E" alt="@bymax-one/nest-auth" />
</p>

<h1 align="center">@bymax-one/nest-auth</h1>

<p align="center">
  <strong>Full-stack authentication for NestJS, React & Next.js</strong><br />
  <sub>JWT · MFA · OAuth · Sessions · Multi-Tenant · Zero External Crypto Dependencies</sub>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@bymax-one/nest-auth"><img src="https://img.shields.io/npm/v/@bymax-one/nest-auth?style=flat-square&colorA=000000&colorB=000000" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@bymax-one/nest-auth"><img src="https://img.shields.io/npm/dm/@bymax-one/nest-auth?style=flat-square&colorA=000000&colorB=000000" alt="npm downloads" /></a>
  <a href="https://github.com/bymaxone/nest-auth/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/bymaxone/nest-auth/ci.yml?branch=main&style=flat-square&colorA=000000&label=CI" alt="CI status" /></a>
  <a href="https://github.com/bymaxone/nest-auth/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/coverage-100%25-brightgreen?style=flat-square&colorA=000000" alt="coverage" /></a>
  <a href="https://github.com/bymaxone/nest-auth/blob/main/docs/mutation_testing_results.md"><img src="https://img.shields.io/badge/mutation-100%25-brightgreen?style=flat-square&colorA=000000" alt="mutation score" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/bymaxone/nest-auth"><img src="https://api.scorecard.dev/projects/github.com/bymaxone/nest-auth/badge?style=flat-square" alt="OpenSSF Scorecard" /></a>
  <a href="https://www.bestpractices.dev/projects/17673"><img src="https://www.bestpractices.dev/projects/17673/badge" alt="OpenSSF Best Practices" /></a>
  <a href="https://github.com/bymaxone/nest-auth/blob/main/LICENSE"><img src="https://img.shields.io/github/license/bymaxone/nest-auth?style=flat-square&colorA=000000&colorB=000000" alt="license" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-26%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" /></a>
</p>

<p align="center">
  <a href="https://github.com/bymaxone/nest-auth">GitHub</a> ·
  <a href="https://github.com/bymaxone/nest-auth/issues">Issues</a> ·
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-api-reference">API Reference</a> ·
  <a href="https://github.com/bymaxone/nest-auth-example">Example App</a>
</p>

---

## ✨ Overview

`@bymax-one/nest-auth` is a **complete authentication and authorization solution** shipped as a single npm package with **5 subpath exports** — covering everything from NestJS backend guards to React hooks and Next.js route handlers.

Instead of wiring together dozens of packages for JWT, MFA, OAuth, sessions, password reset, and brute-force protection, you install one library and get a production-ready auth system that works across your entire stack.

### Why nest-auth?

- **🎯 One package, full stack** — Backend module, shared types, fetch client, React hooks, and Next.js integration all in a single `pnpm add`. Types and constants are shared automatically between server and client — no manual synchronization.
- **🔌 Your database, your rules** — The library defines TypeScript interfaces (`IUserRepository`, `IEmailProvider`). You implement them with your ORM of choice (Prisma, TypeORM, Drizzle). No vendor lock-in, no hidden database dependencies.
- **🔒 Native crypto only** — All security-critical code (password hashing, MFA encryption, TOTP, token generation) runs on `node:crypto` — zero third-party crypto packages, so the most sensitive code paths carry no third-party supply-chain risk.
- **⚡ Pay for what you use** — Features like MFA, sessions, OAuth, and platform admin are opt-in. When not configured, their controllers and services are never registered — zero overhead in your NestJS container.
- **🏢 Multi-tenant ready** — Every operation is scoped by `tenantId`. Built for SaaS from day one, not bolted on as an afterthought.

```
pnpm add @bymax-one/nest-auth
```

---

## 🔥 Features

### 🔐 Core Authentication

- ✅ **Registration & Login** — Email/password with configurable validation
- ✅ **JWT Access + Refresh Tokens** — Automatic rotation; a consumed token is accepted once more inside its grace window, so a second concurrent request recovers and a third is read as a replay
- ✅ **Multi-Factor Authentication** — TOTP with QR code URI, recovery codes, and challenge flow
- ✅ **OAuth 2.0** — Google, the one supported provider
- ✅ **Password Reset** — Token-based or OTP, configurable per deployment
- ✅ **Email Verification** — OTP-based with configurable TTL

### 🛡️ Security

- ✅ **Zero External Crypto** — All cryptography via native `node:crypto` (scrypt, AES-256-GCM, HMAC-SHA1, TOTP)
- ✅ **Brute-Force Protection** — Configurable rate limiting per email + tenant
- ✅ **Session Management** — Track active sessions with FIFO eviction, and an `onNewSession` hook fired on every session created (alerting on it is yours to decide — see `sendNewSessionAlert`)
- ✅ **HttpOnly Cookies** — Secure, SameSite, path-scoped refresh tokens by default
- ✅ **Timing-Safe Comparisons** — All secret comparisons use `crypto.timingSafeEqual`
- ✅ **JWT Revocation** — Instant access token revocation via Redis, per token (`jti`) and per session (`sid`)
- ✅ **Refresh-Token Reuse Detection** — Replaying a consumed token revokes that login's whole lineage, and only that lineage
- ✅ **Bulk Access-Token Revocation** — A password reset advances a per-user token epoch, invalidating every outstanding access token in one write
- ✅ **Absolute Session Lifetime** — Optional hard cap on how long one login can be extended by rotation
- ✅ **Cross-Site Request Refusal** — Cookie-authenticated writes from an untrusted origin are rejected (matters under `SameSite=None`)
- ✅ **Breached-Password Refusal** — Optional Have I Been Pwned check by k-anonymity range; the password never leaves the process
- ✅ **Per-IP Rate Limiting** — Enforced by the library over Redis, so the limit holds across instances with no host wiring

### 🏢 Multi-Tenant & Platform

- ✅ **Tenant Isolation** — All operations scoped by `tenantId` with configurable resolver
- ✅ **Platform Admin Auth** — Separate token context and role hierarchy for super-admins
- ✅ **User Invitations** — Invite users with role assignment and configurable expiration
- ✅ **Role-Based Access Control** — Hierarchical roles with `@Roles()` decorator
- ✅ **Workspaces** — One identity with a role in each of many workspaces, switched without a login (see _Workspaces_ below)

### 🧩 Developer Experience

- ✅ **Full-Stack TypeScript** — Strict types shared across server and client
- ✅ **5 Subpath Exports** — Import only what you need, tree-shakeable
- ✅ **Dynamic Module** — Configure everything via `registerAsync()`, sensible defaults included
- ✅ **Interface-Driven** — Bring your own database and email provider
- ✅ **No Passport Required** — Guards validate JWT natively via `@nestjs/jwt`

---

## 📦 Subpath Exports

One package, nine entry points — import only what your app needs:

| Subpath           | Import                               | Purpose                                                                                                                                |      Dependencies       |
| ----------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | :---------------------: |
| **Server**        | `@bymax-one/nest-auth`               | NestJS module, guards, decorators, services                                                                                            |   NestJS 12, ioredis    |
| **Shared**        | `@bymax-one/nest-auth/shared`        | Types, constants, error codes                                                                                                          |          None           |
| **Client**        | `@bymax-one/nest-auth/client`        | Fetch-based auth client                                                                                                                |          None           |
| **React**         | `@bymax-one/nest-auth/react`         | Hooks & AuthProvider                                                                                                                   |        React 19         |
| **Next.js**       | `@bymax-one/nest-auth/nextjs`        | Proxy, route handlers, JWT helpers                                                                                                     |       Next.js 16        |
| **Observability** | `@bymax-one/nest-auth/observability` | Metrics contributor and readiness indicator (optional)                                                                                 | `@prometheus-io/client` |
| **Admin**         | `@bymax-one/nest-auth/admin`         | Audited administrative actions for a back office (optional)                                                                            |        NestJS 12        |
| **Rate limit**    | `@bymax-one/nest-auth/rate-limit`    | Which limits the library enforces, and the marker a global limiter reads (optional)                                                    |        NestJS 12        |
| **Testing**       | `@bymax-one/nest-auth/testing`       | Conformance kits for the workspace, API key, user directory, tenant registry, platform user and authentication event ports (test-time) |          None           |

```
shared (zero deps)
  ↗       ↖
server    client
            ↑
          react
            ↑
         nextjs
```

---

> [!TIP]
> Prefer to learn from a working app? See the [nest-auth-example](https://github.com/bymaxone/nest-auth-example) — a full NestJS + Next.js project wired with this library.

## 🚀 Quick Start

### 1. Install

```bash
# Using pnpm (recommended)
pnpm add @bymax-one/nest-auth

# Using npm
npm install @bymax-one/nest-auth

# Using yarn
yarn add @bymax-one/nest-auth
```

> [!IMPORTANT]
> The package ships ES modules only. A TypeScript project cannot use `moduleResolution` `node10`, and
> a CommonJS one needs `moduleResolution` `bundler`, or `module` `nodenext` (TypeScript 5.8 or later)
> or `node20` (5.9 or later).

> [!IMPORTANT]
> You must also install the required **peer dependencies** for the subpaths you use:

```bash
# Server subpath (required)
pnpm add @nestjs/common @nestjs/core @nestjs/jwt @nestjs/throttler @nestjs/websockets express ioredis class-validator class-transformer reflect-metadata rxjs
pnpm add -D @types/express

# Also needed with `tokenDelivery: 'cookie'` or `'both'` (see step 4): the library reads `req.cookies`
pnpm add cookie-parser

# React subpath (optional)
pnpm add react
pnpm add -D @types/react # a TypeScript project: the subpath's declarations import React's types

# Next.js subpath (optional)
pnpm add next react server-only
```

> [!NOTE]
> The server subpath needs one Redis that every request reaches: a single node, a Sentinel setup or a replica set.
> Redis Cluster is not supported, because the scripts that write a session touch keys that hash to different slots.

> [!NOTE]
> `server-only` is what makes importing the Next.js JWT helper from a Client Component a
> **build error**. That module receives the HS256 secret, and a secret in a client chunk is a
> secret published to every visitor — with nothing downstream to notice. It is a marker package
> with no runtime behaviour, and Next.js's own documentation prescribes it for exactly this.

> [!IMPORTANT]
> Requires `@nestjs/throttler >= 6.7.1` for `AUTH_THROTTLE_CONFIGS` decorators to be honored.
>
> The guard and its storage come from the host's `@nestjs/throttler`; without it, no limits apply
> from these decorators. The library does not load the package, so the server entry starts without it.

### 2. Implement the Repository Interface

The package defines **what** it needs — your app provides **how**. The consumer maps the abstract `AuthUser` fields onto its own database schema (column names, indexes, soft-delete columns are entirely up to you). The only invariant is that `passwordHash` MUST be persisted exactly as supplied by the library — it is the output of `node:crypto` scrypt and re-hashing or transforming it will break login.

```typescript
// user.repository.ts
import { Injectable } from '@nestjs/common'
import type {
  AuthUser,
  BeginUserDeletionOutcome,
  BeginUserDeletionParams,
  CancelScheduledDeletionOutcome,
  CreateUserData,
  CreateWithOAuthData,
  FindManyUsersByIdsParams,
  FindUserByEmailParams,
  FindUserByOAuthIdParams,
  IUserRepository,
  LinkOAuthParams,
  ScheduleUserDeletionOutcome,
  ScheduleUserDeletionParams,
  TenantScopedUserRef,
  UpdateEmailParams,
  UpdateEmailVerifiedParams,
  UpdateMfaParams,
  UpdatePasswordParams,
  UpdateProfileParams,
  UpdateStatusParams
} from '@bymax-one/nest-auth'
import { PrismaService } from './prisma.service'

@Injectable()
export class PrismaUserRepository implements IUserRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById({ id, tenantId }: TenantScopedUserRef): Promise<AuthUser | null> {
    // Both halves of the key, always. An id is unique only within a tenant, so `findUnique`
    // by id alone can answer with another tenant's row.
    return this.prisma.user.findFirst({ where: { id, tenantId } })
  }

  async findByEmail({ email, tenantId }: FindUserByEmailParams): Promise<AuthUser | null> {
    return this.prisma.user.findUnique({
      where: { email_tenantId: { email: email.toLowerCase(), tenantId } }
    })
  }

  // Optional. Implement it to answer a member list in one query: without it the library reads the
  // accounts one `findById` at a time, at most ten at once.
  async findManyByIds({ tenantId, ids }: FindManyUsersByIdsParams): Promise<AuthUser[]> {
    return this.prisma.user.findMany({ where: { tenantId, id: { in: [...ids] } } })
  }

  async create(data: CreateUserData): Promise<AuthUser> {
    return this.prisma.user.create({
      data: {
        email: data.email.toLowerCase(),
        name: data.name,
        passwordHash: data.passwordHash,
        role: data.role ?? 'user',
        status: data.status ?? 'pending',
        tenantId: data.tenantId,
        emailVerified: data.emailVerified ?? false,
        mfaEnabled: false
      }
    })
  }

  // Every mutator below uses `updateMany` rather than `update`, for one reason: `update` takes a
  // UNIQUE where-clause, so it cannot accept `{ id, tenantId }` unless your schema declares that
  // pair unique — and `update({ where: { id } })` is the tenant-blind write this port exists to
  // prevent. `updateMany` accepts the compound filter and touches nothing outside the tenant.
  async updatePassword({ id, tenantId, passwordHash }: UpdatePasswordParams): Promise<void> {
    await this.prisma.user.updateMany({ where: { id, tenantId }, data: { passwordHash } })
  }

  // The compare-and-set behind `POST /password/set`: one conditional write, so two concurrent
  // calls cannot both store a hash. `count` says whether this call was the one that did. The
  // filter must match the value your schema stores for "no password": `null` here, `''` if that
  // is what your sign-up path writes.
  async setPasswordIfAbsent({
    id,
    tenantId,
    passwordHash
  }: UpdatePasswordParams): Promise<boolean> {
    const { count } = await this.prisma.user.updateMany({
      where: { id, tenantId, passwordHash: null },
      data: { passwordHash }
    })
    return count === 1
  }

  async updateMfa({ id, tenantId, data }: UpdateMfaParams): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id, tenantId },
      data: {
        mfaEnabled: data.mfaEnabled,
        mfaSecret: data.mfaSecret,
        mfaRecoveryCodes: data.mfaRecoveryCodes ?? []
      }
    })
  }

  async updateLastLogin({ id, tenantId }: TenantScopedUserRef): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id, tenantId },
      data: { lastLoginAt: new Date() }
    })
  }

  async updateStatus({ id, tenantId, status }: UpdateStatusParams): Promise<void> {
    await this.prisma.user.updateMany({ where: { id, tenantId }, data: { status } })
  }

  async updateEmailVerified({ id, tenantId, verified }: UpdateEmailVerifiedParams): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id, tenantId },
      data: { emailVerified: verified }
    })
  }

  async updateEmail({ id, tenantId, email }: UpdateEmailParams): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id, tenantId },
      data: { email: email.toLowerCase() }
    })
  }

  async findByOAuthId({
    provider,
    providerId,
    tenantId
  }: FindUserByOAuthIdParams): Promise<AuthUser | null> {
    return this.prisma.user.findFirst({
      where: { oauthProvider: provider, oauthProviderId: providerId, tenantId }
    })
  }

  async linkOAuth({ id, tenantId, provider, providerId }: LinkOAuthParams): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id, tenantId },
      data: { oauthProvider: provider, oauthProviderId: providerId }
    })
  }

  async createWithOAuth(data: CreateWithOAuthData): Promise<AuthUser> {
    return this.prisma.user.create({
      data: {
        email: data.email.toLowerCase(),
        name: data.name,
        passwordHash: null,
        role: data.role ?? 'user',
        status: data.status ?? 'active',
        tenantId: data.tenantId,
        emailVerified: data.emailVerified ?? true,
        oauthProvider: data.oauthProvider,
        oauthProviderId: data.oauthProviderId,
        mfaEnabled: false
      }
    })
  }

  // Optional: implement it to enable `controllers.accountDeletion`. `deleteMany` takes the
  // compound filter, so a row of another tenant is never touched.
  async delete({ id, tenantId }: TenantScopedUserRef): Promise<void> {
    await this.prisma.user.deleteMany({ where: { id, tenantId } })
  }

  // Optional, and required at boot once `accountDeletion.graceDays` is above `0`. These three keep
  // the deletion of a scheduled account to one winner each, so each is a single conditional write.
  // They assume two nullable timestamp columns, `deletionScheduledAt` and `deletionStartedAt`. Both
  // names are reserved on the user row: `Date | null`, read whatever `graceDays` is (a string there
  // fails the account read, a date refuses the account). A host that writes the date itself must call
  // `AccountStatusService.invalidate({ userId, tenantId })` and revoke the account's sessions.
  async scheduleDeletion({
    id,
    tenantId,
    deleteAfter,
    expectedStatus
  }: ScheduleUserDeletionParams): Promise<ScheduleUserDeletionOutcome> {
    const { count } = await this.prisma.user.updateMany({
      where: { id, tenantId, deletionScheduledAt: null, status: expectedStatus },
      data: { deletionScheduledAt: deleteAfter }
    })
    if (count === 1) return 'scheduled'
    const row = await this.prisma.user.findFirst({ where: { id, tenantId } })
    if (row === null) return 'not_found'
    return row.deletionScheduledAt === null ? 'status_changed' : 'already_scheduled'
  }

  async cancelScheduledDeletion({
    id,
    tenantId
  }: TenantScopedUserRef): Promise<CancelScheduledDeletionOutcome> {
    const { count } = await this.prisma.user.updateMany({
      where: { id, tenantId, deletionScheduledAt: { not: null }, deletionStartedAt: null },
      data: { deletionScheduledAt: null }
    })
    if (count === 1) return 'cancelled'
    const row = await this.prisma.user.findFirst({ where: { id, tenantId } })
    if (row === null) return 'not_found'
    return row.deletionStartedAt === null ? 'not_scheduled' : 'in_progress'
  }

  async beginDeletion({
    id,
    tenantId,
    expectedDeletionScheduledAt
  }: BeginUserDeletionParams): Promise<BeginUserDeletionOutcome> {
    const { count } = await this.prisma.user.updateMany({
      where: {
        id,
        tenantId,
        deletionScheduledAt: expectedDeletionScheduledAt,
        deletionStartedAt: null
      },
      data: { deletionStartedAt: new Date() }
    })
    if (count === 1) return 'begun'
    const row = await this.prisma.user.findFirst({ where: { id, tenantId } })
    if (row === null) return 'not_found'
    // `already_begun` leads to steps that cannot be undone, so it needs both the same due date and a
    // recorded start; a row that is only scheduled is `not_scheduled`.
    return row.deletionScheduledAt?.getTime() === expectedDeletionScheduledAt.getTime() &&
      row.deletionStartedAt !== null
      ? 'already_begun'
      : 'not_scheduled'
  }

  // Optional: implement it to enable `controllers.profile`.
  async updateProfile({ id, tenantId, name }: UpdateProfileParams): Promise<void> {
    await this.prisma.user.updateMany({ where: { id, tenantId }, data: { name } })
  }

  // Optional: the account's language as a BCP 47 tag, or null. When present, every message the
  // library sends about this account carries it as the trailing `locale` argument.
  async getLocale({ id, tenantId }: TenantScopedUserRef): Promise<string | null> {
    const row = await this.prisma.user.findFirst({ where: { id, tenantId } })
    return row?.locale ?? null
  }
}
```

### 3. Implement the Email Provider Interface

Email delivery is fully delegated to the consumer — the library never imports a mailer SDK. Implement `IEmailProvider` with your transport of choice (Resend, SendGrid, SES, Nodemailer) and bind it to the `BYMAX_AUTH_EMAIL_PROVIDER` token.

When the provider (or the `BYMAX_AUTH_HOOKS` object) is registered as a ready-made `useValue` object, `registerAsync` checks it when it is called: each member the library calls by name that is present must be a function (any other member of the object is yours and is not looked at), and the provider must carry the methods the library calls without a guard: `sendPasswordResetToken`, `sendPasswordResetOtp`, `sendEmailVerificationOtp`, `sendMfaEnabledNotification`, `sendMfaDisabledNotification` and `sendInvitation`. A class, a factory or an alias is not inspected.

> [!WARNING]
> Any user-supplied value (display name, tenant name, inviter name) interpolated into HTML email bodies MUST be escaped to prevent stored XSS in notification content. Tokens and OTPs are library-generated and safe, but `inviterName`, `tenantName`, device strings, and any consumer-supplied placeholder are attacker-controllable.

> [!CAUTION]
> **Never log the error your transport rejects with.** A relay that answers `550` commonly quotes the
> message body, so the error `send()` throws can carry the OTP or token the library rendered into it,
> and logging it (or attaching it as a `cause`) puts a working credential in your logs. Log
> `describeChannelStatus(error)` instead: it is exported for exactly this and reads nothing the
> channel wrote. See [Keeping delivery errors out of your logs](./docs/email-delivery-errors.md).

> [!NOTE]
> The bundled `DefaultAuthEmailProvider` implements every method of `IEmailProvider`, the optional
> ones included (`sendWorkspaceInvitation` among them), so a host that takes it can enable every
> controller. It renders a **token**, not a link: the invitation messages say "use this token to
> accept: ..." and it has no base URL to build one from. To send a link, override the message,
> `new DefaultAuthEmailProvider(sink, { messages: { invitation, workspaceInvitation } })`, with a
> renderer that returns your own `html`; the escaping of caller-supplied text, the credential flag
> and the delivery-error policy still apply to it. A workspace invitation says whether it is for a
> workspace that exists (`kind: 'member'`) or a platform invitation to set one up and own it
> (`kind: 'bootstrap'`).

```typescript
// email.provider.ts
import { Injectable } from '@nestjs/common'
import type { IEmailProvider, InviteData, SessionAlertInfo } from '@bymax-one/nest-auth'
import { Resend } from 'resend'

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')

@Injectable()
export class ResendEmailProvider implements IEmailProvider {
  private readonly client = new Resend(process.env.RESEND_API_KEY!)
  private readonly from = 'no-reply@example.com'
  private readonly appUrl = process.env.APP_URL!

  async sendPasswordResetToken(
    _tenantId: string,
    email: string,
    token: string,
    _locale?: string
  ): Promise<void> {
    const url = `${this.appUrl}/reset-password?token=${encodeURIComponent(token)}`
    await this.client.emails.send({
      from: this.from,
      to: email,
      subject: 'Reset your password',
      html: `<p>Click <a href="${url}">here</a> to reset your password.</p>`
    })
  }

  async sendPasswordResetOtp(
    _tenantId: string,
    email: string,
    otp: string,
    _locale?: string
  ): Promise<void> {
    await this.client.emails.send({
      from: this.from,
      to: email,
      subject: 'Your password reset code',
      html: `<p>Your code is <strong>${otp}</strong>. It expires in 10 minutes.</p>`
    })
  }

  async sendEmailVerificationOtp(
    _tenantId: string,
    email: string,
    otp: string,
    _locale?: string
  ): Promise<void> {
    await this.client.emails.send({
      from: this.from,
      to: email,
      subject: 'Verify your email',
      html: `<p>Your verification code is <strong>${otp}</strong>.</p>`
    })
  }

  // The library does NOT await the three MFA notices — by the time one is sent the factor is
  // already enabled or removed, so a bounced notice must not answer the caller with an error for
  // an operation that succeeded. The consequence is here: an inline send like this one can be
  // lost to a process shutdown or a serverless freeze arriving between the response and the send
  // completing. Where these alerts matter — the administrative reset most of all, since it is what
  // makes a support-desk takeover detectable — enqueue durably and resolve instead of sending
  // inline. Awaiting would not fix it either: a freeze mid-await loses the notice AND the response.
  async sendMfaEnabledNotification(
    _tenantId: string,
    email: string,
    _locale?: string
  ): Promise<void> {
    await this.client.emails.send({
      from: this.from,
      to: email,
      subject: 'MFA enabled on your account',
      html: '<p>Two-factor authentication has been enabled. If this was not you, contact support immediately.</p>'
    })
  }

  async sendMfaDisabledNotification(
    _tenantId: string,
    email: string,
    _locale?: string
  ): Promise<void> {
    await this.client.emails.send({
      from: this.from,
      to: email,
      subject: 'MFA disabled on your account',
      html: '<p>Two-factor authentication has been disabled. If this was not you, contact support immediately.</p>'
    })
  }

  async sendNewSessionAlert(
    _tenantId: string,
    email: string,
    sessionInfo: SessionAlertInfo,
    _locale?: string
  ): Promise<void> {
    await this.client.emails.send({
      from: this.from,
      to: email,
      subject: 'New sign-in to your account',
      html: `
        <p>New session detected:</p>
        <ul>
          <li>Device: ${escapeHtml(sessionInfo.device)}</li>
          <li>IP: ${escapeHtml(sessionInfo.ip)}</li>
          <li>Session: ${escapeHtml(sessionInfo.sessionHash)}</li>
        </ul>
      `
    })
  }

  async sendInvitation(
    _tenantId: string,
    email: string,
    inviteData: InviteData,
    _locale?: string
  ): Promise<void> {
    const url = `${this.appUrl}/accept-invite?token=${encodeURIComponent(inviteData.inviteToken)}`
    await this.client.emails.send({
      from: this.from,
      to: email,
      subject: `You have been invited to ${inviteData.tenantName}`,
      html: `
        <p><strong>${escapeHtml(inviteData.inviterName)}</strong> invited you to join
           <strong>${escapeHtml(inviteData.tenantName)}</strong>.</p>
        <p><a href="${url}">Accept invitation</a></p>
        <p>This link expires on ${inviteData.expiresAt.toUTCString()}.</p>
      `
    })
  }
}
```

Wire it via `extraProviders` alongside the user repository:

```typescript
import { BYMAX_AUTH_EMAIL_PROVIDER } from '@bymax-one/nest-auth'

extraProviders: [{ provide: BYMAX_AUTH_EMAIL_PROVIDER, useClass: ResendEmailProvider }]
```

### 4. Register the Module

The user repository and Redis client are provided via NestJS dependency injection tokens — not as direct config fields. This follows the [NestJS custom providers pattern](https://docs.nestjs.com/fundamentals/custom-providers) and ensures the DI container manages all dependencies correctly.

```typescript
// app.module.ts
import { Module } from '@nestjs/common'
import {
  BymaxAuthModule,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_EMAIL_PROVIDER
} from '@bymax-one/nest-auth'
import { PrismaUserRepository } from './user.repository'
import { ResendEmailProvider } from './email.provider'

// Yours, not this library's: `ConfigModule` and `ConfigService` come from `@nestjs/config`,
// `DatabaseModule` is your module exporting the database client the repository uses, and
// `RedisModule` is your module exporting `RedisService`, whose `client` is an `ioredis` instance.

@Module({
  imports: [
    BymaxAuthModule.registerAsync({
      imports: [ConfigModule, DatabaseModule, RedisModule],
      useFactory: (config: ConfigService) => ({
        jwt: {
          secret: config.getOrThrow('JWT_SECRET'), // min 32 chars, high entropy
          accessExpiresIn: '15m',
          refreshExpiresInDays: 7
        },
        tokenDelivery: 'cookie', // 'cookie' | 'bearer' | 'both'
        // Required while the limiter is on, and neither value can be a default:
        // 'peer' behind a proxy reads the proxy's address for every request, and
        // 'trusted-proxy' without one trusts a header the client can forge.
        rateLimit: { clientIpSource: 'trusted-proxy' }, // 'peer' | 'trusted-proxy'
        roles: {
          hierarchy: {
            admin: ['manager', 'user'],
            manager: ['user'],
            user: []
          }
        }
      }),
      inject: [ConfigService],
      extraProviders: [
        {
          provide: BYMAX_AUTH_USER_REPOSITORY,
          useClass: PrismaUserRepository
        },
        {
          provide: BYMAX_AUTH_EMAIL_PROVIDER,
          useClass: ResendEmailProvider
        },
        {
          provide: BYMAX_AUTH_REDIS_CLIENT,
          useFactory: (redis: RedisService) => redis.client,
          inject: [RedisService]
        }
      ]
    })
  ]
})
export class AppModule {}
```

With `tokenDelivery: 'cookie'` (or `'both'`) the library reads the credential from `req.cookies`, and it takes no dependency on a parser, so mount one yourself. Without it a correctly signed-in user is answered `401 auth.token_invalid` on every protected route.

```typescript
// main.ts
import { NestFactory } from '@nestjs/core'
import cookieParser from 'cookie-parser'
import { AppModule } from './app.module'

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  app.use(cookieParser())
  await app.listen(3000)
}
bootstrap()
```

### 5. Protect Routes

```typescript
// users.controller.ts
import { Controller, Get, UseGuards } from '@nestjs/common'
import { JwtAuthGuard, RolesGuard, Roles, CurrentUser } from '@bymax-one/nest-auth'
// `import type` is required for a type used in a decorated signature: with
// `emitDecoratorMetadata` and `isolatedModules`, a value import would be emitted
// into the metadata and fail to erase (TS1272).
import type { DashboardJwtPayload } from '@bymax-one/nest-auth'

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  @Get('me')
  getProfile(@CurrentUser() user: DashboardJwtPayload) {
    return { id: user.sub, role: user.role, tenantId: user.tenantId }
  }

  @Get()
  @Roles('admin')
  listUsers() {
    // Only accessible by admins (and above in hierarchy)
  }
}
```

### 6. Frontend Integration (React)

Build an `AuthClient` once with `createAuthClient`, then hand it to
`AuthProvider`. Hooks (`useSession`, `useAuth`, `useAuthStatus`) read
the context populated by the provider.

```tsx
// app/providers.tsx
'use client'
import { AuthProvider } from '@bymax-one/nest-auth/react'
import { createAuthClient } from '@bymax-one/nest-auth/client'

const authClient = createAuthClient({
  // Same-origin: a relative base sends every call through the Next.js
  // proxy routes — `'/api'` plus the default `routePrefix` composes
  // `/api/auth/*`. Use an absolute origin for a cross-origin API.
  baseUrl: '/api'
})

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider client={authClient} onSessionExpired={() => (location.href = '/login')}>
      {children}
    </AuthProvider>
  )
}
```

> **Which 401 spends a refresh.** The client's `authFetch` retries through `/refresh` only when
> the 401 says the access token is the problem — `auth.token_invalid`, or a body carrying no
> readable code. A route can sit behind the JWT guard _and_ verify a second credential, so
> `auth.invalid_credentials` from a password change and an expired token arrive at the same URL
> with the same status; the code separates them, the path never could. Any other 401 is returned
> to the caller untouched, and `createAuthClient({ onSessionExpired })` fires only when a refresh
> was warranted and failed. `AuthProvider`'s own `onSessionExpired` prop is a different hook: it
> reacts to a 401 from the session read itself.

> **What `createAuthFetch` sends.** It takes the same arguments as `fetch`, a `Request` included:
> the method, headers, body and signal of the `Request` are kept, and `init` replaces what it
> names. Headers are merged name by name, each source replacing the one before: `defaultHeaders`,
> then the `Request`'s, then `init.headers`. `Content-Type: application/json` is added only to a
> request whose `init.body` is a string and to one with no body, so any other body gets the content
> type the platform gives it, or none; `defaultHeaders` are sent as configured. In a browser without `Request.body`, such as Firefox, a
> `Request` passed without `init.body` gets the default only when its method is GET or HEAD. A
> retry after a refresh sends the same body, a `Request`'s own from a clone taken before the first
> send. A `ReadableStream` given as `init.body` can be read only once: the refresh still runs, and
> the original 401 is returned without a retry.

```tsx
// app/(dashboard)/profile.tsx
'use client'
import { useAuth, useSession } from '@bymax-one/nest-auth/react'

export function Profile() {
  const { user, status } = useSession()
  const { logout } = useAuth()

  if (status === 'loading') return <div>Loading…</div>
  // `status` and `user` are separate fields, so the status check alone does
  // not narrow `user` away from null — test the one you are about to read.
  if (!user) return <div>Please log in</div>

  return (
    <div>
      <p>Welcome, {user.name}!</p>
      <button onClick={() => logout()}>Sign out</button>
    </div>
  )
}
```

#### Plain SPAs — set `refreshEndpoint`

The example above is a Next.js app, where the default works. **A Vite/CRA SPA talking straight to
a Nest backend must set `refreshEndpoint`**, because it defaults to `/api/auth/client-refresh` —
a Next.js proxy route this library ships for that framework, and a path a plain SPA serves
nothing at.

```ts
const authClient = createAuthClient({
  baseUrl: 'https://api.example.com',
  // Without this, refresh POSTs to the Next proxy route and 404s.
  refreshEndpoint: 'https://api.example.com/auth/refresh'
})
```

**The symptom, because it does not look like a configuration problem:** _if every access-token
expiry logs the user out, check `refreshEndpoint` before looking at cookies._ The 404 is silent —
refresh fails, the session ends, and it presents as a session bug rather than as a missing route.

Also note `tenantId` is **optional** on every client input. Whether the server wants it is the
deployment's answer, not the type's: it is required when no `tenantIdResolver` is configured and
**refused** when one is, answering `auth.validation` with a `tenantId` field detail either way.
Send it, or do not, according to the deployment you talk to.

#### Several tabs of one browser

Every tab presents the same refresh cookie, and the server accepts a consumed token **once** inside
its grace window. A page that renews its session takes a Web Lock named after the refresh endpoint
(`navigator.locks`), so the pages of one origin renew one after another and each presents the
token the previous one stored. The automatic refresh of `createAuthFetch` and the explicit
`refresh()` of `createAuthClient` both take it.

- **The lock waits for at most `timeout`.** A wait that runs out is an unreachable refresh, never a
  rejected one: the session is kept, the request answers its original `401`, and the next request
  tries again. The explicit `refresh()` throws `AuthClientError('Refresh failed: unreachable')`
  with status `0`. `timeout: 0` waits without a bound.
- **Both refreshes share a lock only when they target one URL.** The explicit `refresh()` posts to
  the API route, and the automatic refresh posts to `refreshEndpoint`, which defaults to the Next.js
  proxy route. Set `refreshEndpoint` to the API route to make them one queue.
- **The lock applies to pages only.** Workers, Node, insecure origins and browsers without
  `navigator.locks` keep a refresh per page with no serialization. Bearer clients are not covered.
- **Tabs restored together need the page below.** `/api/auth/silent-refresh` is reached by a page
  navigation that the proxy redirects, so tabs a browser restores together send one cookie with no
  script running, and a Web Lock cannot order them. With the Next.js adapter, turn on
  `serializeTabRefresh` (see "Restored tabs" in section 7): the route then answers such a navigation
  with a page that takes this same lock.

### 7. Frontend Integration (Next.js 16)

Mount the Edge-Runtime auth proxy at the project root and expose the
three `/api/auth/*` route handlers. The proxy handles anti-redirect-
loop protection, RBAC, status blocking, and background-request
detection; the route handlers bridge the browser to your NestJS
backend.

> [!IMPORTANT]
> `./nextjs` must be bundled by Next, which is the default. Do not list `@bymax-one/nest-auth` in
> `serverExternalPackages`: Node then loads the subpath itself and `next build` fails on
> `server-only`, which throws outside Next's server layers.

```typescript
// proxy.ts — Next.js 16 Edge middleware
import { createAuthProxy } from '@bymax-one/nest-auth/nextjs'

// Next 16 scans this file for a function exported as `proxy` (or as the default), and it
// does not recognise a destructuring pattern: `export const { proxy } = ...` fails the build
// with "The file ./proxy.ts must export a function". Bind first, then export.
const authProxy = createAuthProxy({
  publicRoutes: ['/', '/auth/login', '/auth/register'],
  publicRoutesRedirectIfAuthenticated: ['/auth/login', '/auth/register'],
  protectedRoutes: [
    { pattern: '/dashboard/:path*', allowedRoles: ['admin', 'member'] },
    { pattern: '/admin/:path*', allowedRoles: ['admin'] }
  ],
  loginPath: '/auth/login',
  getDefaultDashboard: (role) => (role === 'admin' ? '/dashboard/admin' : '/dashboard'),
  apiBase: process.env.API_BASE_URL!,
  jwtSecret: process.env.JWT_SECRET!,
  cookieNames: {
    access: 'access_token',
    refresh: 'refresh_token',
    hasSession: 'has_session'
  },
  userHeaders: {
    userId: 'x-user-id',
    role: 'x-user-role',
    tenantId: 'x-tenant-id',
    tenantDomain: 'x-tenant-domain'
  },
  blockedUserStatuses: ['BANNED', 'INACTIVE', 'EXPIRED']
})

export const proxy = authProxy.proxy

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)']
}
```

> [!IMPORTANT]
> **The proxy is a routing hint, not an authorization check.** `jwtSecret` lets the proxy tell
> whether an access token was minted with your secret and has not expired, which is enough to choose
> between rendering a page and redirecting to sign-in. It cannot see what the backend sees: a logout,
> a password reset or a revoke-all, a blocked account, the MFA state, or a workspace membership. A
> token the proxy lets through may be one the backend refuses on the next call, so a role or a header
> the proxy sets must never be the access decision for data or an action: the backend verifies every
> request that reads or changes anything.
>
> Set `jwtIssuer`, `jwtAudience` and `jwtPreviousSecrets` to the same values as the backend's
> `jwt.issuer`, `jwt.audience` and `jwt.previousSecrets`. The backend requires a configured issuer
> and audience on every token and keeps accepting the retired secrets while a rotation drains, so a
> proxy without them signs out a session the backend still honours, or admits a token the backend
> refuses. `verifyJwtToken` takes the same three values as its `options` argument.

How the route lists match a path: an entry matches the path that equals it and anything under
it (`'/auth'` covers `/auth/login`), and takes no wildcards (`'/auth/*'` matches nothing). An
entry ending in `/` is a plain prefix, so `'/'` matches every path. In `publicRoutes` that is
harmless: `protectedRoutes` are tried first, and a path no list names is already let through. In
`publicRoutesRedirectIfAuthenticated` it sends a signed-in user to their dashboard from every page
that is not protected, so list the login and register pages there, never `'/'`.

```typescript
// app/api/auth/silent-refresh/route.ts
import { createSilentRefreshHandler } from '@bymax-one/nest-auth/nextjs'

export const GET = createSilentRefreshHandler({
  apiBase: process.env.API_BASE_URL!,
  loginPath: '/auth/login',
  cookieNames: {
    access: 'access_token',
    refresh: 'refresh_token',
    hasSession: 'has_session'
  }
})
```

```typescript
// app/api/auth/client-refresh/route.ts
import { createClientRefreshHandler } from '@bymax-one/nest-auth/nextjs'

export const POST = createClientRefreshHandler({ apiBase: process.env.API_BASE_URL! })
```

The refresh route answers `200` with the new cookies, or an empty body with one of these statuses: `403` for a cross-site request and `405` for any method but `POST`, before the upstream is called; `401` when
the refresh is treated as refused (any `4xx` other than `429`, an opaque redirect, or a `2xx` that set no cookie);
the upstream `429` or `5xx` as it came, with its `Retry-After` when it sent one, and `502` when the upstream
did not answer or answered a status above `599`. Only `401` ends the session in the browser; the other answers leave the user signed in so the
next check can refresh again.

The silent-refresh route keeps the session the same way. When the upstream does not answer, or answers
`429` or `5xx`, it clears no cookie: a destination that carries the proxy's retry counter (`_r`) is
redirected to with the counter set to its largest value, which the proxy reads as spent whatever
`maxRefreshAttempts` is, so a public page renders and a protected one goes to `loginPath?reason=expired`, and the proxy does not
send the browser back to the route; a destination without the counter goes to
`loginPath?reason=expired`; every cookie stays in all of these.
A refusal (any other `4xx`, an opaque redirect, a `2xx` that set no cookie) still clears the three
cookies. The exception is a `403` or `404` whose body carries a library code that leaves the session intact, a tenant refusal for example: it keeps the cookies like an outage. One outage costs one upstream request per navigation. With `serializeTabRefresh` on and a
document navigation it usually costs two: the page's refresh, then the plain request. It costs one
when the page's script does not run or the browser has no `navigator.locks`, and a tab that waits
behind another can add a presentation of its own. If the server rotated the token and then answered
`5xx`, the cookie that was kept is already consumed, so a refresh made after the grace window is
reported as token reuse and ends the session. A URL left
with the counter spent is not refreshed when it is reloaded (a public page renders, a protected one
goes to the login page); the next navigation to a clean URL tries once.

```typescript
// app/api/auth/logout/route.ts
import { createLogoutHandler } from '@bymax-one/nest-auth/nextjs'

export const POST = createLogoutHandler({
  apiBase: process.env.API_BASE_URL!,
  mode: 'redirect',
  loginPath: '/auth/login',
  cookieNames: {
    access: 'access_token',
    refresh: 'refresh_token',
    hasSession: 'has_session'
  }
})
```

#### Restored tabs: `serializeTabRefresh`

A browser that restores several tabs sends each of them to the proxy, which redirects each to
`silent-refresh`. No page script runs in those navigations, so the refreshes of the tabs are not
ordered: they present one refresh cookie together. The server accepts one more presentation of a
consumed token inside its grace window, and the third and later ones are read as a replay, which
ends the session. Turn the option on to order them:

```typescript
export const GET = createSilentRefreshHandler({
  // ...the options above
  // The `jwt.refreshGraceWindowSeconds` the NestJS server runs with (0 to 300; default 30).
  serializeTabRefresh: { graceWindowSeconds: 30 }
})
```

With it on, a **top-level document navigation** (`Sec-Fetch-Dest: document` and
`Sec-Fetch-Mode: navigate`) is answered with a small page instead of a redirect. The page loads a
static script from the same route (`GET /api/auth/silent-refresh?script=refresh-lock`, so there is
no route to mount), which takes the Web Lock the client takes, refreshes through the client refresh
route (`POST /api/auth/client-refresh`) while it holds the lock, and then goes to the destination.
Each restored tab waits for the lock and then sends the cookie the previous one received. A tab
that finds another tab's successful refresh, made after this script started,
skips its own; a success time from before this script started never causes a skip. One recorded
after it, by a tab that then logged out, can: the destination answers for the missing session as
usual. The skip record is kept per refresh endpoint. Any other request, including every `fetch`, an
iframe and a request with no fetch metadata, gets the plain redirect, and so does every request
when the option is off. With the option on, the route also answers `?script=refresh-lock` with the
script; with it off that request gets the plain redirect like any other. The script carries the
fragment of the page's URL to the destination; the deadline and `<noscript>` routes below lose it.
While it waits the page is blank, apart from its title, "Restoring your session".

**Requirements.**

- The client refresh route is mounted, and `clientRefreshPath` (default `/api/auth/client-refresh`)
  equals the `refreshEndpoint` the browser client uses. If they differ the page and the client take
  different locks and do not exclude each other.
- The site's `Content-Security-Policy` allows scripts from `'self'` (`script-src`) and requests to
  `'self'` (`connect-src`), because the page calls `fetch`. The script is an external
  same-origin file on purpose: an inline script is blocked by a policy that restricts `script-src`
  to `'self'`, and a nonce or hash does not help when the host's policy is stacked on it. Without
  it the page cannot run its script and leaves by the fallback below.
- The browser client has the wait for an extra presentation, which lives in the client code. A tab
  whose loaded client does not have it refreshes without waiting, and that can end the session.
  Deploy the client first and turn `serializeTabRefresh` on in a later deploy; a tab that stays
  open keeps its loaded client until it is reloaded.

**The extra presentation.** The server accepts one more presentation of a consumed token inside its
grace window, so a holder whose request is still undecided (its answer was lost, or the server is
slow) must not leave the queue behind it until the window has run out. While the holder's request is
undecided, one waiting tab presents the same cookie once more, from a third of the window (at least
1.5 seconds, at most 10) after the holder started, until the later of the window minus 2 seconds and
two thirds of the window; a tab that arrives after the first moment and inside the span presents at
once. A waiting tab reads the holder's record and the record of a success again every second, and a
`storage` event for the success reads them at once, so a tab that receives no event still presents
on time and leaves within a second of a success. A success leaves every tab that has no request of
its own in flight; a tab with one is the exception named under "What it does not cover". A
refusal leaves nobody presenting for that attempt, and no page presents while that request is in
flight: a tab granted the lock, and a tab on its way to the plain handler, first wait for it, and a
tab whose own request was refused keeps the attempt on record until that wait is over. A window
below 3 seconds and a browser with no usable `localStorage` get no extra presentation; the tabs then
queue without a bound.

**Bounds and fallbacks.** The script waits for the lock without a bound: a waiter that gave up and
presented the cookie again would present one the holder's refresh has already consumed. For the
same reason the refresh request is never aborted. When the
refresh is refused, redirected or fails with a network error, the tab goes to the plain handler
(`?plain=1`) once and keeps the lock until it has navigated, or for 60 seconds when its document is
never replaced (a destination that answers `204`), so a waiting tab does not present a cookie that
request was still deciding about. The page also carries a 60-second `<meta http-equiv="refresh">` to that same
handler, and a `<noscript>` one that fires at once. The script cancels the 60-second one as its
first act, with `window.stop()`, `document.open()` and `document.close()` (neither of the first two
cancels it in every engine alone), so the 60 seconds apply only when the script does not run: with
scripting off or a script blocked by the host's policy the browser reaches the plain redirect, and a
user in the blocked-script case sees the blank page for 60 seconds. A browser without
`navigator.locks` goes to the plain handler at once. The plain
handler refreshes with whichever cookie the browser holds. A refusal signs the user out there, except a `403` or `404` that carries a library code that leaves the session intact; a
`429`, a `5xx` or no answer keeps the cookies and takes the spent-counter or the login exit. If `localStorage` is not
available the script still refreshes under the lock and only loses the skip.

**What it does not cover.**

- It orders the tabs that take the lock, and the lock is the client's: a tab with the page open is
  ordered against a restored one only if its client uses the same refresh URL. A live client tab
  may hold the lock for up to its own timeout (30 seconds by default), and the page waits for it.
- The extra presentation can cost a session the plain lock would have kept: when the server holds
  the first request longer than the grace window before it rotates the token, the extra one
  is read first and the held one is then a replay. No extra presentation is made after the latest
  moment (the window minus 2 seconds, or two thirds of a short window), so a tab that arrives
  after it gets none; the same holds with a window below 3 seconds or without `localStorage`. Known
  cases that remain make three presentations of one cookie: the holder is closed,
  the next holder, or a client refresh, is slow, and an extra presentation follows; or the holder's
  request and the extra presentation both fail (a refusal or a network error), and the plain request that follows
  presents the cookie a third time: the holder's own, or the next holder's when that tab was
  closed. A client refresh waits only for an extra presentation whose tab still holds its lock: if
  that tab is closed while its request is in transit, the lock is released at once, the client sends
  and rotates the token, and the server then reads the old cookie of the request still in transit as
  a replay and revokes the family. The client cannot detect it.
- A refresh that never answers keeps the holder on the blank page with no deadline: the script's
  request has no timeout of its own, so the browser's or the server's decides. The tabs queued
  behind it leave after the extra presentation succeeds, and otherwise stay until it is decided.
  When the tab making the extra presentation is closed before its answer arrives, the holder stays
  waiting for its own request.
  The same holds when the holder was refused and the extra presentation never answers: every tab
  waits for it.
- A tab whose own request is in flight leaves only on the success of that request, or of the extra
  presentation of the same attempt for the holder, never on one an earlier tab recorded, however
  late it becomes visible. So a tab making the extra presentation stays until its own answer
  arrives, even when the holder succeeded first. When the holder's request answers after the extra
  presentation was sent and the extra one never answers, the holder and the tabs that were already
  waiting leave on the holder's success and that one tab keeps waiting. Once it is granted it holds the
  refresh lock, and its extra-presentation lock, until its request ends: a tab that loads later and
  a client refresh (which gives up after its own timeout and keeps the session) both wait for it.
  The lock is not released early
  because the next tab's refresh would rotate the successor away from the grace pointer, and the
  pending request, read after that, would be answered as reuse and revoke the family. The extra
  presentation is made under its own lock, named like the refresh lock with `:hedge:` and the id of
  the attempt. A client refresh that is granted the refresh lock lists the locks held at that
  moment and waits for each of those before it sends, inside the bound of its own wait; a browser
  that cannot list locks skips that wait.
- A host rate limit on `silent-refresh` counts the page, the script and the plain request of one
  navigation separately.
- A script request that connects and never answers keeps the browser's load event from firing, and
  the page's deadline does not run until it does; `async` does not change that (Chrome 158). The
  browser's own network timeout then decides when the page gives up. A script that is blocked by
  the policy, or that fails, does not have this effect.
- The refresh route is limited to 10 requests a minute per IP. The skip keeps most tabs from
  spending one, but more than 10 tabs that each need a real refresh in one minute will see `429`s
  and take the plain handler.
- A soft navigation inside the app (a client-side route change) is not a document navigation and is
  not affected.
- The cancellation of the page's deadline and the late-answer cases were measured through the built
  handlers in Chromium 148, Firefox 150.0.2 and WebKit 26.4 (Playwright build), and the rest of the
  restored-tab behaviour in Chrome 158. Safari itself was not measured, nor was a browser's own
  session restore or the visible flash of the page.
- Hosts whose policy uses `'strict-dynamic'` without `'self'` need the script allowed some other
  way.

> [!NOTE]
> Authenticating a WebSocket (single-use upgrade tickets, tenant binding on a socket, a proxy that rewrites `Host`) is covered in [WebSocket upgrades](./docs/websocket-upgrades.md).

---

## ⚙️ Configuration

All options are configurable via `registerAsync()`. Here are the key configuration groups:

| Group                      | Key Options                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Default                                                                                               |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **jwt**                    | `secret` (required), `previousSecrets`, `accessExpiresIn`, `refreshExpiresInDays`, `absoluteSessionLifetimeDays`, `algorithm`, `issuer`, `audience`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `15m`, `7d`, `30d` cap, `HS256`, both off                                                             |
| **identifierKey**          | Top-level secret the Redis account identifiers and MFA recovery-code digests derive from; pin it before rotating `jwt.secret`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `jwt.secret`                                                                                          |
| **environment**            | `'production'` \| `'development'` \| `'test'` — the only input that answers "is this production"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `'production'`                                                                                        |
| **password**               | `minLength`, `costFactor`, `blockSize`, `parallelization`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `15`, scrypt N=2¹⁷, r=8, p=1                                                                          |
| **tokenDelivery**          | `'cookie'` \| `'bearer'` \| `'both'`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `'cookie'`                                                                                            |
| **cookies**                | `accessTokenName`, `refreshTokenName`, `sessionSignalName`, `refreshCookiePath`, `sameSite`, `trustedOrigins`, `resolveDomains`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `'lax'`, `[]` (see cookie section)                                                                    |
| **mfa**                    | `encryptionKey`, `previousEncryptionKeys`, `issuer`, `totpWindow`, `recoveryCodeCount`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `totpWindow` `1`, `recoveryCodeCount` `8`                                                             |
| **sessions**               | `enabled`, `defaultMaxSessions`, `maxSessionsResolver`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `false`, `5`, —                                                                                       |
| **`bruteForce`**           | `maxAttempts`, `windowSeconds`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `5`, `900`                                                                                            |
| **rateLimit**              | `enabled`, `clientIpSource` (`'peer'` \| `'trusted-proxy'`), `writeExternalMarker` — per-IP limits over Redis                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `true`, **required**                                                                                  |
| **passwordReset**          | `method` (`'token'` \| `'otp'`), `otpLength`, `otpTtlSeconds`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `'token'`                                                                                             |
| **platform**               | `enabled`, `tokenDelivery` (`'bearer'` \| `'cookie'`), `trustedOrigins`, `cookies` (`accessTokenName`, `refreshTokenName`, `accessCookiePath`, `refreshCookiePath`, `mfaTempCookiePath`), `checkStatus` (default `true`), `mfa` (`'optional'` \| `'required'`, default `'optional'`) — see [Platform console](#-platform-console-bearer-or-cookie)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `false`                                                                                               |
| **invitations**            | `enabled`, `tokenTtlSeconds`, `requiredRole`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `false`                                                                                               |
| **apiKeys**                | `enabled`, `pepper` and `scopes` (required when enabled), `header`, `prefix`, `lastUsedFlushSeconds`, `auditMode`, `installationScopes`, `maxActivePerTenant` — see [Service API keys](#-service-api-keys-machine-callers)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `false`, `'x-api-key'`, `'bak'`, `60`, `'best-effort'`, `[]`, `null`                                  |
| **`events`**               | `enabled`, `mode`, `types`, `storeEmail`, `storeIp`, `maxWindowMs`, `maxLimit`, `defaultLimit`, `maxExportRows`, `timeoutMs`, `retentionDays` — the authentication event log; needs `BYMAX_AUTH_EVENT_REPOSITORY`; `timeoutMs` also bounds the append of `mode: 'required'`, which answers `503` when the store fails or is slow; a login is refused (the event is stored before the session opens), while a password register, logout, refresh-token reuse, both deletions, the scheduling of a deletion, its cancellation and the enabling, disabling and administrator reset of the second factor answer `503` with the action already done, and so do a password change, a password reset, an e-mail change, an e-mail verification and `unlockAccount` (the change is written, or the lockout cleared, and the token or code of a reset, change or verification is spent), while a wrong code at the MFA challenge answers `503` in place of `auth.mfa_invalid_code` with the failure already counted; a timeout does not cancel the append, so the store may still hold the event of an action answered `503`. Every sign-in route the library owns is recorded (password, MFA, OAuth as `oauth_login`, or as `login` through `mfa` when it ends in an MFA challenge, id_token, invitation), as is the registration of an OAuth, id_token or invitation account; a password registration stores `register` and no `login`, though it opens a session, and `AuthService.issueTokensForUserId`, which the consumer calls, stores no event; an MFA sign-in is stored after the code is spent, so a `503` there leaves no session and has spent the temp token and the code used (a recovery code only when one was used), and the `503` of an OAuth, id_token or invitation registration leaves the account created and no session (the `503` of a refused `oauth_login` that completes a workspace invitation also leaves the invitation spent and the membership written; a refused `register` leaves the invitation unspent and no membership); a workspace invitation signup stores `register` before the membership and `login` after it, so the `503` of `register` leaves the account and the unspent invitation and that of `login` leaves the membership written and the invitation spent, and signing up again answers `409 auth.email_already_exists`, so the invitee signs in and, while the invitation is unspent, accepts it from that session. A `sessions_revoked` row is stored beside each `onSessionsRevoked` notice, one per revocation, with the reason and the session family where the revocation knows it; a revocation the store refused is neither announced nor stored, and a refused row answers `503` after the sessions were ended (the caller's later writes still run, and a later write's own error is the one it gets, with two exceptions: a reactivation sweeps before it writes the status, so a refused row leaves the account suspended and repeating the call completes it, and the refresh of a blocked or removed account answers `503` in place of its own error, after the sessions ended). A refused first row of an administrator's deletion of an account does not stop the removal: the account is deleted, `account_deleted` is stored, then one row per session sweep, every append is attempted and the first refusal answers `503` after the audit event closes `succeeded`; when a later step fails, that error is the one raised and no `account_deleted` row is stored. A login that evicts a session over the limit stores its `login` row, ends the older session and then, if the eviction row is refused, removes the session it opened and answers `503` with no token and no `onNewSession`; a removal that fails is logged and that session expires on its own. A scheduled deletion and its cancellation sweep the sessions before they write, and store the row of each sweep last, after their own event, so a refused row answers `503` with the date written or withdrawn and the sessions ended. A refresh-token replay whose owner cannot be read records nothing, and is still refused. A logout answered `503` has already revoked the sessions; the cookies stay but no longer work, and a retry clears them without a second event. A dashboard session stored without a tenant records `tenantId: ''` | `false`, `'best-effort'`, every type, `'full'`, `'full'`, 31 days, `200`, `50`, `10000`, `5000`, `90` |
| **roles**                  | `hierarchy` (required), `platformHierarchy`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | —                                                                                                     |
| **oauth**                  | `google: { clientId, clientSecret, callbackUrl, scope }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `scope`: `['openid', 'email', 'profile']`                                                             |
| **`emailVerification`**    | `required`, `otpTtlSeconds`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `true`, `600`                                                                                         |
| **password** (screen)      | `blocklist` — extra words the default screen refuses, on top of the ones it ships                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `[]`                                                                                                  |
| **jwt** (cookie, refresh)  | `accessCookieMaxAgeMs`, `refreshGraceWindowSeconds`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `900000`, `30`                                                                                        |
| **`secureCookies`**        | Top-level `Secure` flag on the auth cookies; `false` is refused unless `environment` is `development` or `test`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `true`, unless `environment` is `development` or `test`                                               |
| **cookies** (MFA)          | `mfaTempCookiePath` — set it to the real `/mfa` path when the app uses a Nest global prefix or a different `routePrefix`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `/auth/mfa` (it does not follow `routePrefix`)                                                        |
| **emailChange**            | `tokenTtlSeconds`; the flow itself is switched on by `controllers.emailChange`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `3600`                                                                                                |
| **oauth** (redirects)      | `successRedirectUrl`, `mfaRedirectUrl`, `errorRedirectUrl`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | —                                                                                                     |
| **oauth** (native)         | `google.idTokenAudiences`, `apple: { audiences }`, `idTokenMaxAgeSeconds`, `idTokenNonce` — see [Native sign-in](#-native-sign-in-apple-and-google-id-tokens)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | unset (route answers `401`), `600`, `'server'`                                                        |
| **`enforceTenantBinding`** | Top-level: the guards re-resolve the tenant and refuse a token whose `tenantId` differs; needs `tenantIdResolver`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `false`                                                                                               |
| **`isTrustedProxy`**       | Top-level predicate: whether the peer of a WebSocket upgrade is a proxy whose `X-Forwarded-Host` may be believed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | unset                                                                                                 |
| **controllers**            | Toggle individual controllers on/off — passed to `registerAsync()` itself, never returned from `useFactory` (which refuses it at startup)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `auth`, `passwordReset` on; rest opt-in                                                               |

An option that is omitted, or that holds `undefined` or `null`, is unset and takes its default; it never means "no limit". To switch
a cap off, use the documented value (`0` for `jwt.absoluteSessionLifetimeDays`), not an absent one. A host-defined map or a required value (`oauth.<provider>`, the `oauth` redirect URLs, `roles.hierarchy.<role>`, `workspaces.permissions.<action>`) refuses `null` by name.
A flag must be exactly `true` or `false` (`workspaces.allowCreate` may also be a function), and an option with a documented set of values exactly one of them: anything else, an empty string and `'false'` included, is
refused at startup naming the option, never read as off or as a default.
A text option (`jwt.issuer`, `jwt.audience`, the cookie names and paths, `mfa.issuer`, `apiKeys.pepper`, `redisNamespace`,
`routePrefix`) must be a string, `blockedStatuses`, `cookies.trustedOrigins` and `password.blocklist` an array of strings, and each
settings group an object; any other type is refused at startup naming the option and the type received, and never printing the content of a value that is not a number. `controllers` is read once, by
`registerAsync()`, and a `controllers` key in what `useFactory` returns is refused whatever its value, `null` and `undefined` included.

> [!NOTE]
> When a feature is not enabled (e.g., `mfa`, `sessions`, `platform`), its controllers and services are **not registered** in the NestJS container — zero overhead. A feature is enabled by `controllers.<name>: true` on the `registerAsync()` call together with its configuration group (`mfa.encryptionKey` and `mfa.issuer`, `sessions.enabled`, `platform.enabled`); either half alone leaves it unregistered or fails at startup.

> [!IMPORTANT]
> **`environment` is how the module decides whether this is production, and it defaults to
> saying yes.** It drives cookie `Secure`, the HTTPS requirement on the OAuth `callbackUrl`, and
> redirect validations. A local or test setup must say `environment: 'development'` (or
> `'test'`) explicitly, or it is held to production rules: an `http://` callback URL is refused and
> cookies are marked `Secure`. It is an explicit option rather than `NODE_ENV` because a near miss
> (unset, `'staging'`, `'prod'`) would otherwise silently take the insecure branch.

> [!NOTE]
> **`password.minLength` defaults to 15, not 8.** The DTOs keep a structural floor of 8, the lowest
> NIST SP 800-63B-4 §3.1.1.1 permits under any circumstance, and 15 is the minimum it requires for a
> password used as a single factor. MFA is opt-in per user, so the default deployment is
> single-factor. Configurable to anything in `8..=128`, validated at startup. A shorter password
> answers the same `auth.validation` code and `{ field, message }[]` details as any length failure.

> [!IMPORTANT]
> **`rateLimit.clientIpSource` is required** whenever rate limiting is enabled; there is no default,
> and the module refuses to start without it. Set `'peer'` when the application is directly
> exposed: the limit keys on the socket address, never on a forwarding header. Set
> `'trusted-proxy'` when it runs behind a proxy and `trust proxy` is configured for the real hop
> count: the limit keys on `req.ip`. Neither can be the default, because each is a working limiter
> in one deployment and none in the other: `'peer'` behind a proxy puts every client in **one**
> bucket, and `'trusted-proxy'` without a proxy lets the caller choose their own key. Pass
> `rateLimit.enabled: false` if the limits are enforced at the edge instead.
>
> `'trusted-proxy'` is only as honest as the hops in front of the app: the client is the rightmost
> `X-Forwarded-For` entry that is not itself a trusted proxy. A hop that forwards the client's own
> header unchanged lets the client choose its address; behind such a hop use `'peer'`, or make the
> hop append or overwrite the header. An entry that is not an address is never a key; the limit is
> charged to the nearest trusted hop instead.

> [!WARNING]
> **`'peer'` behind a proxy limits every client together.** The socket address is then the proxy's,
> so all clients share one bucket: a limit meant for one caller is spent by all of them. Behind a
> proxy, set `rateLimit.clientIpSource: 'trusted-proxy'` and configure `trust proxy` for the real
> hop count.

Two layers limit the workspace invitation and ownership routes. The route limit counts per client
address, as `clientIpSource` resolves it, with an IPv6 address counted per /64; it answers `429`
with `Retry-After` set to the window length. The inviter limit counts per account in its tenant,
whatever the address and whichever workspace; it answers `429` with no `Retry-After`. Both answer
`error.code` `auth.too_many_requests`.

| Route                                              | Route limit (per address) | Inviter limit (per account)                 |
| -------------------------------------------------- | ------------------------- | ------------------------------------------- |
| `POST /workspaces/:workspaceId/invitations`        | 30 per hour               | 20 invitations per hour, shared with resend |
| `POST /workspaces/:workspaceId/invitations/resend` | 10 per 5 minutes          | 20 invitations per hour, shared with invite |
| `POST /workspaces/:workspaceId/transfer-ownership` | 3 per 5 minutes           | —                                           |

An invitation is also resent at most 5 times, and not within 60 seconds of its last token. A refusal
for either reason, an invite refused by `maxPendingInvitationsPerWorkspace`, and an
invitation write or revoke that lost to a concurrent change of the same invitation answer `429`
with no `Retry-After` too.

> [!TIP]
> **Binding tokens to an issuer and an audience.** `jwt.issuer` and `jwt.audience` are off by
> default. Set either and its value is stamped on every token this backend mints and **required**
> on every token it verifies. With HS256 every service holding the secret can mint a token, so
> audience binding is what stops a token minted for one service being replayed at another that
> trusts the same secret. Both backends of a shared deployment must carry the same pair, and
> enabling it invalidates access tokens already in flight (one access-token lifetime, closed by a
> refresh). An empty string reads as unconfigured, so an unset environment variable cannot turn the
> check on.

> **Rotating the signing secret.** `jwt.previousSecrets` lists secrets retired by a rotation,
> accepted for verification only. Without it, changing `jwt.secret` signs every user out and
> invalidates every stored recovery-code digest, since those are keyed by an HMAC derived from the
> secret. With it both keep working while old tokens drain. Remove an entry once the longest-lived
> token signed under it has expired: every entry is a key that still opens the door.
> `mfa.encryptionKey` rotates the same way, through its own list, below.
>
> **Pin `identifierKey` before you rotate.** Every Redis name that identifies an account (the
> session index, the token epoch, the MFA keys, the recent-authentication marker, the OTP and
> rate-limit identifiers) and every stored MFA recovery-code digest is an HMAC under a key derived
> from `jwt.secret`, unless you set `identifierKey`. Rotate `jwt.secret` alone and all of them are
> renamed: live sessions lose their index, every token epoch reads zero (so a token that a password
> reset had refused is accepted again until it expires), and recovery codes stop verifying.
> `identifierKey` is a secret of its own for those names and digests, validated like `jwt.secret`;
> it never signs or verifies a token. Its value is simply the secret you want them to keep deriving
> from.
>
> |                 | Routine rotation — keep sessions, epochs and recovery codes                                                                                                | Rotation after a compromise — cut the link                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
> | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | Before rotating | Once, set `identifierKey` to the value `jwt.secret` has **now** and deploy. Nothing moves: the derivation is unchanged. Later rotations leave it as it is. | Revoke what has to be revoked while the session index can still find it; afterwards nothing can be revoked through it, and refresh tokens, which are looked up by their own hash, keep working. Do not list the compromised secret in `jwt.previousSecrets`.                                                                                                                                                                                                                                                                                                                                                                                  |
> | Rotating        | Put the new secret in `jwt.secret` and the old one in `jwt.previousSecrets`; keep `identifierKey` as it is.                                                | Put the new secret in `jwt.secret` **and** choose a new `identifierKey`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
> | Names           | Unchanged.                                                                                                                                                 | Moved: sessions lose their index until they next refresh (meanwhile they are missing from the session list and cannot be revoked through it, and their refresh tokens still work until they expire), every epoch reads zero, MFA set-up state and lockout counters start empty, and stored recovery-code digests stop verifying.                                                                                                                                                                                                                                                                                                              |
> | Revoked tokens  | Stay revoked.                                                                                                                                              | Tokens signed under the old secret no longer verify. A token signed under a secret that stays in `previousSecrets` and had been refused by an epoch is accepted again, because the epoch is renamed with the rest and revoking first does not carry it across: remove retired secrets from `previousSecrets` or wait out `jwt.accessExpiresIn`.                                                                                                                                                                                                                                                                                               |
> | Afterwards      | Drop the old secret from `previousSecrets` once its last token has expired.                                                                                | Users with MFA need new recovery codes: an old code is refused like any wrong code, and sign-in with the authenticator app is unaffected. A signed-in user replaces them with `POST /mfa/recovery-codes` (`POST /platform/mfa/recovery-codes` for an admin), proving a fresh OTP; the library does not regenerate them at the next sign-in or notify anyone, so your application prompts for it. Listing the secret the digests were keyed from (the old `identifierKey` value) in `previousSecrets` would keep the old codes working, and would keep tokens signed with it verifying if it was also a signing secret: that is the trade-off. |
>
> Pinning to the old secret leaves the derived Redis names computable by anyone who knows that
> secret. They are names, not signing material, and using one still needs access to your Redis; if
> cutting that link matters more than keeping sessions, take the second column.

> [!TIP]
> **Rotating the MFA encryption key.** `mfa.previousEncryptionKeys` lists AES-256 keys retired by a
> rotation of `mfa.encryptionKey`. The stored ciphertext carries no key identifier, so without the
> list a change of key makes every enrolled TOTP secret undecryptable at once. With it, a secret
> that opened under a retired key is **re-encrypted under the current one** on the next successful
> challenge, so the rotation drains on its own. Each entry is validated at startup like the current
> key (base64, exactly 32 bytes, never equal to the current key or another entry). Drop an entry
> once your enrolled users have authenticated at least once.

> [!WARNING]
> **Keep your `updateMfa` fast.** The library serializes MFA writes per account with a lock that
> expires on its own (`MFA_TRANSITION_LOCK_TTL_SECONDS`, 10 seconds), so a process that dies
> mid-write cannot strand the account. The lock cannot outlast a write that is still running: if
> your `updateMfa` stalls past that time, a second change takes the lock and writes, and the stalled
> write then lands _after_ it and overwrites it. The repository interface has no compare-and-set, so
> the library cannot detect this. Keep `updateMfa` well under the lock's lifetime (a plain
> single-row update is). The lock also covers the read the transition makes inside it, so a slow
> `findById` counts against the same lifetime.

> [!IMPORTANT]
> **The parameters that carry a control's strength are bounded at startup.** `mfa.totpWindow` must
> be `0..=2`: the window counts 30-second steps on _either_ side of now, so `2n + 1` codes are
> valid at once (three at the default of 1). `mfa.recoveryCodeCount` must be `1..=50`,
> because zero enrols an account with no way back if the authenticator is lost.
> `password.blockSize` must be at least 8 and `password.parallelization` between 1 and 16: scrypt's memory
> cost is `128 * N * r`, so a smaller block size divides the hardness `password.costFactor`'s floor
> exists to guarantee.

> [!IMPORTANT]
> `jwt.accessExpiresIn` must not exceed **30 days**, the window the store keeps a bumped token epoch
> readable. A longer-lived access token would outlive the epoch, the lookup would fall back to `0`,
> and a token a password reset had revoked would verify again. Startup refuses the configuration
> rather than failing open, and rejects an unreadable time span or a non-positive lifetime on the
> same pass.

> [!WARNING]
> **Do not gate on the access token's `status` claim.** It is **point-in-time, never
> authoritative**:
>
> | how the token was minted                                                   | `status`                                                                                 |
> | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
> | login, register, OAuth, MFA challenge                                      | the account's value **at that moment**                                                   |
> | an ordinary refresh rotation                                               | **empty string**: the session record carries no live status, so there is nothing to copy |
> | a refresh that re-signs because `role`, `tenantId` or `mfaEnabled` changed | the account's value **at that moment**, read during that request                         |
>
> Every populated value is stale the instant the account changes, so a route that reads the claim
> is wrong in **both** directions: `status !== 'active'` refuses everyone whose session was
> refreshed ordinarily, and `status === 'suspended'` refuses nobody. Resolve status per request:
> mount `UserStatusGuard` on the route (on a WebSocket, SSE stream or message consumer, call
> `AuthTokenVerifierService.verifyAccessToken`, which resolves status through the same cache before
> it applies the MFA policy), and for anything richer read the account **tenant-scoped**:
> `findById({ id: request.user.sub, tenantId: request.user.tenantId })`. The tenant argument is
> required by the port because ids may collide across tenants.
>
> The guard reads a status cache with a `userStatusCacheTtlSeconds` window (default **60**), so a
> suspension takes up to that long to bite on a guarded route, and a reactivation the same to
> restore. Call `AccountStatusService.invalidate({ userId, tenantId })` after persisting a status
> change to drop that account's cached status at once (a request already resolving can still write
> the old value back; see
> [Invalidating the account cache](./docs/server-services.md#invalidating-the-account-cache--accountstatusserviceinvalidate)).
> `bumpUserTokenEpoch` is the heavier lever: it ends every session the user has. Lower
> `userStatusCacheTtlSeconds` if a faster answer matters more than the repository reads it costs.
>
> `userStatusCacheTtlSeconds` is a whole number of seconds from **1 to 3600**. It is the window in which a
> suspended account keeps passing the guard, so the module refuses a longer one (and a fraction, `NaN`
> or a string) at boot.
>
> A sign-in reads the account's token epoch before it issues the session, and refuses the session when
> a revocation lands after that read. For an account the same request has just created, a block, a removal or
> a sign-out of everything that lands between the create call and that read is the baseline and is not
> seen. A block or a removal ends the session at its first refresh, and a route behind `UserStatusGuard`
> refuses once the status is read fresh; a route behind `JwtAuthGuard` alone accepts the access token
> until it expires. A sign-out of everything in that window is not seen, and that session continues.

`jwt.absoluteSessionLifetimeDays` caps how long one login can be extended by rotation, and is
**on by default at 30 days** — NIST SP 800-63B-4 §3 makes a definite reauthentication timeout a
SHALL and puts it at no more than 30 days for AAL1. Without a cap, a client refreshing every
fifteen minutes keeps a session alive forever, and a refresh token stolen once becomes permanent
access. Raise it to a value the product can justify, or set `0` to accept unbounded sessions
deliberately.
Any other value is from one hour (`0.0417` days) to `3650` days.

Lowering the value ends sessions that are already older than the new one, at their next rotation;
raising it or setting `0` ends nothing. Sessions established before the cap existed carry no
recorded birth time and are never capped, whatever the value — they age out under
`refreshExpiresInDays` like any other.

`cookies.trustedOrigins` is deliberately off by default, because switching it on changes
behaviour for origins that already exist. It is required as soon as `cookies.sameSite: 'none'`
is set, and refused otherwise — that posture is the only one where the browser sends the session
cookie cross-site, and it is the only one where the origin check has anything to authorize.

> **Known limit.** The type declarations of `ioredis` 6.1.1 import `redis-errors`, which ships no types, so a project that
> compiles them with [`skipLibCheck`](https://www.typescriptlang.org/tsconfig/#skipLibCheck) off and `noImplicitAny` on
> reports `TS7016` inside `ioredis`. Add the types with `npm i -D @types/redis-errors`, or set `skipLibCheck` to `true`.

> [!IMPORTANT]
> **Bound your Redis client.** Every authentication and authorization decision here reads Redis and
> **fails closed**: when Redis is unreachable the request is refused with `503
auth.service_unavailable`, never admitted. What the library cannot do is bound how long the client waits before it gives
> up, because the client is yours (`BYMAX_AUTH_REDIS_CLIENT`). With ioredis defaults the offline
> queue is on and a command retries up to 20 times, so a Redis outage reads as requests that hang
> before they fail, and `maxRetriesPerRequest: null` waits forever. Build the client with a
> deadline on every command and a bounded reconnect:
>
> ```typescript
> new Redis(url, {
>   commandTimeout: 500, // ms; every command rejects after this, which the library answers as a 503
>   maxRetriesPerRequest: 1, // do not queue a command through repeated reconnects
>   enableOfflineQueue: false, // refuse a command while disconnected instead of holding it
>   retryStrategy: (attempt) => Math.min(attempt * 200, 2000) // bounded, never `null` in a server
> })
> ```
>
> This is the **auth** client: give a BullMQ queue its own connection. BullMQ workers require `maxRetriesPerRequest: null`, which is the opposite of the setting
> above, so one shared client forces a choice between the two.
>
> The module warns at startup when the client carries no `commandTimeout`, and it sends `PING`
> at bootstrap every quarter second for up to 5 seconds, so a Redis that is still starting does not
> fail the boot on its first refusal, while a mis-pointed address or a wrong password stops the
> process from starting, with a message that names only the host and port, instead of surfacing as the first
> request's error. While Redis is down, login, refresh, logout, rate-limited routes and every
> guarded route answer `503` with `error.code` `auth.service_unavailable` and the envelope
> `{ error: { code, message, details: null } }`; nothing of the store reaches the body, and no
> `Retry-After` is sent, because nothing here knows when Redis returns. It is the fail-closed
> behaviour, and a client may retry. A Redis outage is a timeout, a closed or refused connection,
> or a server that answers it cannot serve; one function classifies them, and any other failure of a Redis call (a script that
> is not loaded, a key of the wrong type, an aborted command) is a defect: it becomes an
> `AuthException` carrying `auth.internal` (HTTP 500), with or without `AuthExceptionFilter`, with no
> `cause`. The library logs it as `AUTH_STORE_FAILED` with `operation` `redis:<family>` (or `redis`)
> and `detail` the class of the error, and nothing else of the key or the command. In the OAuth callback, past its
> rate limit, it redirects to a set `errorRedirectUrl` with `error=internal`.
>
> The 503 is an `AuthException` whose `cause` is a new `Error` named after the class of the client's
> error and the kind of the outage (`Error (timeout)`), with `redis:<family>` (or `redis`) as its message. The client's error is not kept, because it
> can carry the command it failed and Nest's logger prints a `cause`. A host filter that logs 5xx
> answers can record that class, kind and family; `isServiceUnavailable(error)`, exported from
> the package, tells that 503 apart from every other `AuthException` and narrows it, so a host filter
> or interceptor can handle it without comparing codes. The library's own `AuthExceptionFilter`
> writes no log line for it: your readiness probe, not the request log, is the signal that Redis is
> down, so put a Redis health check next to it. Two answers keep their meaning: a password-reset
> request refused because the cooldown store cannot answer is the same `503` for every address, and the
> OAuth callback, past its rate limit, redirects to your `errorRedirectUrl` with `error=service_unavailable` when you
> configured one. A failure to cache an answer the library can recompute (the workspace membership
> cache, the denied-access counter, the session limit) is still absorbed, not refused.
> The paths, the outcome of each and the test that pins it are in
> [`docs/redis-outage.md`](./docs/redis-outage.md).

> [!NOTE]
> **`keyPrefix` on the auth client.** A string prefix is supported: keys are stored under
> `keyPrefix`, then `redisNamespace`, then `:`, so a backend that shares the keyspace sets its own
> namespace to the first two. A prefix given as a `Buffer` is refused at startup, and a cluster was
> not measured. An application that ran 1.5.16 or earlier with a prefix should read the
> `keyPrefix` entry of the 1.5.18 CHANGELOG.

The breach check is opt-in for a different reason: it is the only part of the credential path
that reaches the network, and a library should not start talking to a third party because it was
upgraded. Wire it explicitly:

```typescript
BymaxAuthModule.registerAsync({
  useFactory: () => ({ ... }),
  extraProviders: [{ provide: BYMAX_AUTH_BREACH_CHECKER, useClass: HibpBreachChecker }]
})
```

---

## 📱 Native apps (React Native / Expo)

A native app has no cookie jar the server can rely on, so it holds the token pair itself. Run the
server with `tokenDelivery: 'bearer'` (or `'both'`), and build the client with the bearer functions
of `@bymax-one/nest-auth/client`. They are separate from `createAuthFetch` and `createAuthClient`,
so a cookie-mode app bundles none of them.

**Where the tokens live is yours to decide, through one port.** Each method of `AuthTokenStore` is
synchronous or returns a promise. Back it with the platform keychain (iOS Keychain, Android
Keystore), **never plain storage**: `AsyncStorage`, a file or a log puts a credential that lives
for days where any backup or debugging tool can read it. `createMemoryTokenStore()` is the
in-memory implementation, for tests and for a process allowed to lose its session on exit.

```ts
import * as SecureStore from 'expo-secure-store'
import {
  createBearerAuthClient,
  type AuthTokens,
  type AuthTokenStore
} from '@bymax-one/nest-auth/client'

const KEY = 'auth.tokens'

// The platform keychain, never AsyncStorage.
const tokenStore: AuthTokenStore = {
  async get() {
    const raw = await SecureStore.getItemAsync(KEY)
    return raw === null ? null : (JSON.parse(raw) as AuthTokens)
  },
  set: (tokens) => SecureStore.setItemAsync(KEY, JSON.stringify(tokens)),
  clear: () => SecureStore.deleteItemAsync(KEY)
}

export const auth = createBearerAuthClient({
  baseUrl: 'https://api.example.com',
  tokenStore,
  // Only a refresh token the server refused ends the session; the store is already empty here.
  onSessionExpired: () => navigation.navigate('SignIn'),
  // An outage or a lost connection keeps the store: a phone loses its network constantly.
  onRefreshFailed: ({ reason }) => console.info('refresh failed:', reason)
})

const result = await auth.login({ email, password, tenantId: 'default' })
if ('mfaRequired' in result) await auth.mfaChallenge(result.mfaTempToken, code)

// Every request to baseUrl carries `Authorization: Bearer …`; an expired token is rotated once,
// stored, and the request retried.
const projects = await auth.authFetch('/api/projects')

// Sends the refresh token to be revoked, and clears the store whatever the server answers.
await auth.logout()
```

What the bearer client does, and what it guarantees:

- **The token goes only to `baseUrl`.** `baseUrl` must be an absolute `https` URL (`http` is
  accepted only for `localhost`, `127.0.0.1` and `[::1]`; on an Android emulator run
  `adb reverse tcp:<port> tcp:<port>` so `localhost` reaches your machine), and a request
  carries the `Authorization` header only when its URL has the same origin and lies under the same
  path. A request elsewhere goes out without it. A request that carries it does not follow a
  redirect (`redirect: 'manual'`), so a 3xx comes back to you and never reaches the other host.
  That guarantee holds only where the runtime's `fetch` honours `redirect: 'manual'`. React
  Native's [networking docs](https://reactnative.dev/docs/network) list `redirect: 'manual'` among
  the options that do not work with `fetch`, and no source says what a native redirect does with
  the `Authorization` header, so on React Native point `baseUrl` only at an endpoint that never
  redirects.
- **The routes that issue or end a session get no automatic header**; `logout()` sets it itself.
- **Rotation is single-flight per store.** Any number of requests that fail together with an
  expired token cause one refresh, which sends `{ refreshToken }` in the body. The new pair is
  written to the store, and that write has finished, before any request is retried.
- **The store is cleared only when the refresh token is refused or the store refuses the new pair.**
  A 401, or a 403 whose code ends the session (a blocked account, one pending deletion or awaiting
  approval, or an unverified email), calls `onRefreshFailed({ reason: 'rejected' })`, clears it and
  calls `onSessionExpired`, once; that holds while the access token is still valid, on an explicit
  `refresh()` and when a route answers `401`. Any other failure calls `onRefreshFailed`
  with `'unavailable'` or `'unreachable'` and keeps the pair. Only a rejected rotation keeps the status
  it was answered with: a failure that decided nothing about the session reaches `getMe()` and `refresh()` as
  status `0`, `429` or `5xx`, so a `403` or `404` from a proxy never reads as a refused session. A store whose `set` throws makes the
  request reject with that error, after the store is cleared if it allows it: the server has already
  consumed the old refresh token, so keeping it would only get the login revoked.
- **A store that never answers does not stall the client.** Each `get`, `set` and `clear` gives up
  after `storeTimeout` (whole milliseconds, `0` for no bound; default `10_000`, a judgment and not a
  measurement: far above a keychain's milliseconds, short of where a person gives up; raise it if
  your store waits on a biometric prompt) and rejects with
  `AuthTokenStoreTimeoutError`, whose `operation` and `timeoutMs` say which call and how long; the
  message carries no token. The call itself cannot be cancelled and may still settle later, so
  every later write and clear of that store waits for it to end: a late write never outlives a
  `logout()` that resolved, and never overwrites a newer pair. A write whose caller already gave up
  and that had not begun is dropped. If the store never answers, `logout()` rejects instead of
  resolving. `storeTimeout` belongs to the store: the last wrapper built over it sets it.
- `login`, `register` and `mfaChallenge` write the pair they receive before they resolve; `refresh()`
  joins any rotation already under way for the same session.
- **A sign-in or a logout ends what the previous session had under way.** A rotation that answers
  afterwards writes nothing, clears nothing and calls no `onSessionExpired`, and a request sent
  before it is not retried under the new session's token: its 401 comes back to you.

`createBearerAuthFetch({ baseUrl, tokenStore, ... })` is the wrapper alone, for an app that calls
the auth routes itself.

**A session obtained another way.** A native sign-in that exchanges a provider's ID token for a
session answers a `BearerAuthResult` (from `@bymax-one/nest-auth/shared`). Hand it to the same
store with `persistAuthResult`, and the client's rotation and logout take it from there:

```ts
import { persistAuthResult } from '@bymax-one/nest-auth/client'
import type { BearerAuthResult } from '@bymax-one/nest-auth/shared'

const session: BearerAuthResult = await exchangeIdToken(idToken)
await persistAuthResult(tokenStore, session)
```

**React.** A `BearerAuthClient` is an `AuthClient`, so
`<AuthProvider client={auth}>` works in a React Native tree unchanged, with `useSession`,
`useAuth` and `useAuthStatus`. One difference from cookie mode: `auth.logout()` clears the store
even when the server fails to answer, and still rejects so you can tell the user; the provider then
keeps its signed-in state, so route to the sign-in screen yourself on
that rejection. The Next.js subpath is for the web only.

---

## 🛰️ Platform console (bearer or cookie)

A platform administrator's session is bearer by default: the server answers the platform routes with a
token pair, never a cookie. `createPlatformAuthClient` is the bearer client for it, over the same
`AuthTokenStore` port as a native app.

### Cookie delivery for a browser console

A console served to a browser can keep the session in cookies instead, so no script ever reads a token.
Set `platform.tokenDelivery: 'cookie'` together with `platform.trustedOrigins`, the origins allowed to call
the platform routes (the list may not be empty; boot fails without it). Bearer delivery, the default when the option is
absent, answers tokens in the body and the OpenAPI document describes the bearer scheme.

- **Which mode to choose.** _Bearer_ (the default) is for a caller that is not a browser page: a CLI, a
  server-rendered console that keeps the tokens on its own server, an automation. It carries no ambient
  credential, so a request another site triggers carries nothing and there is no CSRF surface; the cost is that
  the caller stores two secrets, and in a browser page those tokens are readable by any script or lost on
  reload. _Cookie_ is for a browser console served from the same origin as the API: the tokens never reach a
  script. It is not for a console on another site, and not for a caller that is not a browser. The origin rules,
  a console on a sibling origin included, are under **CSRF** below.
- **One origin, and the `__Host-` name.** Serve the console and its API on one origin, and keep the default
  access cookie name. With `secureCookies` on and `accessCookiePath` `/`, that name is
  `__Host-platform_access_token`, and a browser accepts a `__Host-` cookie only if it is `Secure`, has
  `Path=/` and has no `Domain`. Setting `platform.cookies.accessTokenName` opts out of that prefix: the
  name you give is used as written. `SameSite=Strict` does not stop a request from a sibling subdomain, which
  is same-site; `PlatformOriginGuard` does, since it refuses a state-changing `same-site` request unless its `Origin` (else
  its `Referer`'s origin) is listed in `trustedOrigins`. The refresh and MFA temp cookies are scoped to a path,
  so they cannot carry the `__Host-` name, and an access cookie without it (a custom `accessTokenName`,
  `secureCookies` off, or an `accessCookiePath` other than `/`) is exposed the same way. A sibling subdomain can set a cookie of the same
  name with a parent `Domain` and a longer path. The browser sends that one first, and a cookie parser that
  keeps the first value of a repeated name, as `cookie-parser` does, hands the library the sibling's. Do not serve the console under a parent domain
  whose other subdomains you do not trust.
- **CORS.** Do not combine cookie delivery with an `Access-Control-Allow-Origin` that echoes back any
  request origin, together with `Access-Control-Allow-Credentials: true`, on the platform routes. A page on
  another site sends none of the `SameSite=Strict` cookies, but a page on a sibling subdomain is same-site:
  its `GET /platform/me` carries them and passes the origin check, which does not look at safe methods, so
  the echo would let that page read the response, and neither `SameSite` nor the origin check stops it. A
  browser refuses the wildcard `*` when credentials are allowed. The library sets no CORS header; list in
  the CORS configuration only the origins that appear in `platform.trustedOrigins`.
- **Account status and the second factor, on every request.** `platform.checkStatus` (default `true`) makes
  `JwtPlatformGuard` read the administrator's stored status on every request, with no cache, so a suspended or
  banned administrator is refused with the status code at once instead of when the token expires. `false` skips
  that read, trading freshness for one store read per request. A session that is enrolled in MFA and has not
  cleared its challenge is refused with `403 auth.mfa_required` under both policy values.
  `platform.mfa: 'required'` also refuses an administrator who has not enrolled with
  `403 auth.mfa_enrollment_required`, on the guard, on `AuthTokenVerifierService.verifyAccessToken` for the platform plane, and when a
  WebSocket ticket is issued or redeemed. The routes an administrator needs in order to enrol carry
  `@AllowMfaEnrollment()`; a route of yours takes the same decorator. The token carries no claim for this: the answer to login and to `GET /platform/me`
  carries `mfaEnrollmentRequired`, and `POST /platform/mfa/disable` answers `403 auth.forbidden` while the policy is
  `'required'`. `verifyAccessToken` takes `allowMfaEnrollment` (default `false`) for a route that is an enrolment route.
- **What is set.** Login sets an access cookie and a refresh cookie and answers `{ admin }`
  (`PlatformCookieAuthResponse`); with MFA it answers `{ mfaRequired: true }`
  (`PlatformCookieMfaRequiredResponse`) and sets a 300-second `platform_mfa_temp_token` cookie, which
  `POST /platform/mfa/challenge` reads (the body is `{ code }` only; a `mfaTempToken` field is refused with
  `400 auth.validation`). Refresh rotates from the refresh cookie. Logout, `DELETE /platform/sessions`,
  MFA enable and MFA disable clear all three cookies, with the same name, path and attributes they were set with,
  **only when the request succeeded**: a wrong MFA code, a lockout, a refused body or a store that could not write
  answers its error and leaves the cookies, because the session is still alive on the server and the client must
  be able to retry. The temp-token cookie is also cleared when the challenge answers `auth.mfa_temp_token_invalid`
  (it can never work again) and kept on a wrong code or a lock.
- **Attributes.** `HttpOnly`, `SameSite=Strict`, host-only (no `Domain`), `Secure` when `secureCookies` is on.
  The refresh cookie lives `jwt.refreshExpiresInDays`, or `jwt.absoluteSessionLifetimeDays` when that cap is
  on and shorter; with the cap off (`0`) it lives `jwt.refreshExpiresInDays`.
  The defaults are `platform_access_token` on `/`, `platform_refresh_token` on `/<routePrefix>/platform` and
  `platform_mfa_temp_token` on `/<routePrefix>/platform/mfa`; the access cookie is `__Host-platform_access_token`
  when `secureCookies` is on and its path is `/`. `refreshCookiePath` must cover `platform/refresh` and
  `platform/logout`, and no platform cookie may share a name with a dashboard cookie: both fail at boot.
  The library cannot see a Nest global prefix (`app.setGlobalPrefix('api')`) or a version segment, so under
  one **write the whole path** in `refreshCookiePath` and `mfaTempCookiePath` (for example `/api/auth/platform`
  and `/api/auth/platform/mfa`), as the dashboard's `refreshCookiePath` asks; the defaults are written for no
  prefix and a browser would not send them to the prefixed routes. Boot refuses a path that does not reach into
  the routes that read the cookie: it must contain a leading part of them (`/auth/platform/refresh` misses
  logout, and `/api/auth/platform` is accepted). A path that is only the prefix (`/api`) is refused, because
  the library cannot see the prefix and cannot tell it from a mistake. A path that boots is not proof that the
  browser sends the cookie where you serve the route.
  The default names are exported from `@bymax-one/nest-auth/shared`.
- **What is read.** In cookie delivery only the access cookie authenticates (an `Authorization` header is
  ignored) and only the refresh cookie refreshes (a body token is ignored). The planes stay apart: a dashboard
  cookie never authenticates a platform route and the reverse. The dashboard `POST /mfa/challenge` refuses a
  platform temp token with `401 auth.mfa_temp_token_invalid` before anything is spent, so the token still
  completes on `POST /platform/mfa/challenge`; in bearer delivery that route answers it with the token pair in the body.
- **CSRF.** The cookies are `SameSite=Strict`, and `PlatformOriginGuard` adds a second, independent check on
  every state-changing platform request in cookie delivery (GET, HEAD and OPTIONS write nothing and pass
  unchecked). It accepts a request whose `Sec-Fetch-Site` is `same-origin` or `none`, and refuses `cross-site` always. A `same-site` request (a sibling subdomain) and a request without
  `Sec-Fetch-Site` are accepted only when their `Origin`, or else the origin of their `Referer`, is in
  `trustedOrigins`; with neither, or with any other `Sec-Fetch-Site` value, they are refused. In cookie delivery
  this check replaces the dashboard's `cookies.trustedOrigins` check on the platform routes, so that list is
  not asked for a second time; in bearer delivery the dashboard check applies. The answer is `403 auth.untrusted_origin`. A state-changing request with a body
  must be JSON (`415` otherwise, on every platform route, refresh and logout included), so a plain HTML form cannot reach a route. The library does not derive an
  origin from the `Host` header: list your console's origin. `JwtPlatformGuard` applies the same origin check
  (not the JSON requirement, which is `PlatformOriginGuard`'s alone), so a route you guard yourself is covered
  against a cross-site request, and in bearer delivery `JwtPlatformGuard` adds no check.
- **Requires `cookie-parser`.** The platform plane reads `req.cookies`. The library cannot see whether a parser
  is mounted, so in cookie delivery it logs one warning at boot. Without a parser a login still answers `200` and sets its
  cookies (it reads none), but `me` answers `401 auth.token_invalid`, refresh `401 auth.refresh_token_invalid` and a
  challenge `401 auth.mfa_temp_token_invalid`, so a session can never be used; logout answers `204`.
- **The Next.js helpers** do not manage these cookies: they forward the whole
  `Cookie` header and clear only the three dashboard cookies they were configured with.

The rationale for refreshing from a cookie on this plane: a browser console that holds its refresh token in
script-readable storage gives an XSS the whole session, and the cookie plus the origin check removes that
without making the route reachable from another site.

**A store holds one plane.** The first client built over a store claims it for its plane, and a
client of the other plane throws `AuthTokenStorePlaneError` (`code: 'token_store_plane_mismatch'`),
so a console and a dashboard in one app need two stores, each with its own keychain entry.

```tsx
import { createPlatformAuthClient, createMemoryTokenStore } from '@bymax-one/nest-auth/client'
import {
  PlatformAuthProvider,
  usePlatformAuth,
  usePlatformSession
} from '@bymax-one/nest-auth/react'

const platform = createPlatformAuthClient({
  baseUrl: 'https://api.example.com',
  tokenStore: createMemoryTokenStore() // back it with the keychain in a real console
})

function SignIn() {
  const { login, mfaChallenge } = usePlatformAuth()
  const submit = async (email: string, password: string, askForCode: () => Promise<string>) => {
    const result = await login({ email, password })
    // The challenge token goes straight to `mfaChallenge`; keep it nowhere else.
    if ('mfaRequired' in result) await mfaChallenge(result.mfaTempToken, await askForCode())
  }
  return <SignInForm onSubmit={submit} />
}

function Console() {
  const { admin, status } = usePlatformSession()
  return status === 'authenticated' ? <Dashboard admin={admin} /> : <SignIn />
}

export const App = () => (
  <PlatformAuthProvider client={platform} onSessionExpired={() => navigateToSignIn()}>
    <Console />
  </PlatformAuthProvider>
)
```

`login` returns the MFA challenge unchanged and stores nothing. `logout` ends the local session even when the server cannot be reached, and still
rejects so you can say so. The provider has no revalidation timer; call `refresh()` from
`usePlatformSession()` when you want one, and route to sign-in from `onSessionExpired`. `revokeAllSessions()` ends every session of the administrator on the server and leaves the store as
it is, but the tokens in it are dead: the server refuses the access token at once, and the rotation
that follows is refused too, which clears the store and reaches `onSessionExpired`; call `logout()`
to clear the store now. MFA is managed with `setupMfa`,
`verifyEnableMfa`, `disableMfa` and `regenerateMfaRecoveryCodes`. `setupMfa` returns the secret, the QR
URI and the recovery codes once, so show them and keep them out of storage. The server ends every
session of the account when MFA is enabled or disabled, this one included, so sign in again after
either.

Build the client once, outside the render, and give each client its own token store. Replacing
the `client` prop makes the provider start over from the loading state, so a client built on every
parent render flashes `loading` on every render. A `logout` called on the context value of a
replaced client still clears a token store the new client shares, and the UI then stays signed in
until the next 401.

---

## 🪝 Auth hooks

`IAuthHooks` is where a host reacts to, or refuses, what the library does. Provide it under the `BYMAX_AUTH_HOOKS` token:

```typescript
extraProviders: [{ provide: BYMAX_AUTH_HOOKS, useClass: MyAuthHooks }]
```

Without one the library registers `NoOpAuthHooks`, which allows every registration and whose `onOAuthLogin` creates an account for an unlinked identity that carries an address, and keeps a link only when the address matches and the provider verified it, or, for a native ID token linked by its subject, when the token carries no `email` claim at all (`context.oauthLogin`). Yours replaces it entirely, and every OAuth sign-in fails without `onOAuthLogin`, so extend `NoOpAuthHooks` to keep it. Its methods are typed to return a value or a promise, so an override can be `async`.

Where the table says **logged**, the call is not awaited: a throw or a rejection is written as `AUTH_HOOK_FAILED` and the operation is unaffected. "Dashboard" and "platform" are the two identity planes.

| Hook                               | When it is called                                                                                                                                                                                                                                                                                                                                                                                        | If it throws                                                                                                                                                                                                                                                              |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `beforeRegister`                   | `register`, before the duplicate-address check and the password policy. `allowed: false` answers `403 auth.forbidden`, without the `reason`; `modifiedData` can set `role`, `status` and `emailVerified` (ignored when verification is required).                                                                                                                                                        | The registration fails with what was thrown.                                                                                                                                                                                                                              |
| `afterRegister`                    | `register`, after the account and its tokens exist. Not for OAuth or invitations.                                                                                                                                                                                                                                                                                                                        | Logged.                                                                                                                                                                                                                                                                   |
| `beforeLogin`                      | Dashboard password login, after the lockout check and before the account is looked up. Not platform login.                                                                                                                                                                                                                                                                                               | The login fails with what was thrown; no failed attempt is counted and `onLoginFailed` is not called.                                                                                                                                                                     |
| `afterLogin`                       | A dashboard password or OAuth sign-in that needs no MFA, a platform password login that needs no MFA, a completed MFA challenge on either plane, and `issueTokensForUserId`. Not `register`, not the invitation acceptance routes.                                                                                                                                                                       | Logged.                                                                                                                                                                                                                                                                   |
| `onLoginFailed`                    | A refused dashboard password login: `locked_out`, `invalid_credentials`, `account_blocked` or `email_not_verified`.                                                                                                                                                                                                                                                                                      | Logged.                                                                                                                                                                                                                                                                   |
| `onLockout`                        | The one dashboard login failure that reaches the threshold and locks the identifier. Attempts after it, parallel ones included, are answered as locked and do not call it.                                                                                                                                                                                                                               | Logged.                                                                                                                                                                                                                                                                   |
| `afterLogout`                      | A dashboard logout that completes and can name its owner, the retry of a failed attempt included (once for sequential retries; concurrent attempts can repeat it).                                                                                                                                                                                                                                       | Logged.                                                                                                                                                                                                                                                                   |
| `afterPlatformLogout`              | The same, for a platform logout. A platform logout does not call `afterLogout`.                                                                                                                                                                                                                                                                                                                          | Logged.                                                                                                                                                                                                                                                                   |
| `onRefreshTokenReuseDetected`      | A consumed refresh token is replayed after its grace window and its family has been revoked, on either plane, when the owner is known.                                                                                                                                                                                                                                                                   | Logged.                                                                                                                                                                                                                                                                   |
| `afterMfaEnabled`                  | MFA enrolment is committed, on either plane.                                                                                                                                                                                                                                                                                                                                                             | Logged.                                                                                                                                                                                                                                                                   |
| `afterMfaDisabled`                 | MFA is removed by the user or by `resetMfa`, on either plane. `resetMfa` passes an empty `ip` and `userAgent`.                                                                                                                                                                                                                                                                                           | Logged.                                                                                                                                                                                                                                                                   |
| `afterMfaRecoveryCodesRegenerated` | Recovery codes are regenerated, on either plane.                                                                                                                                                                                                                                                                                                                                                         | Logged.                                                                                                                                                                                                                                                                   |
| `onNewSession`                     | Every dashboard session recorded under `sessions.enabled`, new device or not; not on token rotation.                                                                                                                                                                                                                                                                                                     | Logged.                                                                                                                                                                                                                                                                   |
| `onSessionEvicted`                 | The session limit evicted a session, with the evicted session's full hash.                                                                                                                                                                                                                                                                                                                               | Logged.                                                                                                                                                                                                                                                                   |
| `onSessionsRevoked`                | Refresh sessions were revoked, on either plane, for any reason (see below).                                                                                                                                                                                                                                                                                                                              | Logged.                                                                                                                                                                                                                                                                   |
| `afterEmailVerified`               | `verifyEmail` confirms an address. The user passed is the record read before the change, with `emailVerified` set to `true`.                                                                                                                                                                                                                                                                             | Logged.                                                                                                                                                                                                                                                                   |
| `afterPasswordReset`               | A password reset, by any method, has stored the new password and revoked the sessions. Skipped if the account cannot be read back.                                                                                                                                                                                                                                                                       | Logged.                                                                                                                                                                                                                                                                   |
| `onOAuthLogin`                     | The OAuth callback, once the provider profile is fetched. It returns `create`, `link` or `reject`.                                                                                                                                                                                                                                                                                                       | The callback fails (an `AuthException` follows `errorRedirectUrl` when one is set). Returning nothing, or not implementing it, answers `auth.oauth_failed`.                                                                                                               |
| `afterInvitationAccepted`          | An invitation creates the account: invitation acceptance, workspace invitation signup, or a workspace invitation completed by an OAuth sign-in that created the account. It runs once the account's session is issued: a failure to issue it answers the request with an error and runs no hook, with the account created and the token spent. Not when a signed-in user accepts a workspace invitation. | Logged.                                                                                                                                                                                                                                                                   |
| `beforeWorkspaceCreate`            | Before a workspace is written: workspace creation, and acceptance of an invitation that creates the workspace. On an invitation signup the account does not exist yet: `context.accountPending` is `true` and the user is provisional, with an empty `id`. `allowed: false` answers `403 auth.forbidden` with the `reason`.                                                                              | The creation is refused with what was thrown.                                                                                                                                                                                                                             |
| `onWorkspaceEvent`                 | A workspace or membership change has committed, or an invitation was sent, resent, revoked or accepted; also `access.denied` (rate-limited) and `workspace.switched`. A bootstrap acceptance that creates the workspace reports `workspace.created`, and `invitation.accepted` as every acceptance does.                                                                                                 | Logged.                                                                                                                                                                                                                                                                   |
| `beforeAccountDeletion`            | `POST /account/delete`, after the caller re-proves who they are and before anything is changed. It returns a `BeforeAccountDeletionResult`; `allowed: false` answers `403 auth.forbidden` with the `reason`, so keep it free of anything sensitive.                                                                                                                                                      | The deletion is refused with what was thrown, and nothing is changed.                                                                                                                                                                                                     |
| `afterAccountDeletion`             | `POST /account/delete` and `AuthAccountAdminService.deleteUser`, once the memberships, the sessions, the library's own records and the row are gone. It receives a `DeletedAccount`, `{ id, tenantId, email }`, copied before the row went: the place to erase what the host keeps elsewhere.                                                                                                            | Logged; the caller is still answered as deleted.                                                                                                                                                                                                                          |
| `onAccountDeletionScheduled`       | `POST /account/delete` with `accountDeletion.graceDays` above `0`, once the due date is written. It receives a `ScheduledDeletionAccount`, `{ id, tenantId, email, deleteAfter }`, and the request context.                                                                                                                                                                                              | Logged; the caller is still answered `202`.                                                                                                                                                                                                                               |
| `onAccountDeletionCancelled`       | `POST /account/delete/cancel`, or `AccountDeletionService.cancel`, once a scheduled deletion is withdrawn. It receives a `CancelledDeletionAccount`, `{ id, tenantId, email }`, and the request context.                                                                                                                                                                                                 | Logged; the caller is still answered `204`.                                                                                                                                                                                                                               |
| `onEmailChangeLifecycle`           | An address change moved: `requested`, `replaced`, `resent`, `cancelled` (with a `reason` of `user` or `address_taken`) or `confirmed`. It receives an `EmailChangeLifecycleEvent` and the request context, after the work is stored, without being awaited. The event carries the new address, never a token.                                                                                            | Logged; the caller is still answered.                                                                                                                                                                                                                                     |
| `afterProfileUpdated`              | `PATCH /me`, once the name is stored and read back. It receives the updated `SafeAuthUser`, the previous values as `{ name }`, and the request context. A request that sends the name the account already has writes nothing and does not call it.                                                                                                                                                       | Logged; the caller is still answered with the updated account.                                                                                                                                                                                                            |
| `onApiKeyRequest`                  | Every request to a route guarded by `ApiKeyGuard`, refusals included.                                                                                                                                                                                                                                                                                                                                    | Logged. Under `apiKeys.auditMode: 'required'` the call is awaited, and a throw, or no such hook, denies the request.                                                                                                                                                      |
| `onApiKeyLifecycle`                | After `ApiKeyService` wrote a key: `issued`, `rotated` (the new key) or `revoked`, one event per state change written.                                                                                                                                                                                                                                                                                   | Logged; never awaited, so it changes neither the result nor the write.                                                                                                                                                                                                    |
| `onAdminAction`                    | Around every administrative write of the `admin` subpath: `requested` (awaited, before the write), then `succeeded` or `failed`. The event carries the action, the actor, the target, the outcome and a timestamp, never an email, a password or a raw IP address.                                                                                                                                       | Required by the `admin` subpath: with no hook the write answers `503 auth.audit_unavailable`; a hook that throws or takes over 5 s on `requested` answers `503 auth.audit_failed` and the write never runs. After the write the hook is best effort: a failure is logged. |

### Following every revocation

`onSessionsRevoked` is the one hook to implement when the host keeps state per session, such as open sockets or a cache. The more specific hooks in the table still fire beside it.

Ending one session ends its whole sign-in, so `sessionIds` can name more than one session; a logout names the others in a second event.

A logout presenting a refresh token that was already exchanged ends the sign-in that token belonged to, when the session has a family id and the exchange is within one refresh lifetime. Its reason is `logout`, and the second event names the presented token, which was no longer a session. It is not reported as reuse: `onRefreshTokenReuseDetected` does not fire, since a tab holding an old token and signing out is not theft. When a read that names the account fails, the logout rejects and leaves the sign-in for a repeated logout, which ends and announces it; the access tokens already issued to the sign-in are refused when its family id was read.

It receives `{ userId, tenantId?, plane, reason, sessionIds? }`. `tenantId` is absent on the platform plane and for a session record that names none. `sessionIds` holds the SHA-256 hashes of the revoked refresh sessions when the operation names them; when it is absent, the event does not say which sessions ended, so treat any session of that account as possibly revoked.

| `reason`                 | What revoked                                                                                                      | `sessionIds` |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- | ------------ |
| `logout`                 | A logout, on either plane.                                                                                        | Yes          |
| `session_revoked`        | `DELETE /sessions/:id`, or `SessionService.revokeSession` and `revokeOtherSession`.                               | Yes          |
| `other_sessions_revoked` | `POST /sessions/revoke-all`, or `SessionService.revokeAllExceptCurrent` without a `reason`.                       | Yes          |
| `all_sessions_revoked`   | `AuthService.revokeAllSessions`, `PlatformAuthService.revokeAllPlatformSessions` and `DELETE /platform/sessions`. | No           |
| `account_unavailable`    | A refresh that found the account missing or blocked, on either plane.                                             | No           |
| `password_changed`       | A password change. With the current session kept, the ids of the others; with none kept, every one.               | If one kept  |
| `password_reset`         | A password reset, by any method.                                                                                  | No           |
| `mfa_enabled`            | MFA enrolment.                                                                                                    | No           |
| `mfa_disabled`           | MFA removal, by the user or by `resetMfa`, including a reset of an account with no factor.                        | No           |
| `session_evicted`        | The session limit.                                                                                                | Yes          |
| `refresh_reuse`          | A replayed refresh token whose family was revoked, when the owner is known.                                       | If any       |
| `account_deleted`        | `POST /account/delete` and `AuthAccountAdminService.deleteUser`.                                                  | No           |

It runs after the store has deleted the sessions and is not awaited. It also runs when the sessions were deleted but a later write was refused, so the operation can fail after the event. A retried or repeated operation can report the same account again: handle it idempotently. A revocation that can name no account is not reported.

### Deleting an account

`controllers.accountDeletion: true` mounts `POST /account/delete`, through which a signed-in caller deletes their own account. It is opt-in, and the module refuses to boot unless your `IUserRepository` implements `delete`. The account and its tenant come from the access token, never the body. A suspended workspace the caller solely owns can be transferred but not deleted by the request: see `docs/workspaces.md`.

The caller re-proves who they are: with `{ password }`, which counts toward the same lockout as the other re-proof routes, or, for an account with no password, by a sign-in moments ago (`auth.reauthentication_required` otherwise). Then the steps run in this order, and each refusal stops the ones after it:

1. `beforeAccountDeletion` may refuse (`403 auth.forbidden`).
2. With workspaces enabled, every membership is removed; the only owner of an active or suspended workspace is refused with `409 auth.last_owner` and nothing is removed.
3. Every session is revoked (`onSessionsRevoked` with `account_deleted`), which also ends every access token already issued.
4. The library's own records of the account are dropped: a pending MFA enrolment, the one-time codes of a pending email verification or password reset, the tenant's pending invitation addressed to the account's e-mail (with `controllers.invitations`), and the cached account status.
5. `IUserRepository.delete` removes the row, or anonymises it. A hard delete frees the address for a new registration; an anonymised row that keeps the address keeps it taken. Either way `findById` and `findByEmail` must stop returning the account.
6. Every session is revoked once more (`onSessionsRevoked` with `account_deleted` again, so the handler must accept a repeat), so a sign-in that finished before the row went is ended too. A failure of this second pass only logs. A sign-in that read the row before step 5 and issues its session after this pass is not ended by either pass, but it is bounded: its refresh is refused with `auth.token_invalid` because the account is not found (and its sessions end), and its access token is refused at the first status check that reads the account, which is normally right after the removal and at the latest when a cached status expires (`userStatusCacheTtlSeconds`), because a check that read the row before the removal can fill the cache after it is dropped and the drop is best effort.
7. The answer is `204` with the auth cookies cleared, and `afterAccountDeletion` is told, without being awaited.

`GET /account/deletion` answers what a deletion would meet, for a screen that shows it before the user tries: `{ "status": "none", "deleteAfter": null, "graceDays": 0, "blockingWorkspaces": [{ "id", "name", "status" }] }`. `blockingWorkspaces` lists the workspaces the account solely owns, at most 100: the ones step 2 would refuse with `auth.last_owner`. A workspace already pending deletion does not block and is not listed. With workspaces disabled the list is empty. The read changes nothing and asks for no re-proof.

To settle the workspaces step 2 would refuse, send them in the same request: `{ "password": "...", "workspaces": [{ "workspaceId": "w1", "action": "transfer", "toUserId": "u2" }, { "workspaceId": "w2", "action": "delete" }] }` (at most 100 entries). `transfer` makes `toUserId`, who must be an active member of that workspace, an owner next to the caller; `delete` schedules the workspace's deletion, which needs the right to delete it. Every workspace in `blockingWorkspaces` must be named: if one is missing the answer is `409 auth.last_owner` with `details.workspaces` listing the unnamed ones, and nothing is changed, not even the entries that were named. The targets and rights of all entries are checked before the first one is applied, and an entry naming a workspace that no longer blocks is skipped. A transfer keeps both users as owners, so if a later step fails the caller is still a co-owner and a retry completes. The list of blocking workspaces is read through a bounded number of pages; a store that keeps answering with filtered-out rows ends the read there, and one that repeats a cursor is refused with `auth.internal`.

A deletion that fails before step 5 leaves the account in place, and a retry completes it. With `events.mode: 'required'` a store that refuses the `account_deleted` event answers `503 auth.service_unavailable` after step 5: the row is gone and `afterAccountDeletion` was told, but the controller does not reach the cookie clearing, so the browser keeps cookies whose sessions are revoked; a retry with the same access token answers `401 auth.token_invalid`, and the caller signs in or clears the cookies. A logout that the store refuses behaves alike: the sessions are revoked, the cookies stay but no longer work, and a retry clears them without a second event. The deletion does not revoke the API keys the account created; revoke them in your own flow.

### Deleting an account after a grace period

With `accountDeletion.graceDays` above `0` the same `POST /account/delete` schedules the deletion instead of performing it. It needs the three scheduling methods on your `IUserRepository` (`scheduleDeletion`, `cancelScheduledDeletion`, `beginDeletion`), which the module checks at boot, and the two columns `deletionScheduledAt` and `deletionStartedAt`. `beforeAccountDeletion` runs, and the sole-owner check runs before anything is written, so a missing workspace in `workspaces` answers `409 auth.last_owner` with `details.workspaces` and changes nothing. No membership is removed when the deletion is scheduled: they stay until it is finalized, so a cancel finds them in place. Then:

1. Every session is revoked (`onSessionsRevoked` with `all_sessions_revoked`); a failure here stops the request and nothing is scheduled.
2. `scheduleDeletion` writes the due date, `deleteAfter = now + graceDays`, only if the account's status is still the one that was read.
3. The cached account status is dropped and the sessions are revoked once more; both are best effort and only log. Then the entries of `workspaces` are applied. Only after that is the holder mailed through `sendAccountDeletionScheduledNotification`, `onAccountDeletionScheduled` told, and an `account_deletion_scheduled` event recorded.
4. The answer is `202 { "deleteAfter": "<ISO 8601>" }` with the auth cookies cleared. A repeat of the request answers `202` with the stored date and sends no second mail, hook or event, and still revokes the sessions. A refused schedule (`auth.account_state_conflict`, `auth.token_invalid`) and a repeated one apply no entry.

If an entry fails, the date is withdrawn, the entry's own error is answered, and no mail, hook or event goes out; entries applied before it stay applied. If the withdrawal itself fails, it is logged as the operation `scheduled_deletion_withdrawal` and the account stays scheduled: cancel it, then ask again.

From then on the account cannot sign in or use a token (`403 auth.account_pending_deletion`; a sign-in's answer and a refresh's also carry `details.deleteAfter`), whatever its stored `status` says; the library never writes `status` for this. The account's API keys keep working until the deletion runs. A suspended or banned account keeps that status: a ban neither stops the deletion nor is lifted by a cancel.

**Cancelling.** `POST /account/delete/cancel` takes `{ email, password, mfaCode? }` (and `tenantId` where your resolver asks for it) and answers `204`; the account holds no session, so it proves itself the way a sign-in does. The e-mail is canonicalized, a locked address is refused before any hash is computed, and an unknown address, an account with no password and a wrong password all answer `401 auth.invalid_credentials` after the same work, each counting toward the sign-in lockout, the same bucket `POST /login` uses for that address. The route itself is throttled separately, by the `accountDeletionCancel` row. A matching password resets the lockout. `beforeLogin` does not run on this route, so a host that vetoes sign-ins there (an IP list, a CAPTCHA) must guard this route itself; `onLoginFailed` and `onLockout` do run. For an account with a second factor, a missing `mfaCode` answers `403 auth.mfa_required` (not counted anywhere) and a wrong one `401 auth.mfa_invalid_code`, counted by the same MFA attempt limit as the sign-in challenge and not toward the password lockout; a recovery code is spent as at sign-in. Cancelling an account with nothing scheduled answers `204` and changes nothing; an account removed in between answers `401 auth.token_invalid`, and a second-factor change in flight can answer `409 auth.mfa_state_conflict`; a recovery code refused with that `409` stays claimed for a short while, so retry with a TOTP code or another recovery code. A recovery code the proof accepts is spent even if the cancel then fails. A recovery code is spent, and a secret under a retired key re-encrypted, on an account whose deletion is scheduled, whatever its status; with nothing scheduled, a blocked status still refuses a recovery code with its own error, and a row whose final deletion began answers `409 auth.account_state_conflict`. The route is mounted with `controllers.accountDeletion` whatever `graceDays` is, so an account scheduled before a change to `0` can still cancel.

**An account with no password** (one that signed up through a provider) cannot prove itself with one, so it sets a password through the password reset, which works while a deletion is scheduled and opens no session, and then calls the route. With a second factor the reset alone is not enough: the code is still required.

**Finalizing.** The library runs no timer. Your own job calls `AccountDeletionService.finalizeDue({ id, tenantId })` for the accounts whose `deletionScheduledAt` has passed (the repository's own query) and receives `'deleted'`, `'not_found'`, `'not_scheduled'`, `'not_due'` or `'blocked'`. It claims the account with `beginDeletion`, so two workers produce one winner, then finishes with the code the immediate deletion uses. `'blocked'` means the account has become the only owner of a workspace since it was scheduled; if that happens after the claim, the account cannot be cancelled and the call finishes when repeated once the workspace is resolved. If the row was removed and the call then died, a retry answers `'not_found'` and neither the second revocation nor `afterAccountDeletion` runs. Neither the cancel service method nor `finalizeDue` carries `context.actor` into the recorded event. Lowering `graceDays` to `0` does not touch an account already scheduled: it still finalizes through `finalizeDue`, which needs `beginDeletion` whatever the setting.

### Changing the display name

`controllers.profile: true` mounts `PATCH /me` with the body `{ "name": "..." }`, through which a signed-in caller renames their own account. It is opt-in, and the module refuses to boot unless your `IUserRepository` implements `updateProfile`. The account and its tenant come from the access token, never the body. The name follows the bounds of registration (2 to 128 characters), and the route is limited to 10 requests a minute (`profileUpdate`).

The answer is the updated account, the same body as `GET /me`. A request that sends the name the account already has is a success that writes nothing and calls no hook. Otherwise `afterProfileUpdated` is told, without being awaited, with the account as stored and the previous name.

### Sending mail in the account's language

When your `IUserRepository` implements `getLocale`, the library reads it before it sends a message about an existing account (the verification code, the password-reset token or code, the password-changed notice, the email-change request and notice, and the MFA notices) and passes the tag as the trailing `locale` argument of that `IEmailProvider` call. A repository that throws, or that answers anything but a well-formed BCP 47 tag of at most 35 characters, sends the message with no locale: the message is never held back for a language. An invitation goes to an address that has no account yet, so it carries none. A platform administrator has no repository to read, so those notices carry none either.

---

### Describing what the server offers

A client has to know which screens to draw before anyone signs in: whether to offer registration, a password reset, MFA enrolment or a social button, and how long a one-time code is. `AuthCapabilitiesService.describeCapabilities()` answers that synchronously, from the options and the controllers the module mounted. The value is built once at boot and frozen, so every call returns the same object, and it is the same for every caller.

`controllers.capabilities: true` mounts `GET /capabilities` for a client that cannot call the service. It is public, answers `Cache-Control: public, max-age=300` with an `ETag`, answers `304` with no body to a matching `If-None-Match`, and is rate limited to 60 requests a minute per IP (`429 auth.too_many_requests`). It does not carry `no-store`, which the other dashboard routes do. Because a shared cache may store the answer, a host that reflects CORS origins must send `Vary: Origin` on it, or the cache can serve one origin's CORS headers to another. The `etag` member of the body is the same digest as the header.

A browser or native client reads the same route through the auth client, on the cookie and the bearer client alike:

```ts
const capabilities = await client.getCapabilities()

// Later: send the tag held, and keep the value when the server answers 304.
const next = await client.getCapabilitiesIfChanged(capabilities.etag)
const current = next ?? capabilities
```

`getCapabilitiesIfChanged(etag)` sends the tag as a quoted `If-None-Match` and resolves `null` on a `304`. A tag that is not the 64 lowercase hexadecimal characters the server issues throws a `TypeError` before any request. Both calls take `{ signal }`. A `304` nobody asked for, and a body whose `schemaVersion` is not `1` or that is not an object, reject with an `AuthClientError` of status 502. The value is validated only by its `schemaVersion`; the other fields are rendering hints, so the server keeps the authority over what it accepts.

A feature reports `enabled: true` only when the controller that serves it is mounted, never from its option alone. `registration` and `emailVerification` follow the auth controller: while it is not mounted they report `enabled: false` and their other members are `null`. `passwordChange` follows the password-reset controller, because one controller serves both routes. `profile` and `preferences` report off until the routes behind them exist. The body carries `schemaVersion: 1`; a member is added without bumping it and an existing one is never reshaped without one.

Withheld on purpose, because each one helps an attacker more than it helps a screen: cookie names and domains, trusted origins, rate-limit windows, lockout thresholds, session and access-token lifetimes, the API-key header and prefix, OAuth client ids and callback URLs, tenant resolution, the platform role hierarchy, whether service API keys or the platform plane are configured, and every secret. `tenants.registry` is exposed: it is `true` when a tenant registry is bound and `tenants.mode` is not `off`, so a screen can tell whether `tenants/probe` can be relied on, and it says nothing else about the mode. A test serializes the value for a configuration whose every secret is a known marker and fails if one appears, and another fails when an option is added without a decision to expose or withhold it.

### Reporting to `@bymax-one/nest-core`

With the core capabilities enabled (`BymaxCoreModule.forRoot({ capabilities: { enabled: true } })`), this package reports what it has on, as `@bymax-one/nest-core` collects it. No option is needed: the module registers its contributor, and a host that does not run the core capabilities never reads it. `BYMAX_AUTH_CAPABILITIES` lists the names and `BymaxAuthCapabilityName` is their type. The contribution holds names and on/off flags, never an option value or a secret.

| Name                          | Enabled when                                                            | In the public document |
| ----------------------------- | ----------------------------------------------------------------------- | ---------------------- |
| `auth`                        | always: the module is registered                                        | no                     |
| `auth.registration`           | the auth controller is mounted                                          | yes                    |
| `auth.passwordReset`          | `controllers.passwordReset` is on                                       | yes                    |
| `auth.oauth`                  | `controllers.oauth` is on and a provider can finish a flow              | yes                    |
| `auth.oauth.centralCallback`  | `controllers.oauth` is on and `oauth.centralCallback.enabled` is `true` | no                     |
| `auth.invitations`            | `controllers.invitations` is on                                         | yes                    |
| `auth.emailChange`            | `controllers.emailChange` is on                                         | yes                    |
| `auth.accountDeletion`        | `controllers.accountDeletion` is on                                     | yes                    |
| `auth.profile`                | `controllers.profile` is on                                             | yes                    |
| `auth.workspaces`             | `controllers.workspaces` is on and the `workspaces` group is set        | yes                    |
| `auth.workspaces.invitations` | `auth.workspaces`, and `controllers.workspaceInvitations` is on         | yes                    |
| `auth.mfa`                    | `controllers.mfa` is on                                                 | no                     |
| `auth.sessions`               | `controllers.sessions` is on                                            | no                     |
| `auth.platform`               | `controllers.platform` is on                                            | no                     |
| `auth.apiKeys`                | `apiKeys.enabled` is `true`                                             | no                     |
| `auth.rateLimit`              | `rateLimit.enabled` is `true`                                           | no                     |
| `auth.emailVerification`      | the auth controller is mounted and `emailVerification.required` is on   | no                     |

The core document is assembled for any reader, so a name marked "no" in the table reaches an administrator's runtime description only. This package's own `GET /capabilities` route is a separate opt-in that the host chose with `controllers.capabilities`, and it can say what the core document leaves out. The contribution does not depend on that route.

## 🔑 Service API keys (machine callers)

For a caller that is a program, not a person: an automation service, a build agent, a partner
integration. A key is stored only as a peppered HMAC digest, carries a set of scopes, is checked
by a guard that has no dependency on user sessions, and every guarded request — refused ones
included — reaches an audit hook. Nothing is registered until you opt in.

### Enable it

```typescript
// app.module.ts
import { BYMAX_AUTH_API_KEY_REPOSITORY, BymaxAuthModule } from '@bymax-one/nest-auth'

BymaxAuthModule.registerAsync({
  useFactory: () => ({
    jwt: { secret: process.env.JWT_SECRET ?? '' },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    apiKeys: {
      enabled: true,
      // A secret of its own, held apart from the database that stores the digests.
      pepper: process.env.API_KEY_PEPPER ?? '',
      // The closed vocabulary: issue() refuses anything else, and so does the startup scan.
      scopes: ['read', 'operate', 'publish-claim', 'admin']
    }
  }),
  extraProviders: [
    // …BYMAX_AUTH_USER_REPOSITORY and BYMAX_AUTH_REDIS_CLIENT as usual
    { provide: BYMAX_AUTH_API_KEY_REPOSITORY, useClass: PrismaApiKeyRepository }
  ]
})
```

The feature is registered by the repository provider **and** `apiKeys.enabled`. Either one alone
fails at startup and says which is missing.

| Option                 | Default         | Meaning                                                                                                                                                                                                                                                                                            |
| ---------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pepper`               | — (required)    | The HMAC key every digest is computed under. As strong as `jwt.secret`, and refused if it equals `jwt.secret` (current or retired), `identifierKey` or an MFA key.                                                                                                                                 |
| `scopes`               | — (required)    | The closed vocabulary: letters, digits and `: . _ -`, up to 64 characters each.                                                                                                                                                                                                                    |
| `header`               | `'x-api-key'`   | Where the key is read from. Never the query string. Lowercased. Never a header the library reads, such as `authorization`, `cookie`, `user-agent`, `origin` or the forwarded-address headers; also avoid one your own `tenantIdResolver` reads.                                                    |
| `prefix`               | `'bak'`         | Literal start of every issued key, for secret scanners. Lowercase letters and digits, 2 to 16, no underscore.                                                                                                                                                                                      |
| `lastUsedFlushSeconds` | `60`            | How often coalesced `lastUsedAt` values are written, in one batch. 1 to 3600.                                                                                                                                                                                                                      |
| `installationScopes`   | `[]`            | Scopes only an installation-level key may hold, a subset of `scopes`. A tenant-owned key cannot be issued with one, and a tenant row that stores one anyway does not hold it (`403 auth.api_key_scope_insufficient`).                                                                              |
| `maxActivePerTenant`   | `null`          | At most this many active keys per tenant (1 to 10000); `null` is no limit. `issue` past it answers `409 auth.api_key_limit_reached`; rotation is never refused. Needs `IApiKeyRepository.list`. The count and the write are not atomic, so concurrent issues can overshoot a little: a soft limit. |
| `auditMode`            | `'best-effort'` | `'required'` awaits the audit hook and **denies** the request if it throws, and startup refuses it when the registered hooks plainly lack `onApiKeyRequest`. See [Audit](./docs/service-api-keys.md#audit).                                                                                        |

### Protect a route

```typescript
// videos.controller.ts
import { Controller, Get, Post } from '@nestjs/common'
import { CurrentApiKey, ServiceKey } from '@bymax-one/nest-auth'
import type { ApiKeyPrincipal } from '@bymax-one/nest-auth'

@Controller('videos')
export class VideosController {
  @ServiceKey('read')
  @Get()
  list(@CurrentApiKey() key: ApiKeyPrincipal) {
    // key.id, key.label and key.scopes — and nothing secret.
    return { caller: key.label }
  }

  @ServiceKey('operate', 'publish-claim')
  @Post()
  publish() {
    // The key must hold BOTH scopes.
  }
}
```

`@ServiceKey(...scopes)` does three things in one decorator so they cannot be separated by
mistake: it declares the scopes, it lets the route past `JwtAuthGuard` and `JwtPlatformGuard`
(which skip a route carrying the public marker), and it binds `ApiKeyGuard`. **"Public" here
means "not a user route", never "unauthenticated"**: the key guard refuses a missing or invalid
key on every request, even with a global `JwtAuthGuard` registered.

- A key must hold **all** the scopes a route declares. There is no wildcard and no hierarchy:
  `admin` does not imply `read`, so grant both.
- `@ServiceKeyAny(...scopes)` (and `@ApiKeyAnyScope(...scopes)` beside your own `ApiKeyGuard`)
  declares scopes of which the key must hold **at least one**, so a route readable by a `read` key or
  an `operate` key needs no convention that grants every operating key `read`. Stacked with
  `@ServiceKey(...)` on one route, the key needs all of the first set **and** one of the second;
  a key that fails either gets `403 auth.api_key_scope_insufficient`, and the audit event names both
  sets (`requiredScopes`, `anyOfScopes`). An empty `@ServiceKeyAny()` throws when the decorator is
  applied. There is still no hierarchy and no wildcard.
- The most specific declaration wins: a method's `@ApiKeyScopes` replaces its class's, and the same
  holds for the any-of set, each judged on its own.
- **A route with no scope declaration is refused** (`403 auth.forbidden`) before any credential
  is read, so a forgotten declaration cannot become an open route. If you bind `ApiKeyGuard`
  globally, every route without a declaration is refused: that is the strict mode.
- A scope outside `apiKeys.scopes` stops the application at startup, not at the first request.
- Verification attaches `request.apiKey` and never `request.user`, so no user-session guard can
  mistake a machine for a person.

### Issue, revoke and rotate

The library mounts no controller: the admin surface is yours, and `ApiKeyService` is the
mechanism behind it.

```typescript
// keys-admin.controller.ts
import { Body, Controller, Delete, Param, Post } from '@nestjs/common'
import { ApiKeyService, JwtAuthGuard, Roles, RolesGuard } from '@bymax-one/nest-auth'
import { UseGuards } from '@nestjs/common'

@Controller('admin/keys')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class KeysAdminController {
  constructor(private readonly keys: ApiKeyService) {}

  @Post()
  async issue(@Body() body: { label: string; scopes: string[] }) {
    const { key, record } = await this.keys.issue(body)
    // `key` is the plaintext. It is returned this once and cannot be retrieved again.
    return { key, record }
  }

  @Post(':id/rotate')
  rotate(@Param('id') id: string) {
    // The old key keeps working for an hour so the caller can switch without downtime.
    return this.keys.rotate(id, { overlapSeconds: 3600 })
  }

  @Delete(':id')
  revoke(@Param('id') id: string) {
    return this.keys.revoke(id)
  }
}
```

- `issue({ label, scopes, expiresAt? })`: the label is 1 to 128 characters with no control
  characters, `expiresAt` must be in the future, and every scope must come from the vocabulary.
  Failures answer `auth.validation`.
- Several active keys may share one label. **Rotation is that rule, not a special case**:
  `rotate(id, { overlapSeconds })` issues a second key with the same label and scopes, then
  retires the first after the overlap (`0` retires it at once; the maximum is
  `API_KEY_MAX_OVERLAP_SECONDS`). The new key is issued before the old one is retired,
  so a failure in between leaves both valid rather than neither. A revoked or expired key is
  not rotated (`auth.api_key_not_found`): that would re-issue access nobody holds.
- `list({ state?, label?, scope?, cursor?, limit? })` pages the keys, newest first, each with a derived
  `state` (`active`, `expired` or `revoked`, judged at the service clock; a key inside its rotation
  overlap is `active`, and a revoked key is `revoked` even when its expiry has also passed). `state`
  defaults to `active`, `limit` to 25 and is refused above 100. `get(id)` reads one key
  (`auth.api_key_not_found`). Neither returns a digest. `list` needs the optional `IApiKeyRepository.list`; without it the call answers
  `501 auth.feature_not_configured`.
- `list` also takes `level` (`installation` or `tenant`), `tenantId` and `workspaceId`, and
  `forTenant(tenantId)` returns a `{ list, get, issue, revoke, rotate }` surface confined to one
  tenant: another tenant's key and an installation-level key answer `404 auth.api_key_not_found`, like
  an unknown id. Its `issue`, `revoke` and `rotate` take a required `actor`, since a tenant-owned key
  is never managed anonymously, and a tenant-owned key from `issue` or `rotate` is read back and
  revoked when the repository did not store its `tenantId` or its `workspaceId`. A key
  without a `tenantId` is installation-level (`ApiKeyLevel`); `workspaceId` is informational inside the
  tenant. The surface is `TenantApiKeys`, its filters are `TenantListApiKeysParams` and its inputs are
  `TenantIssueApiKeyInput` and `TenantRotateApiKeyInput`. See
  [Ownership](./docs/service-api-keys.md#ownership).
- **Isolation is the handler's job.** `request.apiKey` carries `tenantId`, `workspaceId` and `level`; a
  handler behind a key filters its data by `request.apiKey.tenantId`, and only `level: 'installation'`
  reads across tenants. Without a `tenantIdResolver` a tenant-owned key is admitted on any route whose
  scopes it holds. Add the two nullable `tenantId` and `workspaceId` columns to the key table, with no
  backfill, **before** the first tenant-owned key is issued. A repository whose pages do not
  finish within the page budget (`limit + 1` pages) makes `issue` answer `500 auth.internal`. A `tenantId` that starts with `~` is
  refused at issue and at rotate (`400 auth.validation`), because the library keeps that prefix for the rate-limit subjects of keys without a tenant
  and of platform operators; a key already stored under such a tenant is still listed and revoked, but cannot be rotated: re-issue it
  under another tenant. `AuthRateLimitIdentity` does not name it.
- `revoke(id)` takes effect on the very next request: the row is read on every request, and
  there is no verification cache.

Everything else is in [Service API keys: reference](./docs/service-api-keys.md):

- **The repository** you implement (`IApiKeyRepository`): what each method must guarantee.
- **How a key is stored and checked**: `bak_<keyId>_<secret>`, only `HMAC-SHA-256(pepper, secret)`
  is stored, every key takes the same steps and every refusal answers `401 auth.api_key_invalid`.
  Changing the pepper makes every issued key unverifiable.
- **Audit**: implement `onApiKeyRequest` on your `IAuthHooks`; it fires for every guarded request,
  refused ones included. With `apiKeys.auditMode: 'required'` a throwing hook denies the request.
- **Logs and rate limiting**: the library never logs the key, but your HTTP logger sits outside it,
  so redact the key header there. Rate limiting is deliberately not built in; use
  `@nestjs/throttler` per address before the guard and per key after it.

## 🗂️ Workspaces (one identity, many workspaces)

For a product where one person belongs to several teams, each with its own role. The identity, its
sessions and its tokens do not change: a workspace role is resolved on each request, for the
workspace that request names, so switching workspace never needs a login and two workspaces can be
open in two tabs at once. Workspaces live inside a tenant. Nothing is registered until you opt in.

### Enable it

```typescript
import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY,
  BymaxAuthModule
} from '@bymax-one/nest-auth'

BymaxAuthModule.registerAsync({
  useFactory: () => ({
    jwt: { secret: process.env.JWT_SECRET ?? '' },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    workspaces: {
      enabled: true,
      roles: {
        // Denormalized, like `roles.hierarchy`: each role lists every role it includes.
        hierarchy: { owner: ['admin', 'member'], admin: ['member'], member: [] },
        ownerRole: 'owner'
      }
    },
    controllers: { workspaces: true, workspaceInvitations: true }
  }),
  extraProviders: [
    // …BYMAX_AUTH_USER_REPOSITORY and BYMAX_AUTH_REDIS_CLIENT as usual
    { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useClass: PrismaWorkspaceRepository },
    { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useClass: PrismaMembershipRepository }
  ]
})
```

`controllers.workspaces` mounts the routes and needs `workspaces.enabled` and both repositories.
`controllers.workspaceInvitations` also needs an email provider that implements
`sendWorkspaceInvitation`, which the bundled `DefaultAuthEmailProvider` does. The module refuses to
boot when a piece is missing. With
`workspaces.enabled: false`, the default, nothing in this section exists in your application.

You implement two ports: `IWorkspaceRepository` (`createWithOwner`, `findById`, `rename`,
`updateStatus`) and `IMembershipRepository` (`find`, `listForUser`, `listForWorkspace`, `create`,
`changeRole`, `remove`, `removeAllForUser`, `transferOwnership`, `countOwned`, `listSoleOwned`). Every call carries the
tenant and the workspace. The writes that must not race (a role change, a removal, an ownership
transfer) are guarded writes the repository answers atomically, so two requests cannot both remove
the last owner.

### The audit trail

Provide `BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY` with an `IWorkspaceAuditRepository` (`append`, `list`
and, optionally, `listForTenant` and `listAcrossTenants`) to mount `GET workspaces/:workspaceId/audit`
and `WorkspaceAuditService`. It is refused at boot without `workspaces.enabled` and
`controllers.workspaces`. The route answers 404 to a non-member and 403 to a member the `viewAudit`
permission does not name; it takes `from`, `to` (ISO-8601, a window of at most 90 days, 30 by
default), `types` (comma-separated), `actorUserId`, `subjectUserId`, `limit` and `cursor`, which is
bound to the workspace. Each row carries the actor and the subject with their names; an address
appears only to a reader who may `manageMembers`, and is `null` for anyone else.
`createWorkspaceClient(...).listWorkspaceAudit(workspaceId, params?)` reads it: `params` takes the
page (`cursor`, `limit`, the same as the member list), the window (`from`, `to`) and the filters
(`types` as an array, `actorUserId`, `subjectUserId`), and the answer is
`{ items, nextCursor }`. The client does not clamp the query: a `limit` the server
refuses or a window it cannot read is answered with 400. The cursor is bound to the workspace, not to
the filters: keep the same filters while paging, and drop the cursor when a filter changes. When `to`
is omitted the server takes the current time again on every request, so send the same `to` (and
`from`) on every page of one walk.
`WorkspaceAuditService.listForTenant` and `listAcrossTenants` have no route and take no actor: the
application must authorize the caller before it calls them. A read the repository does not
implement answers `auth.feature_not_configured` (501).

The library calls `append` itself for `member.invited`, `invitation.resent` and `invitation.revoked`. It does so after the hook has been told,
without waiting for the port, so a slow or failing port never changes the answer; a failure is logged
as `AUTH_WORKSPACE_AUDIT_APPEND_FAILED`. `access.denied` and `workspace.switched` stay hook-only.

### Exporting the audit trail

`AuthAuditExportService`, exported by `BymaxAuthAdminModule`, walks the trail on the server and yields it row by row, newest first. It mounts no route. It has three methods: `exportWorkspaceAudit` (one workspace), `exportTenantAudit` (one tenant) and `exportPlatformAudit` (every tenant). Each takes the actor and the same window and filters as the read (`from`, `to`, `types`, `actorUserId`, `subjectUserId`) and returns an `AsyncIterable` of the rows the read returns. Without an `IWorkspaceAuditRepository` it answers `auth.feature_not_configured`, and the tenant and platform methods need the repository's `listForTenant` and `listAcrossTenants`.

- **The workspace method checks the caller before the first row and again before every page.** `exportWorkspaceAudit` takes a dashboard administrator of the tenant and checks them against the workspace now: the account must still be an active member holding `viewAudit`, and invited addresses are masked unless that role may `manageMembers`. The check repeats before each page, within the same 30-second bound, and the masking follows the role it returns, so a member removed, banned or demoted while the walk runs gets no further page, or gets the later pages masked. A refusal midway ends the export and closes it `failed`. A revocation takes effect at the next page, not the next row: rows already read may still be yielded. `exportTenantAudit` and `exportPlatformAudit` check the actor's plane and tenant once, at the call, and never again during the walk: the host decides who may call them, and a host that revokes such an administrator while a walk runs must abort its `signal` to stop it. A workspace pending deletion can be exported by its owner only.
- **The call is read once.** Every parameter is read by name, once, and the same copies feed the read and the audit event. A name the call does not know, a symbol key, an accessor, or a filter the object only inherits is refused with `400 auth.validation`, so a misspelt or inherited filter cannot widen an export.
- **The window is checked at the call and fixed for the walk.** `to` defaults to the time of the call and `from` to 30 days before it. The call applies the read's own rules: each end is an ISO-8601 instant that exists, `from` is before `to`, and the window is at most 90 days; anything else answers `400 auth.validation` at once, before anything is recorded. Both ends are then kept as canonical UTC instants, recorded in the audit event and passed on every page, so rows added after the window's end cannot move it. A row appended late with a time inside the window can still appear on a page not yet read.
- **The size is bounded.** `workspaces.maxExportRows` caps the rows. When the trail holds more, the export stops at the cap and the iterator's return value says `truncated: true`; read it with `next()`, since `for await` discards it. A page that keeps no row for the caller while the repository reports more rows ends the walk without `truncated`, and the export then closes with `completed: true`. A repository that answers the cursor it was just given fails the export with `500 auth.internal`, closed `failed`, instead of repeating its rows. Only a cursor equal to the one just sent is detected: a repository that alternates between pages repeats rows up to the cap.
- **Every export is audited.** `auth.workspace_audit.exported` is recorded `requested` before the first row (a host without an `onAdminAction` hook answers `503 auth.audit_unavailable` and no row of the trail is read) and `succeeded` or `failed` when the walk ends. The details carry the window, the names of the filters that narrow the read (an empty `types` narrows nothing and is not named), the row count, `truncated` and `completed`, also when the export closes `failed`, where the count shows how many rows left before the error; never a filter value, an address or a name. A `types` value no trail has is refused on the first page read, after `requested` is recorded, so that export closes `failed` with 0 rows. A consumer that stops early closes `succeeded` with `completed: false`; one that abandons the iterator without closing it leaves only `requested`.
- **A page is bounded in time.** An optional `signal` ends the export before a page, before each row of a page already read and while a page is awaited, and one page waits at most 30 seconds before the export ends with `503 auth.service_unavailable`. Aborting the `signal` does not write the closing event by itself: the record closes `failed` at the next `next()` and `succeeded` with `completed: false` at `return()`.

A CSV over the iterator. A cell that starts with `=`, `+`, `-`, `@`, a tab, a carriage return, a line feed or the full-width form of `=`, `+`, `-` or `@` is read as a formula by a spreadsheet, so it gets a leading quote; every cell is quoted and an embedded quote is doubled.

```ts
// csv-cell
const FORMULA_START = /^[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/u

export function csvCell(value: string | number | boolean | null): string {
  const text = value === null ? '' : String(value)
  const safe = FORMULA_START.test(text) ? `'${text}` : text
  return `"${safe.replace(/"/g, '""')}"`
}

const walk = auditExport.exportWorkspaceAudit({ actor, tenantId, workspaceId, from, to })
const lines = ['at,type,actor,subject']
let step = await walk.next()
while (step.done !== true) {
  const row = step.value
  lines.push(
    [row.at, row.type, row.actor?.name ?? null, row.subject?.name ?? null].map(csvCell).join(',')
  )
  step = await walk.next()
}
const { rows, truncated } = step.value
```

### Options

| Option                               | Default                          | Meaning                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------ | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `roles.hierarchy`, `roles.ownerRole` | — (required)                     | The workspace role hierarchy, separate from the platform's `roles`. It must name the owner role, and the owner must include every other role.                                                                                                                                                                              |
| `permissions`                        | owner only                       | Which roles may `manageWorkspace` (rename), `deleteWorkspace` and `manageMembers`; `viewMembers` defaults to every active member; `viewAudit` (the audit read) defaults to owners.                                                                                                                                         |
| `allowCreate`                        | `true`                           | Whether an identity may create a workspace: a flag, or a function of the user.                                                                                                                                                                                                                                             |
| `maxWorkspacesPerUser`               | `0`                              | Most workspaces one identity may own; `0` is unlimited. The check is advisory under concurrency; the repository's create call receives the value for an exact cap.                                                                                                                                                         |
| `invitationTtlSeconds`               | `604800`                         | How long an invitation stays valid. Up to `2592000`.                                                                                                                                                                                                                                                                       |
| `maxPendingInvitationsPerWorkspace`  | `100`                            | Most pending invitations one workspace may hold.                                                                                                                                                                                                                                                                           |
| `memberEmailVisibility`              | `'managers'`                     | Who sees a member's address in the member list: `'managers'` (the member themself and whoever holds `permissions.manageMembers`) or `'members'` (every member of the workspace; it exposes every member's address to every member). A reader who may not see an address gets `null`, never a partial mask.                 |
| `membershipCacheTtlSeconds`          | `60`                             | How long a resolved membership is cached; `0` always reads the repository. Up to `3600`. A host that changes memberships, or a workspace's status, outside the library must invalidate (`invalidateMembership`, `invalidateWorkspace`) or set `0`; until it does, a cached member is admitted for up to this many seconds. |
| `deletionGraceDays`                  | `14`                             | Days a deleted workspace can be restored; `0` deletes at once.                                                                                                                                                                                                                                                             |
| `maxExportRows`                      | `10000`                          | The most rows one `AuthAuditExportService` export yields, from 1 to 1,000,000; the export then stops and reports `truncated`.                                                                                                                                                                                              |
| `accessDeniedEvents`                 | `{ max: 10, windowSeconds: 60 }` | Bounds the `access.denied` events one account can cause. The access decision is never affected.                                                                                                                                                                                                                            |
| `resolveRequestWorkspace`            | the route                        | Reads the workspace from a request when the host does not carry it in the route. Never from the body.                                                                                                                                                                                                                      |
| `resolveWsWorkspace`                 | `data.workspaceId`               | Reads the workspace a socket message names, from the message body and nothing else.                                                                                                                                                                                                                                        |

`registration: 'invitation-only'` closes sign-up except through an invitation for that exact address
(password registration and the OAuth `create` action answer `403 auth.registration_closed`; the
invitation accept routes stay open; existing accounts keep signing in). Startup refuses the mode unless an
invitation controller is mounted (`controllers.workspaceInvitations` with `workspaces.enabled`, or
`controllers.invitations` with `invitations.enabled`), and names what is missing.

### Protect a route

```typescript
@UseGuards(JwtAuthGuard, UserStatusGuard, WorkspaceGuard)
@Controller('workspaces/:workspaceId/projects')
export class ProjectsController {
  @Get()
  @WorkspaceRoles(ANY_WORKSPACE_MEMBER)
  list(@CurrentWorkspace() workspace: CurrentWorkspaceContext) {
    // workspace.tenantId, workspace.workspaceId, workspace.userId, workspace.role
  }

  @Delete(':id')
  @WorkspaceRoles('admin')
  remove(@CurrentWorkspace() workspace: CurrentWorkspaceContext) {}
}
```

`WorkspaceGuard` is default-deny. In order it: refuses a route that declares neither
`@WorkspaceRoles(...)` nor `@WorkspacePermission(...)` (`403 auth.forbidden`, so a forgotten
decorator closes the route); accepts only a dashboard token, never a platform one; takes the
workspace from the route or `resolveRequestWorkspace`, never the body and never a remembered
default; resolves the caller's membership with the tenant from the token; and checks the role through
the hierarchy. A workspace that does not exist, a deleted one and one the caller is not an active member of
all answer `404 auth.workspace_not_found`, so the answer reveals nothing about which
workspaces exist. An insufficient role answers `403 auth.insufficient_workspace_role`. The owner of a
workspace pending deletion gets `409 auth.workspace_pending_deletion` with `error.details.deletionScheduledFor`
(an ISO-8601 instant, or `null`), and so does every other active member of it; only the owner is admitted, and
only on a route marked `@AllowPendingWorkspace()`. An active member of a suspended workspace, the owner included,
gets `403 auth.workspace_suspended`. The state is revealed only to an active member: a stranger, a removed member and
a pending invitee still get the `404`, byte for byte. The library sets `suspended` only for an operator, through `WorkspaceAdminService.suspendWorkspace`, which ends the cached access itself: a host that sets it by other means, or changes any status
outside the library, must call `WorkspaceAccessService.invalidateWorkspace`, because a warm membership cache keeps admitting members for up to
`membershipCacheTtlSeconds` (a TTL of `0` has no such window). A service takes its workspace from `@CurrentWorkspace()` and never from a
DTO or a query.

A transport with no guard in front of it uses the same decision: `WsWorkspaceGuard` and
`@CurrentWsWorkspace()` for a gateway, `AuthTokenVerifierService.verifyAccessToken(token, { plane:
'dashboard', workspace })` for a stream, and `stampJobContext` with
`WorkspaceAccessService.assertStillAuthorized` for a job that must re-check the caller before it
writes. `workspaceScopedName` builds cache keys and room names that two workspaces cannot share.

### Routes

With `controllers.workspaces: true`; every `:workspaceId` is a path segment, never a body field or a
header.

| Route                                        | Method         | Meaning                                                                                                          |
| -------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------- |
| `workspaces`                                 | GET / POST     | The caller's workspaces (`?include=memberCount` adds each head count) and the last one they switched to / create |
| `workspaces/:workspaceId/access`             | GET            | The workspace and the caller's role in it                                                                        |
| `workspaces/:workspaceId/switch`             | POST           | Record it as the last active one; no token changes                                                               |
| `workspaces/:workspaceId`                    | PATCH          | Rename                                                                                                           |
| `workspaces/:workspaceId/schedule-deletion`  | POST           | Schedule deletion, re-proving the caller with the password                                                       |
| `workspaces/:workspaceId/restore`            | POST           | Undo it within the grace period                                                                                  |
| `workspaces/:workspaceId/members`            | GET            | List members, with each one's name and, to a manager, address                                                    |
| `workspaces/:workspaceId/members/:userId`    | PATCH / DELETE | Change a role / remove a member                                                                                  |
| `workspaces/:workspaceId/audit`              | GET            | The workspace's audit trail, paged, over a bounded time window; only with the audit repository (below)           |
| `workspaces/:workspaceId/leave`              | POST           | Leave                                                                                                            |
| `workspaces/:workspaceId/transfer-ownership` | POST           | Hand ownership over, re-proving the caller                                                                       |

With `controllers.workspaceInvitations: true`: `POST` and `GET workspaces/:workspaceId/invitations`
(invite, list pending), `POST .../invitations/resend` and `.../invitations/revoke`, and the
token-based `POST workspaces/invitations/preview` (public), `.../accept` (the signed-in account the
invitation was addressed to) and `.../accept-signup` (public, creates the account). On these routes
the token travels in a POST body, never in a query string. The one exception is the OAuth sign-in
start, `GET /oauth/:provider?workspaceInvitation=<token>`: it stores only the token's sha256 in the
state record and answers with `Referrer-Policy: no-referrer`. On your accept page, put the token in
the URL fragment and set `Referrer-Policy: no-referrer` there.

A revoke, here and on the tenant's `POST /invitations/revoke`, whose invitation is replaced by a
newer one while it is read or before it is removed reads the address again and applies the role
ceiling to the record it finds.
A tenant invite stores the record and the invitee index in one step, and a tenant revoke removes
them in one step, so a failed command never leaves one without the other.
When the invitation changes during each attempt to remove it, the revoke answers `429`
`auth.too_many_requests`; the caller can try again.

### Frontend

```typescript
// client — a separate factory, so a frontend that does not use workspaces does not ship it
import { createWorkspaceClient } from '@bymax-one/nest-auth/client'
const workspaces = createWorkspaceClient({ baseUrl: '/api' })
```

```tsx
// react — inside <AuthProvider>
<WorkspaceProvider client={workspaces} activeWorkspaceId={params.workspaceId} hierarchy={...}>
  <App />
</WorkspaceProvider>
// const { memberships, activeWorkspace, switchWorkspace, hasWorkspaceRole, status } = useWorkspaces()
```

The active workspace is the URL's, else the one chosen with `switchWorkspace`, else the server's
`lastActiveWorkspaceId`; never `localStorage`. The provider stores what it loads with the account it
was read for, so a different account never reads another's list. `hasWorkspaceRole` is a hint for
what to render and carries no authority; the server decides. `onWorkspaceChanged` and
`onWorkspaceAccessLost` are options; call `handleWorkspaceError(workspaceId, error)` from your own
catch to feed the latter; it recognises `auth.workspace_not_found`, `auth.insufficient_workspace_role`,
`auth.workspace_suspended` and `auth.workspace_pending_deletion`, and the last carries the instant it is scheduled for in
`error.body.details.deletionScheduledFor`. A host that retries after `onWorkspaceAccessLost` must not
call `handleWorkspaceError` again for the same refusal: every call for the active workspace calls the
callback and reloads the list again. Other tabs reload their lists through a `BroadcastChannel`, and a tab that
is signed out makes no request.

```typescript
// nextjs — a server-only reader for a /w/[workspaceId] layout, cached per request
import { createWorkspaceAccessReader } from '@bymax-one/nest-auth/nextjs'
export const getWorkspaceAccess = createWorkspaceAccessReader({ apiBase })
// { workspace, role } for a 200; null for 403, 404 and 409, so call notFound()
```

`createAuthProxy` accepts `lastWorkspaceCookie`: set a cookie yourself after `listWorkspaces()`
(`HttpOnly; Secure; SameSite=Lax`) and `getDefaultDashboard(role, hint)` receives
`{ lastActiveWorkspaceId }` only when the cookie holds a UUID, `{}` otherwise. The library never
writes the cookie and the value carries no authority; the layout's reader decides. The proxy strips
an inbound `x-workspace-id` and never sets one. Path values go through `fillRoute` and `pathSegment`
(`./shared`), which refuse an empty value, `.` and `..` and percent-encode the rest.

### Test your workspace adapter

A host that writes its own `IWorkspaceRepository` and `IMembershipRepository` can run the port's rules
against them. `@bymax-one/nest-auth/testing` holds the cases, concurrent ones included, and works with
any test runner.
The platform user port has its own kit, `runPlatformUserPortConformance`, with an in-memory store
(`createInMemoryPlatformUserStore`, which takes a function that builds your own `AuthException` for a
taken address) to compare against. A host whose ids are not UUIDs sets
`missingId` on the adapter to an id that no account holds, in the shape its ids have.
The authentication event port has one too, `runAuthEventPortConformance`, with an in-memory store
(`createInMemoryAuthEventStore`, for tests and not for production) to compare against. Hand it
`{ repository, reset }`. Point it at a disposable test database: it writes events dated 2001 to 2019, so
a store with a TTL, or with partitions on `at` that drop or refuse old rows, loses them; the case
`purge.platform-scope` deletes every platform event dated before its day; and `reset` empties the database.

```ts
import { runWorkspacePortConformance } from '@bymax-one/nest-auth/testing'

const report = await runWorkspacePortConformance(
  {
    workspaces,
    memberships,
    ownerRole: 'OWNER',
    memberRole: 'MEMBER',
    hooks: { suspendMembership, enforcesOwnerCap: true }
  },
  { requireAll: true }
)
if (report.failed > 0) throw new Error(JSON.stringify(report.results))
```

- Every case uses fresh ids, so `reset` is optional. A case that needs a row the port cannot create
  (a suspended membership) uses an arrange hook; without it the case is **skipped and counted**
  (`report.skipped`). `{ requireAll: true }` turns a skip into a failure.
- `workspacePortConformanceCases(adapter)` returns `{ name, run }` pairs, for a runner that wants one test
  per case.
- The kit does not check audit rows. The port still requires them in the same transaction as the write.
- `createInMemoryWorkspaceStore()` is the reference store the kit is verified against. **It is not for
  production**: it keeps everything in process memory.

A host that writes its own `IApiKeyRepository` runs `runApiKeyPortConformance({ keys, reset? }, { requireAll: true })`
from the same entry point. A case that needs the
optional `list` is skipped and counted without it, and `requireAll` turns the skip into a failure.
`apiKeyPortConformanceCases(adapter)` returns `{ name, run }` pairs for a runner that wants one test per case.

A host that writes its own `IUserDirectoryRepository` runs `runUserDirectoryPortConformance(adapter, { requireAll: true })`
from the same entry point. The adapter is `{ directory, seed, seedWithId?, vocabulary, reset? }`: `seed` creates an account the directory
then holds, `seedWithId` (optional) creates one under an id the case names (the across-tenants tie case needs it, and the across-tenants list case uses it to give the older accounts the larger ids, and runs with the adapter's own ids without it), and `vocabulary` names the host's admin and member roles and its active and blocked statuses. The kit checks
tenant isolation and the safe projection of `list` (a row may carry only the `SafeAuthUser` fields), its order,
paging, limits, filters and cursor rules, the `count` tallies, the optional `listAcrossTenants` and `countAcrossTenants`,
and the guarded `updateRole`, `updateStatusGuarded` and `updateEmailVerifiedGuarded` writes: the compare-and-set checks, the blocked-status guard and the
last-administrator check, including two writes racing to remove the last administrator. A case that needs an optional
write or across-tenants read is skipped and counted without it, and `requireAll` turns the skip into a failure.
The adapter's `seed` must store the optional `passwordHash`, `mfaSecret` and `mfaRecoveryCodes` of a `UserDirectorySeed`
as given: the safe-projection cases seed them, and a `seed` that drops them makes those cases prove nothing.
A backend whose user ids are unique across every tenant leaves `seedWithId` out: the across-tenants tie case is then not part of the list `userDirectoryPortConformanceCases` returns, and the report neither runs, counts nor skips it, `requireAll` or not, because the tie cannot arise there. `userDirectoryConformanceCaseNames` still names it.
`userDirectoryPortConformanceCases(adapter)` returns `{ name, run }` pairs, and `createInMemoryUserDirectoryStore()` is the
reference store the kit is verified against. **It is not for production.**

A host that enables `accountDeletion.graceDays` writes the three scheduled-deletion methods of its `IUserRepository` (`scheduleDeletion`, `cancelScheduledDeletion`, `beginDeletion`) and runs `runUserDeletionPortConformance(adapter, { requireAll: true })` from the same entry point. The adapter is `{ repository, seed, seedWithId?, status, otherStatus, reset? }`: `repository` needs `findById` and the three methods, `seed` stores an account with both deletion columns `null`, `seedWithId` (optional) stores one under an id the case names so the tenant-scope cases can put one id in two tenants, `status` is the value the kit seeds with, and `otherStatus` is a second value the column accepts, which the status-compare cases send as the expected status (an enum column rejects any other). Without `seedWithId` the kit does not prove that one id held by two tenants stays apart. An id the kit invents for an account that does not exist is a UUID string. The due dates carry a time of day, so a store that keeps only the day fails. The kit's case names list what it judges. Calls made at once must give one winner, and a cancel racing a claim must leave a consistent result. **A pass on one run does not prove an adapter atomic:** the kit starts the calls together but cannot pause an adapter between its check and its write, so run it against the real database and read each write as one conditional statement or transaction. The library needs the three methods together, so a host that enables the feature sets `requireAll`: a case that needs a method the repository lacks is otherwise reported as `skipped`, never as passed. `userDeletionPortConformanceCases(adapter)` returns `{ name, run }` pairs, and `createInMemoryUserDeletionStore()` is the reference store the kit is verified against. **It is not for production.**

A host that writes its own `ITenantRegistry` runs `runTenantRegistryPortConformance(adapter, { requireAll: true })` from the
same entry point. The adapter is `{ registry, seed?, reset? }`: `seed` creates a row for a read-only registry whose rows another
system writes, and a registry with `create` is arranged with `create` even when `seed` is given. The kit checks the lookups by id,
label and domain (including values that only resemble a stored one), the rows every lookup returns field by field with their version and as
copies a caller may change, and, for a registry with writes, the row `create` returns and the rows `list` returns field by field, `create` and `update` with their conflicts, stale and not-found answers, two writes racing for
one label or domain, the list with and without a search, its status filter and its cursor while newer rows are written, and the
size limits. One scripted sequence runs against the registry and against the in-memory reference, and after every step the
answer and the lookups must equal the reference's. A read-only registry is compared on the whole row of a tenant in each status
through the lookups, arranged with `seed`, and again after a caller changed every row, list and date the lookups returned. A case that needs an optional write or read is skipped and counted without it, and `requireAll` turns the skip into a
failure. The cases that need the newest rows give their tenants a `createdAt` far in the future, so they
work on a database that already holds rows. `tenantRegistryPortConformanceCases(adapter)` returns `{ name, run }` pairs, and
`createInMemoryTenantRegistry()` is the reference store the kit is verified against. **It is not for production.** A passing kit
shows these rules on the data it arranged; it is not a proof of the store. `AuthTenantClient` (from `./shared`) is the wire type
of a tenant row for a client.

#### Tenant registry in the request path

`tenants.mode` is `off` (the default: nothing reads the registry), `observe` or `enforce`. `tenants: { mode: 'observe' }` looks up every tenant a flow decides, through the registry bound to
`BYMAX_AUTH_TENANT_REGISTRY`, and never refuses: an unregistered tenant is logged as
`AUTH_TENANT_UNREGISTERED` once per tenant per cache window and counted in
`bymax_auth_tenant_refusals_total{reason="unregistered_observed"}`. A tenant that is suspended or pending deletion is let
through too, logged as `AUTH_TENANT_UNUSABLE` (fields `tenantId` and `reason`) once per tenant, reason and cache window, and
counted, once for each lookup, as `reason="suspended_observed"` or `reason="pending_deletion_observed"`; a tenant that changes reason inside a window
is logged again. A registry that cannot answer is logged, counted as `reason="registry_unavailable"` and let through; so is a
row whose `status` is not one of `TENANT_STATUSES`. A slow registry can delay a credential request by up to 3 seconds per registry read that misses the cache in observe
mode, apart from the Redis commands, which the
client's `commandTimeout` bounds. With the default
`mode: 'off'` nothing reads the registry. Options: `reservedLabels` (labels a tenant may not take, besides the built-in list and any label that starts with `xn--`),
`cacheTtlSeconds` (seconds a registry answer is cached in Redis, `0` to `300`, default `30`) and `minDeletionDelayDays`
(`0` to `365`, default `7`).

`registryTenantResolver({ baseDomain })` is a ready `tenantIdResolver`: `acme.example.com` resolves to the tenant whose host
label is `acme`, and any other host to the tenant that lists it as a domain. An IP address, an apex, a reserved label, a
malformed host or an unknown name answers `auth.tenant_not_found`, and a registry that cannot answer, or a row whose `status`
is not one of `TENANT_STATUSES`, answers `auth.tenant_registry_unavailable` (503), never "invalid credential". With this resolver and a non-zero `cacheTtlSeconds`, a Redis outage answers 503 as well,
even when the registry is healthy: the answer is read through the Redis cache. One resolver belongs to one module: passing it to two
modules fails at boot, and it needs `tenants.mode` other than `off`. Keep your own resolver during observe, and switch to
`registryTenantResolver` when the counter is flat: that resolver refuses an unknown host in observe mode too.

`registryTenantResolver` counts the refusals it raises itself, in observe mode too. An unknown host is counted under `not_found` in
`bymax_auth_tenant_refusals_total` on every lookup and written once per window as `AUTH_TENANT_HOST_UNKNOWN`, which carries no host and
no tenant id. A registry outage is counted once under `registry_unavailable` and written as `AUTH_STORE_FAILED` with the operation
`tenant_host_lookup` on every failed lookup.

With `tenants.mode` other than `off`, the tenant of a credential is asked of the gate where the credential is used:
`JwtAuthGuard` and `OptionalAuthGuard` under `enforceTenantBinding` (after the host's tenant has matched the token's),
`AuthTokenVerifierService` and so `WsJwtGuard` under the same flag when given the request, `WsTicketService.redeem` for the tenant of the
ticket (with or without the binding), and `ApiKeyGuard` for the tenant that owns the key (with or without a resolver).
Without `enforceTenantBinding`, `JwtAuthGuard` and the verifier do not ask the gate, so the access token of a suspended tenant is
accepted until it expires while its refresh is refused. A route behind a guard that asks the gate can answer the tenant codes
though the OpenAPI document does not list them there (`GET /auth/me`, for one).
With `tenants.mode` set to `observe`, the lookup is counted and logged and the
request goes on. The gate reads Redis and, on a miss, the registry, so an outage of either is counted under
`registry_unavailable`, logged as `AUTH_STORE_DEGRADED`, and the request goes on.

With `tenants.mode` set to `enforce`, the same lookups refuse: an unregistered tenant answers `404 auth.tenant_not_found`, a
suspended or pending-deletion tenant `403 auth.tenant_suspended`, and a registry or Redis that cannot answer
`503 auth.tenant_registry_unavailable`. Each refusal is counted in `bymax_auth_tenant_refusals_total` under `not_found`, `suspended`, `pending_deletion` or `registry_unavailable`, and the first three are written as `AUTH_TENANT_UNREGISTERED` or `AUTH_TENANT_UNUSABLE` like the observed ones. The generated OpenAPI document lists `auth.tenant_not_found` and `auth.tenant_suspended` on the routes the gate guards, in the `tenant` layer; it does not list the `503`.
In `observe` it lists `auth.tenant_not_found` only on the routes that resolve the tenant from the request, and only when
`registryTenantResolver` is the resolver. A refresh that the gate refuses leaves the session in place: the Next.js refresh
routes and the browser client keep the cookies; the client refresh route and the browser client report the code, the silent refresh route does not.

`controllers.tenantProbe: true` (off by default) mounts `GET /tenants/probe?host=`, a public, rate-limited answer to
`{ exists }` for a host name in any letter case, cacheable for 60 seconds. It needs `tenants.mode` other than `off` and
`registryTenantResolver` as the `tenantIdResolver`, because the probe reads the base domain from it; boot fails otherwise.
A registry that cannot answer, or a row whose `status` is not one of `TENANT_STATUSES`, answers the probe `503 auth.tenant_registry_unavailable` (`no-store`), not `{ exists }`.
With `mode` other than `off`, the bound registry must implement `findById`, `findByHostLabel` and `findByDomain`; boot
fails naming the missing method.

A browser or native client asks the same question through the auth client, on the cookie and the bearer client alike:
`await client.probeTenant('acme.example.com')` resolves `{ exists }`. It sends `GET tenants/probe?host=<encoded host>` with
`credentials: 'omit'` and no `Authorization` header, and it never starts a refresh. A refused answer throws an
`AuthClientError` that carries the server's code (`auth.tenant_registry_unavailable` for a `503`); an answer that is not an
object with a boolean `exists` throws one with status `502`. `GET /capabilities` reports `tenants.registry` (see above), so a
client can check that the registry is in use before it probes.

**Moving to `enforce`.** In this order:

1. Run `observe` with your own resolver until `bymax_auth_tenant_refusals_total{reason="unregistered_observed"}` stays flat.
2. Register every tenant you serve, with the tenant id the resolver already returns: `createTenant({ id, displayName, hostLabel? })`
   through `TenantAdminService`. The id is the one your tokens and accounts carry, so no account changes.
3. Set `mode: 'enforce'`. From then on the routes the gate guards refuse an unregistered tenant before any account is read.

Before step 3: `POST /account/delete/cancel` is one of the guarded routes, so under `enforce` a suspended tenant
refuses it (`403 auth.tenant_suspended`); a job of yours that calls `AccountDeletionService.finalizeDue` does not ask the gate and
still deletes the accounts whose scheduled instant has passed. Hold `finalizeDue` for the accounts of a suspended tenant if they
must not be deleted meanwhile. And a registry that cannot answer refuses with `503 auth.tenant_registry_unavailable` on those
routes, so the registry is now part of their availability.

On PostgreSQL the constraints below are what the port expects; the conformance kit in
`@bymax-one/nest-auth/testing` checks the behaviour, not the DDL:

```sql
CREATE TABLE tenants (
  id                     text        PRIMARY KEY CHECK (char_length(id) BETWEEN 1 AND 128),
  host_label             text        NULL
                         CHECK (host_label ~ '^[a-z0-9]([a-z0-9-]{1,61})[a-z0-9]$'),
  display_name           text        NOT NULL,
  status                 text        NOT NULL CHECK (status IN ('active','suspended','pending_deletion')),
  created_at             timestamptz NOT NULL,
  suspended_at           timestamptz NULL,
  deletion_scheduled_for timestamptz NULL,
  metadata               jsonb       NOT NULL DEFAULT '{}',
  version                integer     NOT NULL DEFAULT 1,
  CHECK ((status = 'pending_deletion') = (deletion_scheduled_for IS NOT NULL))
);
CREATE UNIQUE INDEX tenants_host_label_key ON tenants (host_label) WHERE host_label IS NOT NULL;
CREATE TABLE tenant_domains (
  domain    text PRIMARY KEY CHECK (domain = lower(domain)),
  tenant_id text NOT NULL REFERENCES tenants (id) ON DELETE CASCADE
);
```

`update(id, expectedVersion, patch)` must apply only when `version = expectedVersion` and raise the version by one (`UPDATE ... WHERE
id = $1 AND version = $2`; zero rows is `'stale'`). A label or domain another tenant holds is a `TenantConflictError` naming
`hostLabel` or `domain`. A tenant holds at most 10 domains and at most 20 metadata keys: the service checks both before it calls
the registry, because a `CHECK` cannot count rows. Renaming `hostLabel` frees the old label at once and leaves no redirect from it.

### Hooks, account deletion and the threat model

`beforeWorkspaceCreate` can refuse a creation and `onWorkspaceEvent` reports what happens, best-effort.
A host that deletes a user itself must call `MembershipService.removeAllForUser(tenantId, userId,
actorUserId, context)` first; `POST /account/delete` does that for the caller's own account. Both
refuse with `409 auth.last_owner` while the account is the only owner of an active or suspended
workspace. A workspace id is never trusted from the body, a header
or a stored default, and non-members and nonexistent workspaces are indistinguishable. All of it is in
[Workspaces: reference](./docs/workspaces.md).

---

## 🔀 Central OAuth callback (one provider redirect, many hosts)

Providers such as Google accept a short list of redirect URIs. When one backend serves many hosts
(`a.example.com`, `b.example.com`, preview hosts), register one central host with the provider and let it hand
the browser back to the host the sign-in started on. The block is typed `OAuthCentralCallbackOptions`:

```typescript
oauth: {
  google: { clientId, clientSecret, callbackUrl: 'https://auth.example.com/auth/oauth/google/callback' },
  centralCallback: {
    enabled: true,
    allowedHosts: ['app.example.com', '*.preview.example.com'],
    // handoffTtlSeconds: 60   // 10 to 120
    // handoffPath: '/api/oauth/handoff'   // when the mount is not /<routePrefix>: see "The handoff path"
  }
}
```

```text
browser ──GET app.example.com/auth/oauth/google──▶ origin host   stores originHost in the os: state, sets oauth_state
browser ◀── 302 provider ──────────────────────────
browser ──GET auth.example.com/auth/oauth/google/callback──▶ central host
          no cookie check, no token: stores oh:{sha256(code)}, 302 to the origin
browser ──GET app.example.com/auth/oauth/handoff?code=…──▶ origin host
          code spent (GETDEL), host and oauth_state cookie compared, then the sign-in opens
```

- **The handoff path.** The central callback redirects to `<originHost>/<routePrefix>/oauth/handoff?code=…`. The
  library never applies `routePrefix`: the host mounts the controllers (`app.setGlobalPrefix`, `RouterModule`, a
  proxy), and the library cannot see where. The default is therefore right only when the app mounts the library at
  exactly `/<routePrefix>`. With `setGlobalPrefix('api')` alone and the default `routePrefix`, the handoff route is
  `/api/oauth/handoff`, and the default would send the browser to `/auth/oauth/handoff` and a `404`. Set
  `centralCallback.handoffPath` to the **whole public path** of the handoff route on the originating hosts, as
  `cookies.refreshCookiePath` asks: `'/api/oauth/handoff'` for that mount, `'/api/auth/oauth/handoff'` for a mount at
  `api/auth`. It must be a path with one leading `/`, no `//` (the router answers `404` to an empty segment), no `?`
  and no `#`, and end in `/oauth/handoff`. Nothing is derived from the `callbackUrl`, because a proxy may mount the
  central host differently from the originating hosts. Boot refuses the case it can see: with `handoffPath` unset, a
  provider `callbackUrl` whose path ends in `/oauth/<provider>/callback` and whose mount before that is not exactly
  `/<routePrefix>`; the error names the mount found, the `routePrefix` and the path to write. A single trailing slash
  on the `callbackUrl` is accepted (the router serves it), but a `//` anywhere in its path is refused, because the
  router answers `404` to an empty segment; a host behind a proxy that merges slashes sets `handoffPath`. A
  non-ASCII `routePrefix` is compared with the `callbackUrl` in one form, the one a URL reports, so written as text
  or with uppercase `%`-escapes it gives the same answer. `handoffPath` is the way out for a proxy that rewrites
  paths.
- **The record holds no credential.** The `oh:` record names the account by id and holds no token, address or
  profile. It lives `handoffTtlSeconds` (default 60). The code is spent by the first read, so a replay is refused.
- **The browser that started the flow finishes it.** The handoff compares the sha256 of the `oauth_state` cookie
  with the one stored, so a code carried to another browser is refused and spent.
- **Allowed hosts.** `allowedHosts` entries are host names, optionally with a port. An entry without a port
  allows only the default port of the scheme the server redirects to, so `a.example.com:443` allows
  `a.example.com` over https and an http request is refused. The scheme and host are the ones Express resolves
  for the request: without `trust proxy`, `X-Forwarded-Host` and `X-Forwarded-Proto` are ignored, so a client
  cannot choose them. `*.example.com` matches
  exactly one label. `isAllowedHost(host)` may replace or extend the list, and only a strict `true` allows a host;
  a throw, a rejection or any other value refuses it. With a `registryTenantResolver` as `tenantIdResolver`, a host
  that resolves to a registered tenant, whatever its status, is allowed too, on the default port of the scheme
  only: a tenant host written with another port is refused. The registry is asked after `allowedHosts` and only
  when you give no `isAllowedHost`; when you give one, its answer is final and the registry is not asked. The host of
  a suspended tenant is admitted too; in `observe` its sign-in goes on and is counted.
- **Allow only hosts that reach your own deployment.** A host you allow can start a flow through the backend
  itself, so it also knows the `oauth_state` value, and the cookie check at the handoff stops other browsers, not
  the host that started the flow. A host run by someone else could therefore receive the handoff of a visitor it
  sent to the provider and redeem it. This holds for every allowed host, whether it is listed or admitted by
  `isAllowedHost`, and for a host admitted by the registry: a domain a tenant lists in the registry is admitted, so
  list it there only while its DNS points to your deployment. Allow only hosts whose traffic reaches your deployment
  and nobody else's server. A custom domain qualifies only while its DNS points to you. In a multi-tenant app, set a `tenantIdResolver` that reads the
  host: a flow is then confined to the tenant of the host it started on, and a start that names a tenant is refused.
- **An account can outlive a flow that never finishes.** The account is created or linked at the central callback,
  before the browser is checked at the handoff, so a flow finished in another browser can leave an account and no
  session.
- **Shared suffixes.** A wildcard is safe only over a domain whose every subdomain you control. Do not write
  `*.co.uk` or `*.vercel.app`: anyone can register a name under them. A wildcard over a single-label host is
  refused at boot, except `*.localhost`.
- **Boot refuses the mode** unless the redirect URLs, where set, are paths; `tokenDelivery` is `cookie` or `both`;
  every provider's `callbackUrl` has the same host; the `allowedHosts` entries parse; there is an `allowedHosts`, an
  `isAllowedHost`, or a `registryTenantResolver` as `tenantIdResolver`; `handoffPath`, when set, is a path with no `//` that ends in `/oauth/handoff`; and, with
  `handoffPath` unset, no `callbackUrl` path contains `//` or ends in `/oauth/<provider>/callback` after a mount other
  than `/<routePrefix>`. A provider named `handoff` is refused in every mode.
- **Refusals.** A start from a host that is not allowed answers `400 auth.oauth_origin_not_allowed`. A handoff
  that is refused for any reason about the code, the host, the browser or the account answers `401
auth.oauth_failed`, or redirects to `errorRedirectUrl` when one is set, with the cause only in the
  `AUTH_OAUTH_HANDOFF_REFUSED` log reason. A start refused with `auth.oauth_origin_not_allowed` always logs
  `AUTH_OAUTH_ORIGIN_REFUSED` with `not_allowed`, which is how a missing `trust proxy` shows: the host the server
  read is not the one the browser asked for. When `isAllowedHost` threw or rejected, a `host_check_failed` row comes
  before it. A sign-in start with a `registryTenantResolver` answers `503 auth.tenant_registry_unavailable` from the
  resolver when the registry cannot answer, before the host is checked. At the central callback and at the handoff,
  a registry that cannot answer refuses the host, logs `host_check_failed` and counts
  `registry_unavailable` for each lookup; both also ask the function again, so `host_check_failed` can appear there
  when it threw or rejected. Neither the host
  nor the error of your function is logged. A store outage is not turned into `auth.oauth_failed`, and nothing is
  signed in.
- **`errorRedirectUrl`.** A failure at the central callback after the origin is validated goes to the origin
  host's error page, with the short code of the failure: `error=oauth_failed` for a provider error or a missing
  code, and the code of an account refusal as it is (for example `error=account_banned`). Under `tenants.mode: 'enforce'` the
  code of a tenant refusal goes the same way, without the `auth.` prefix: `error=tenant_suspended`, `error=tenant_not_found` or
  `error=tenant_registry_unavailable`; a suspended tenant returns to its own address and meets `auth.tenant_suspended` there. The handoff route
  does the same when `errorRedirectUrl` is set, and answers `403`, `404` or `503` with the code when it is not. An invalid state, which names no origin, is answered on the central
  host.
- **Invitations and `events.mode: 'required'`.** A workspace invitation is vetted at the callback and completed at
  the handoff, before the sign-in is recorded. If the event store is down at that moment under `required`, the
  handoff answers `503`, the membership is already written, no session exists and the code is spent; a new
  sign-in works once the store is back.
- **Mode off.** `GET oauth/handoff` answers `404` for any query, a malformed or missing `code` included, and leaves the
  `oauth_state` cookie as it was.
- **Response headers.** Every answer of `GET oauth/handoff` that reaches the route carries `Cache-Control: no-store` and
  `Referrer-Policy: no-referrer`, a refusal and a malformed code included. The throttle's own `429`
  and the mode-off `404` are answered before the route and carry neither.
- **Rate limit.** `GET oauth/handoff` is limited to 10 a minute per address (`oauthHandoff`).

---

## 📱 Native sign-in (Apple and Google ID tokens)

A native app signs in with the ID token its provider's SDK hands it (Sign in with Apple,
Google Sign-In): it first asks `POST /oauth/:provider/nonce` for a one-time nonce, hands the
provider's SDK that nonce (hashed as the SDK requires), then posts the token and the raw nonce to
`POST /oauth/:provider/token` (`apple` or `google`). The server answers exactly as a login does in
the configured `tokenDelivery`, or with the MFA challenge. No redirect, no browser.

```typescript
oauth: {
  google: {
    // A backend whose only client is a native app: the audiences alone, no web client and no secret.
    idTokenAudiences: ['<ios-client-id>', '<android-client-id>']
    // Add clientId, clientSecret and callbackUrl (all three) only to offer the browser redirect flow too.
  },
  apple: { audiences: ['com.example.app'] },     // the bundle IDs / Services IDs of your apps
  idTokenMaxAgeSeconds: 600,                     // 60..3600, default 600
  idTokenNonce: 'server'                         // 'server' (default) or 'client'
}
```

```typescript
import { createIdTokenClient } from '@bymax-one/nest-auth/client'

const native = createIdTokenClient({ baseUrl: 'https://api.example.com' })
const { nonce: rawNonce } = await native.getNonce('apple', tenantId)
// ...hash rawNonce as the provider's SDK requires, run the SDK, then:
const result = await native.signInWithIdToken('apple', {
  idToken,
  nonce: rawNonce,
  name: fullName,
  tenantId
})
```

A provider takes ID tokens only when its audience list is set; the route refuses the others. The
server verifies every token itself, with `node:crypto`:

- **Keys** come only from the provider's fixed JWKS URL (`https://www.googleapis.com/oauth2/v3/certs`,
  `https://appleid.apple.com/auth/keys`), fetched with a timeout and a size bound and cached for an
  hour. An unknown `kid` refetches at most once a minute per provider. `jku`, `x5u` and `jwk` in the
  token header are ignored. A provider whose keys cannot be fetched answers `503 auth.service_unavailable`.
- **Signature**: `RS256` only, with an RSA key of at least 2048 bits. `alg: none`, `HS256` and every
  other algorithm are refused.
- **Claims**: `iss` exactly the provider's, `aud` in your list, `exp`, `nbf` and `iat` with 60 seconds
  of skew, and an `iat` no older than `idTokenMaxAgeSeconds`.
- **Nonce**: the app sends the raw nonce it got from `POST /oauth/:provider/nonce`, and the token must
  carry it as the provider's SDK hashes it (Apple's SHA-256). See _The nonce_ below.
- **Address**: Google requires `email_verified: true`. Apple's `email_verified` may be `true` or `"true"`.

Every refused token answers the same `401 auth.oauth_failed`; the reason goes only to the
`AUTH_OAUTH_ID_TOKEN_REFUSED` log event. The route has its own limit, 5 requests a minute per IP.

**The nonce.** `oauth.idTokenNonce` is `'server'` by default. `POST /oauth/:provider/nonce`
(body `{ tenantId? }`) answers `{ nonce, expiresIn }`: a random nonce, valid once, for that provider and tenant. Redis holds only `oin:{sha256(nonce)}`
with the value `provider:tenant`, so a dump never yields a usable nonce. The sign-in refuses a request
with no nonce before it fetches any provider key, verifies the token, then consumes the nonce in one
`GETDEL` round trip: a nonce that is unknown, expired, already used or issued for another provider or
tenant answers `401 auth.oauth_failed`, and a mismatched nonce is spent, not retried. A token that fails
verification leaves the nonce unspent. A Redis failure fails the sign-in closed; it never falls back to a
nonce the app chose. The mint answers the same for a tenant that exists and one that does not, and
refuses a provider that is not configured for ID tokens with the sign-in's own `401`. Set `idTokenNonce: 'client'` to keep the
earlier behavior, where the app chooses the nonce, Apple requires it and Google compares it when sent;
nothing is read from or written to Redis then.

The tenant resolves as in password login: `tenantIdResolver` when you set one, the body's
`tenantId` otherwise. The account resolves as in the redirect flow, through `onOAuthLogin`:

- A token whose subject is already linked signs that account in.
- Otherwise the account that owns the token's address is offered to the hook to link **only when
  the provider verified the address**. An unverified address is never offered, and creating an
  account over it answers `409 auth.oauth_email_mismatch`. An account that never verified the
  address itself is never offered either: the sign-in answers `401 auth.oauth_failed` before the
  hook runs, so an address registered by someone else cannot capture the provider identity.
- Apple may omit the address after the first sign-in. A token without one signs in only through an
  existing link; a first sign-in without one answers `401 auth.oauth_failed` and never creates an
  account. The default `NoOpAuthHooks` keeps that link: it reads `context.oauthLogin`, which says
  whether the account came from the subject link (`linkedBySubject`) and whether the token carried an
  `email` claim at all (`emailClaimed`). A present address that differs, is empty or is unverified is
  refused as before, and with a subject link the token's address never selects another account.
  The account's status checks run after the hook.
- **The default never links by email; a host hook may link an unlinked account only.** The default
  `NoOpAuthHooks` refuses an account offered because it owns the token's address. A host
  `onOAuthLogin` may answer `link` for it, but an account that already holds another provider
  identity (another subject, or another provider) is never linked, whatever the hook answers: the
  old link is kept and the sign-in answers `401 auth.oauth_failed`, with no session and no cookie.

**Limits.**

- **One provider link per account.** The default never links by email; a host hook may link an
  unlinked account only. An account linked to Google cannot also sign in with Apple through a link.
- **Replay.** In `'server'` mode a token is bound to a nonce this server issued and spent, so a
  leaked token cannot be replayed. In `'client'` mode the library keeps no record of the tokens it
  accepted, so a leaked token can be replayed until it is `idTokenMaxAgeSeconds` old.
- **Google's redirect flow needs all three credentials** (`clientId`, `clientSecret`, `callbackUrl`);
  with `idTokenAudiences` alone it is not offered: `GET oauth/google` and its callback answer
  `401 auth.oauth_failed` as for any provider that is not configured, and the discovery document lists
  Google under `idTokenProviders` only. One or two of the three, an empty one, one given as `undefined` or
  as a value that is not a string, or a group with neither the credentials nor audiences stops the boot,
  naming the field. To sign in by ID token alone, leave all three keys out of the block; a key that is present
  holding `undefined` (an environment variable that is not set) is refused, not read as left out. One limit: an
  `undefined` that is not an own key of the block (a class getter, an inherited property, a Proxy) is read as an
  absent key, so three such values beside `idTokenAudiences` boot with the redirect flow off.

---

## 🛠️ Admin (audited back-office actions)

`@bymax-one/nest-auth/admin` is the base for administrative writes a back office makes on its own accounts. The main entry never imports it, so a host that does not use it ships none of it.

A parameter an admin operation names is either honoured or refused, never silently dropped. `PlatformAdminService`, `TenantAdminService.listTenants` and the optional fields of `AuthAdminService.createUser` (`password`, `role`, `emailVerified`) refuse an own accessor or a value inherited from a prototype with `auth.validation`, and the getter never runs, so pass these as own data properties and copy the values of a class instance onto a plain object first. `WorkspaceAdminService.listMembers`, `listPendingInvitations` and `suspendWorkspace` refuse an inherited `cursor`, `limit` or `reason` only, and read an own accessor. The account operations of `AuthAccountAdminService` and the workspace list filters read an accessor or an inherited value. An own property set to `undefined` is absent everywhere. A name an operation does not know is ignored by the reads and writes above. `suspendUser` and `suspendWorkspace` refuse an input (the third argument) that is neither absent, `null` nor an object that is not an array, such as a bare string, with `auth.validation`. `requireEmailReverification` does the same for its options and refuses a `send` that is not a boolean, and `countUsersAcrossTenants` refuses params that are not an object, all before anything is written.

```ts
import { BymaxAuthModule } from '@bymax-one/nest-auth'
import { BymaxAuthAdminModule } from '@bymax-one/nest-auth/admin'

// `authOptions` is your options factory, the function you would pass to `registerAsync` as `useFactory`.
@Module({
  imports: [
    BymaxAuthAdminModule.forRoot({
      auth: BymaxAuthModule.registerAsync({ useFactory: authOptions })
    })
  ]
})
export class AppModule {}
```

- **Every write is audited, and the audit comes first.** The `onAdminAction` hook receives `requested` before the write and waits for it (at most 5 s); then `succeeded` or `failed`. A host with no `onAdminAction` hook gets `503 auth.audit_unavailable`, and a hook that throws or does not answer gets `503 auth.audit_failed`. In both cases the write never runs.
- **An actor is always named.** A dashboard actor (`{ plane: 'dashboard', userId, role, tenantId }`), a platform actor (the same on `plane: 'platform'`, with no `tenantId`), or a system actor (`{ system: true, name }`, for a job or a script). A malformed actor answers `400 auth.validation`; one outside the tenant or plane of the call answers `403 auth.forbidden`.
- **No secret reaches the trail.** Event details never carry an email, a password or a raw IP address.

### Calling the account surface from a controller

The library mounts no route, so the host writes the controller.

```ts
import { Body, Controller, Param, Patch, UseGuards } from '@nestjs/common'
import { CurrentUser, JwtAuthGuard, Roles, RolesGuard } from '@bymax-one/nest-auth'
import type { DashboardJwtPayload } from '@bymax-one/nest-auth'
import { AuthAccountAdminService } from '@bymax-one/nest-auth/admin'

@Controller('back-office/users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class BackOfficeUsersController {
  constructor(private readonly accounts: AuthAccountAdminService) {}

  // The tenant and the actor come from the verified token, never from the path or the body.
  @Patch(':userId/role')
  changeRole(
    @CurrentUser() caller: DashboardJwtPayload,
    @Param('userId') userId: string,
    @Body() body: { role: string }
  ) {
    const actor = {
      plane: 'dashboard',
      userId: caller.sub,
      role: caller.role,
      tenantId: caller.tenantId
    } as const
    return this.accounts.changeUserRole({ tenantId: caller.tenantId, userId }, actor, body)
  }
}
```

```ts
import { Controller, Param, Patch, UseGuards } from '@nestjs/common'
import {
  CurrentUser,
  JwtPlatformGuard,
  PlatformRoles,
  PlatformRolesGuard
} from '@bymax-one/nest-auth'
import type { PlatformJwtPayload } from '@bymax-one/nest-auth'
import { AuthAccountAdminService } from '@bymax-one/nest-auth/admin'

@Controller('platform/tenants/:tenantId/users')
@UseGuards(JwtPlatformGuard, PlatformRolesGuard)
@PlatformRoles('super_admin')
export class PlatformUsersController {
  constructor(private readonly accounts: AuthAccountAdminService) {}

  // A platform actor names the tenant it acts in; it carries none of its own.
  @Patch(':userId/suspend')
  suspend(
    @CurrentUser() caller: PlatformJwtPayload,
    @Param('tenantId') tenantId: string,
    @Param('userId') userId: string
  ) {
    const actor = { plane: 'platform', userId: caller.sub, role: caller.role } as const
    return this.accounts.suspendUser({ tenantId, userId }, actor)
  }
}
```

### Creating an account: `AuthAdminService.createUser`

```ts
const { user } = await admin.createUser(
  { email: 'ana@example.com', name: 'Ana', password, role: 'MEMBER', emailVerified: true },
  actor,
  'tenant-1'
)
```

It creates an account with no request, no session and no token, under the rules of a registration: the address is trimmed and lowercased, the password meets the same policy, a taken address answers `409 auth.email_already_exists`, and `beforeRegister` (which can refuse with `403 auth.forbidden`) and `afterRegister` run. It differs from a registration as follows:

- **It is audited as `auth.user.created`.** The event's details are `{ role, emailVerified, hasPassword }`. The account is not created when the event cannot be recorded.
- **The role is yours to name**, and must be a key of `roles.hierarchy`, or the call answers `400 auth.validation`. A role the caller names wins over one `beforeRegister` returns.
- **`emailVerified: true` skips the first verification code.** The default is `false`, which sends the code when `emailVerification.required` is on.
- **No password is allowed.** The account is stored with no password hash, and no password signs in to it until one is set (for example through the reset flow). `registration: 'invitation-only'` does not close this call: it is the host's code that makes it.

The caller is the actor, as above: a dashboard actor may create users only in its own tenant, a platform actor in any, and a system actor anywhere.

The provisioner behind it is exported as `BYMAX_AUTH_ACCOUNT_PROVISIONER` because the admin subpath reads it from the main entry. It is for `@bymax-one/nest-auth/admin`: calling it directly creates an account without the admin audit trail, so a host's own code should go through `createUser`.

Binding your own provider under `BYMAX_AUTH_ACCOUNT_PROVISIONER` replaces more than the audit: the password policy, the address uniqueness check, the role check against `roles.hierarchy` and the registration hooks all live in the provisioner the library binds, so a provider of your own owns every one of them.

A dashboard actor may set only a role it holds or one its own role includes in `roles.hierarchy`: a role above it is refused with `403 auth.forbidden` and a role the hierarchy does not name with `400`, both before the audit and the provisioner. A platform or system actor may set any role the hierarchy names.

### Reading accounts: `AuthAccountAdminService`

A back office reads accounts through `AuthAccountAdminService`, exported by `BymaxAuthAdminModule`. The library mounts no route: who may call it, and from which path, is the host's decision. Every method takes the caller as an actor, as above, and checks the tenant itself, so a controller that forwards a tenant from a path or a body cannot widen the scope; a dashboard actor of another tenant answers `403 auth.forbidden` before any repository is read.

```ts
const page = await accounts.listUsers({ tenantId: 'tenant-1', query: 'ana', limit: 25 }, actor)
const counts = await accounts.countUsers({ tenantId: 'tenant-1' }, actor)
const detail = await accounts.getUser({ tenantId: 'tenant-1', userId }, actor)
```

The list and the counts need a repository you supply under `BYMAX_AUTH_USER_DIRECTORY_REPOSITORY`, an `IUserDirectoryRepository` (`list` and `count`, plus the optional `listAcrossTenants` and `countAcrossTenants` for a platform actor). The token is also exported from `@bymax-one/nest-auth/admin` as the same value as the main entry's, and `IUserDirectoryRepository` and the types below as the same types. Its parameter and result types are `ListUsersParams`, `ListUsersAcrossTenantsParams`, `CountUsersParams`, `UserDirectoryPage` and `UserDirectoryCounts`. The optional guarded writes `updateRole` and `updateStatusGuarded` compare the account's current role and status together (`expectedRole` with `expectedStatus`; a mismatch on either leaves the row untouched and answers `'role_changed'` or `'status_changed'`, and the action re-reads and re-checks) and refuse with `'last_admin'` (`409 auth.last_admin`) when the write would leave the tenant without an active holder of its protected role, in the same transaction as the write; a status is blocked when it equals an entry of `blockedStatuses` ignoring letter case: `updateStatusGuarded` compares the status it writes and every other holder, `updateRole` every other holder, and `deleteGuarded` the status the account holds and every other holder; their types are `UpdateUserRoleParams`, `UpdateUserRoleResult`, `UpdateUserStatusGuardedParams` and `UpdateUserStatusGuardedResult`. The optional `deleteGuarded` removes the account row and refuses with `'last_admin'` in the same transaction when it would leave the tenant without an active holder of its protected role (`DeleteUserGuardedParams`, `DeleteUserGuardedResult`); `deleteUser` exists only when it does. The optional `updateEmailVerifiedGuarded` compares the verified flag and the role together (`expectedEmailVerified` with `expectedRole`, both required; a mismatch writes nothing and answers `'email_verified_changed'` or `'role_changed'`, and either answer is valid when both differ) so `requireReverification` never writes on a flag or a role it did not read: a mismatch makes it read the account again, check the actor against the role it now holds and retry, so a verification that completes meanwhile is followed by the unverified write it was asked for and an account promoted meanwhile is refused; its types are `UpdateEmailVerifiedGuardedParams` and `UpdateEmailVerifiedGuardedResult`. **Known limit:** a host without it keeps the unguarded `updateEmailVerified` write, and there the last write wins over a concurrent change of the flag and over a promotion of the account between the read and the write. Without a repository the list and the counts answer `501 auth.feature_not_configured`; `describeConfig()` reports what the deployment can do, so a dashboard shows only that. A host that reads the directory itself, outside the admin module, wraps it with `guardUserDirectory(repository)`, and the user repository with `guardUserRepository(repository)`, the same views the admin module takes: a method that cannot be read ends as `auth.internal`.

- **Pages are bounded.** `limit` defaults to 25 and above 100 answers `400 auth.validation`: it is refused, not clamped. A filter list holds at most 10 values, `tenantIds` at most 50, and a role filter must be a key of `roles.hierarchy`.
- **Reads return e-mail addresses in full, and the controller must not log the results.** `listUsers`, `listUsersAcrossTenants` and `getUser` hand the caller each address as stored; a host that wants a trail of reads records the call itself, not the page.
- **A row carries no credential.** Each row the repository returns is read field by field: a password hash, an MFA secret or a recovery code never reaches the caller, and a listed row of another tenant answers `500 auth.internal`, a fault of the repository. `lockout` says whether the sign-in counter currently refuses the account.
- **`getUser` is audited.** It is recorded as `auth.user.viewed`, and a host with no `onAdminAction` hook answers `503 auth.audit_unavailable` and reads nothing. It adds the account's sessions (device, creation and activity times, and the address with its last group replaced, such as `203.0.113.x`; never the session hash), up to 100 active workspace memberships, taken from its first 500 memberships (5 pages of 100), and, separately, up to 100 workspaces it alone owns. Each is `null` when the feature is off. An account the tenant does not hold answers `404 auth.user_not_found`.
- **`suspendUser`, `reactivateUser` and `changeUserRole` write, each audited** as `auth.user.suspended`, `auth.user.reactivated` and `auth.user.role_changed`. Like the reads they take `ref` and `actor` first and follow the audit rules above, so a host with no `onAdminAction` hook answers `503 auth.audit_unavailable` and writes nothing, and one with no `IUserDirectoryRepository` that implements `updateRole` and `updateStatusGuarded` answers `501 auth.feature_not_configured`. Suspending writes the status, drops the cached status and ends every session. Reactivating a suspended account first ends every session, after the reach check and on each row a lost race re-reads, then writes the status and drops the cached status; if that revocation fails the account stays suspended and the call fails, and reactivating an account that is already active revokes nothing. A reactivation ends only the sessions that exist when it sweeps. Only an active or suspended account is suspended or reactivated, so a repeat completes; any other status, such as a ban or a pending approval, belongs to the host and answers `409 auth.account_state_conflict`, on the first read and again after a re-read that follows a lost write; a role change writes the role and then ends the account's access tokens, leaving its refresh sessions, so the next refresh carries the new role. A dashboard actor may not suspend or change the role of itself, may not act on an account whose role includes its own and is not its own, and may not grant a role its own does not include; a platform actor is exempt. The last active holder of the protected role cannot be suspended or demoted: `409 auth.last_admin`. The protected role is the `protectedRole` option of `BymaxAuthAdminModule`, or, when it is omitted, the one role of `roles.hierarchy` that includes every other; with neither, the module refuses to start. A step after the write that fails is reported and the write stands, so repeating the call completes the rest.
- **`unlockUser`, `revokeUserSessions`, `revokeUserSession`, `resetUserMfa`, `requireEmailReverification` and `resendVerification` act on one account, each audited** as `auth.user.unlocked`, `auth.user.sessions_revoked`, `auth.user.session_revoked`, `auth.user.mfa_reset`, `auth.user.email_reverification_required` and `auth.user.verification_resent`, with the actor rules of the writes above (`resetUserMfa` and `requireEmailReverification` also refuse a dashboard actor that names itself). `revokeUserSession` takes exactly one of `{ sessionId }`, the `id` of an `AdminSessionView` that `getUser` returns, or `{ sessionHash }`, the full hash a session listing of the owner side reports; both or neither answers `400 auth.validation`. It looks the id up among the sessions of that account in that tenant only, after the actor checks and inside the audited run, and answers `404 auth.session_not_found` for a session the account does not own and `409 auth.account_state_conflict`, ending neither, when two of its sessions share the id (an id is 8 characters of the hash). A store fault while listing is raised as such, never answered as a missing session. The id is a prefix of the refresh-token hash, so it changes when the session refreshes: on `404 auth.session_not_found`, read the account again with `getUser` and use the new id. The hash appears in no result or audit event, and in no error the library builds (an error raised by the store itself can carry its key, which holds the hash). A `sessionId` needs `sessions.enabled`: without it nothing lists the sessions, so every `sessionId` answers `auth.session_not_found`, a live session included; use `{ sessionHash }` there. `resetUserMfa` answers `501` without MFA configured and ends every session and access token of the account. `requireEmailReverification` writes `emailVerified: false`, ends the account's access tokens when `emailVerification.required` is on, drops the cached account status and, with `{ send: true }`, sends a verification code last. With `required` off the flag still binds: an account marked unverified is refused when OAuth would link it by address and when it accepts a workspace invitation, until its address is verified. It answers the summary with `accessChanged` (true when the access tokens were ended, so false while `emailVerification.required` is off) and, when `send` was asked, `sent`. If any step after the write raises (ending the access tokens, dropping the cached status, reading the summary, or a lookup or the cooldown store during the send), the call fails and is audited as failed with the flag already written: repeat the call (every step is idempotent). A code that could not be stored answers `sent: false`, and a rejection by the email provider happens after the answer, is only logged and leaves `sent` true. Without the guarded write, `updateEmailVerified` is not a compare-and-set, so a concurrent change of the flag or the role is overwritten. `resendVerification` answers `409 auth.account_state_conflict` for an already verified address and the summary with `sent`, true only when the code was stored and its send started, which is not a delivery: the provider may not have been called, or have accepted it, yet; it takes the tenant from the account, shares the resend cooldown of the public route (the same normalised address in the same tenant) and works with a `tenantIdResolver` configured. A missing account answers `404 auth.user_not_found`; `sent: false` is for an account removed or verified between the read and the send, for a send inside the cooldown, and for no email provider, which includes the built-in no-operation provider the module binds when the host supplies none (it only logs), or a code that could not be stored. Those last two still hold the cooldown, so a repeat inside it also answers `sent: false`, as the public route does; the public route's own answer carries no mark of any of this. A refusal that comes before the `requested` audit event (a foreign tenant, a dashboard actor that names itself, a feature that is off) is not audited; every refusal after it is.
- **`deleteUser` removes another account of the tenant, audited as `auth.user.deleted`.** It needs `deleteGuarded` on the directory (`501 auth.feature_not_configured` without it) and refuses a foreign tenant, the caller's own account, an account whose role includes the caller's own and is not its own, and the last active holder of the protected role (`409 auth.last_admin`; a holder in a blocked status does not count as another holder). It runs the steps of the account's own deletion without its re-proof: `beforeAccountDeletion` (a refusal answers `403`), the memberships (`409 auth.last_owner` when the account is a workspace's only owner), every session, the MFA enrolment, the one-time codes and, in a process that mounts `controllers.invitations`, the tenant's pending invitation addressed to the account's e-mail, the row, every session again (a sign-in that finished before the row went is ended too; a failure of this second pass only logs), then `afterAccountDeletion`; both hooks, and `onWorkspaceEvent` for the `member.removed` event of each membership the removal drops, receive the caller as `context.actor` (absent on the account's own deletion). `onSessionsRevoked` runs twice with `account_deleted` and must accept a repeat, and `AUTH_ACCOUNT_DELETED` is logged once the row is gone, with or without an `afterAccountDeletion`. A `deleteGuarded` that throws is not final: the account is read again, and one the store no longer has counts as removed (audited as succeeded, logged, announced); an account still there, another row, a failed read or a replica that lags rethrow the directory's own error. That read cannot tell this call's commit from another removal of the same account, so `afterAccountDeletion` is at-least-once there and the host's handler must be idempotent. The account is read and authorized again after `beforeAccountDeletion` and whenever `deleteGuarded` answers `role_changed` (the role it holds is not the one that was authorized); a role that keeps changing answers `409 auth.account_state_conflict`. The account holder is not notified. If a step fails before the row is removed, the call fails and nothing after it ran, so repeat it; a refusal that comes after the earlier steps ran leaves the account in place and without what those steps took: its sessions, its memberships, its one-time codes, its pending MFA enrolment and its pending invitation. **Known limit, two windows:** the last-holder check before the teardown is a count, so two callers removing the last two holders of the protected role at once both pass it, and the one `deleteGuarded` refuses with `auth.last_admin` has already lost all of that; and a role changed to the protected role during the teardown is caught only by `deleteGuarded`, after the same loss. Repeating the call does not give any of it back, and the row is not reserved, because rolling a reservation back could reactivate an account another administrator suspended. When `deleteGuarded` committed and then threw, and the re-read failed or came from a lagging replica, the call fails and is audited as failed with the row gone: neither the second session revocation nor `AUTH_ACCOUNT_DELETED` nor `afterAccountDeletion` runs, a retry answers `404 auth.user_not_found`, and the host reconciles what it erases in that hook. A succeeded audit means the account is gone, not that this call removed it.
- **`statuses` names what the surface reads.** `BymaxAuthAdminModule.forRoot({ statuses: { active, suspended } })` defaults to `'active'` and `'suspended'`; `suspended` must be one of the authentication module's `blockedStatuses` (compared case-insensitively) or, once a `BYMAX_AUTH_USER_DIRECTORY_REPOSITORY` is bound, the module fails at boot; a host without one keeps its own `blockedStatuses`. Both registrations refuse what they do not read, with a `BymaxAuthAdminModule:` message that never prints a value, and an unknown key is named in it. `forRoot` takes only `auth`, `isGlobal`, `statuses`, `protectedRole` and `platform`; `forRootAsync` takes only `auth`, `isGlobal`, `imports`, `inject` and `useFactory`, so a `statuses`, `protectedRole` or `platform` beside the factory fails the registration instead of being dropped. A `statuses` that is not an object, or holds a key other than `active` and `suspended`, fails the boot on both.
- **`forRootAsync` takes `statuses`, `protectedRole` and `platform` late.** `BymaxAuthAdminModule.forRootAsync({ auth, imports, inject, useFactory })` reads them from a factory (it may return a promise), for a host that has them only from its own asynchronous configuration. The factory's result passes the same boot checks as `forRoot`'s options. The factory must return an object, and its only keys are `statuses`, `protectedRole` and `platform`: `null`, `undefined`, a string, a number, an array or any other key (a misspelled `protectedRoles`, say) fails the boot with a `BymaxAuthAdminModule:` message that never prints a value, and an unknown key is named in it. `auth` and `isGlobal` stay static, because the module's shape is decided before any factory runs. The blocked-status check applies to the factory's result too: with a user directory bound, a `suspended` status outside `blockedStatuses` fails the boot.

### Platform administrators: `PlatformAdminService`

`BymaxAuthAdminModule` also exports `PlatformAdminService`, the administrative surface of the platform plane: who may sign in to the operator's own console. The library mounts **no route** for it: an unauthenticated route that creates the most privileged identity is a takeover primitive, so the write is for a bootstrap script or a console the host protects itself. Every method but `describeConfig()` takes the caller, which must be a platform administrator (`plane: 'platform'`) or a named `SystemActor`; a dashboard actor answers `403 auth.forbidden` before any repository is read. `describeConfig()` takes no actor and shows role and status names, so the host decides who may see it.

- **`describeConfig()`** reports whether the platform plane is on, which optional repository methods exist (`canList`, `canCount`, `canCreate`; they report the repository method only, and a create also needs an `onAdminAction` hook and a non-empty `roles.platformHierarchy`), `platform.mfa`, `checkStatus`, the page bounds, the platform status names, the protected platform role (`null` when the plane is off) and the platform roles. It carries no secret.
- **`listAdministrators(params, actor)`, `countAdministrators(actor)` and `getAdministrator({ id }, actor)`** read through the guarded `IPlatformUserRepository`. The service copies each row field by field into a `PlatformAdministratorView` (`id`, `email`, `name`, `role`, `status`, `mfaEnabled`, `isBlocked`, `mfaEnrollmentRequired`, `lastLoginAt`, `createdAt`, `updatedAt`; `isBlocked` compares the status with `blockedStatuses` ignoring letter case, and `mfaEnrollmentRequired` is true when `platform.mfa` is `'required'` and no factor is enrolled): a `passwordHash`, `mfaSecret` or `mfaRecoveryCodes` a host row carries never leaves it. `limit` is 1 to 100 (default 25) and `statuses`, when given, holds 1 to 10 entries; an empty list is `400 auth.validation` and never reaches the store. An unknown id is `404 auth.user_not_found`.
- **`createAdministrator({ email, name, password, role }, actor)`** stores an active administrator without a second factor, so under `platform.mfa: 'required'` the first sign-in is the enrolment-only path. The e-mail is trimmed, lower-cased and checked with `isEmail`, the name is 2 to 128 characters and the password 1 to 128 and not blank, so what is stored can always sign in through `PlatformLoginDto`; the role must be a key of `roles.platformHierarchy`, and the password also goes through the library's own policy and hash; it appears in no log, no audit detail and no error the caller receives. A `SystemActor` may grant any role; a platform administrator only a role its own role includes. A taken e-mail changes nothing and answers `{ created: false, administrator }` with the existing row, whatever else was passed. It is audited as `platform.admin.create`, the `succeeded` event carrying `created` and the administrator's `id`. A row the repository stored but answered in a shape the service cannot read is still audited as created (with the `id` when it holds a non-empty string), and the call answers `auth.internal`. One log line records only whether the row was created, never the address. Without an `onAdminAction` hook it answers `503 auth.audit_unavailable` before anything is hashed: a bootstrap script registers a hook, even a console one.

Without a repository every call but `describeConfig()` answers `501 auth.feature_not_configured` with `details.missing: ['repository']`; with one that lacks the method a call needs (`findById`, `findByEmail`, `list`, `count` or `create`), `details.missing` names that method. Both come before any hash and any audit event. The service needs the `BYMAX_AUTH_PLATFORM_USER_REPOSITORY` the platform plane already requires. A host that reads the repository itself wraps it with `guardPlatformUserRepository(repository)`, exported from the main entry. The password policy and hash reach the service through `BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER`, an `IPlatformPasswordPreparer` the library binds itself; a host does not provide it. **Role, status and sessions.** `changeAdministratorRole({ id, role }, actor)`, `suspendAdministrator({ id, reason? }, actor)`, `reactivateAdministrator({ id }, actor)` and `revokeAdministratorSessions({ id }, actor)` answer the administrator's `PlatformAdministratorView`; an unknown `id` answers `404 auth.user_not_found`. A platform administrator may act only on an administrator whose role its own role includes (`403 auth.insufficient_role` otherwise; unrelated roles are refused) and not on itself (`403 auth.forbidden`), except that it may revoke its own sessions; a `SystemActor` is bound by neither. A role change grants only a role the actor's own role includes. The write compares the role and status it read, re-reads on a lost race and re-checks the actor's reach on the row it now sees, and answers `409 auth.account_state_conflict` when it keeps losing, and refuses to leave the protected role without a non-blocked holder (`409 auth.last_admin`). A role change ends the administrator's access tokens and keeps the sessions: the next refresh signs the role the row holds by then. A suspension revokes every session and token, and runs again on an administrator already suspended, so a failed earlier attempt can be repeated. A reactivation of a suspended administrator first revokes every session, on each row a lost race re-reads and after the reach check, then restores `platform.statuses.active`; if that revocation fails the account stays suspended and the call fails. A reactivation ends only the sessions that exist when it sweeps: if a suspension fails while another status change of the same administrator is running, repeat it or call `revokeAdministratorSessions`. Reactivating an administrator who is already active revokes nothing, and a row holding any other status answers `409`. On a suspension `reason` is optional, a string of at most 500 characters, and goes only to the audit event. Each call is audited as `platform.admin.role_changed`, `suspended`, `reactivated` or `sessions_revoked`, the closing event of a role change, a suspension and a reactivation carries `unchanged` (`true` when the write changed nothing), and a revocation carries none. A call whose deployment lacks a part answers `501 auth.feature_not_configured` before anything is written, with `details.missing` naming the first one: `platform` (the plane is off, or it has no protected role; this holds for all four calls), `repository`, `findById` (all four calls, which read the row), `updateRole` (role change), `updateStatusGuarded` (suspension and reactivation) or `platformAuth` (the library's authentication service, needed by all four calls to end sessions and tokens). `platformAuth` is present only with `controllers.platform: true`, so a host that enables the plane but mounts its own routes gets `501` on all four. The caller's reach is judged on the role in the actor object the host passes: after a demotion whose token invalidation failed, or a direct write to the row, the old role still counts until that access token expires. A closing event of `failed` means the call did not complete; the role or status write may already stand, and repeating the call completes it. Without an `onAdminAction` hook it answers `503 auth.audit_unavailable`. `describeConfig()` reports `canChangeRole`, `canSuspend`, `canReactivate` and `canRevokeSessions`. **Second factor and passwords.** `resetAdministratorMfa({ id }, actor)` removes the administrator's second factor through `MfaService.resetMfa(id, 'platform')`, ends every session of the administrator whether or not a factor was enrolled, and answers its view; the reach rule is checked once, on the row read before the clear, and the actor's own `id` is refused (`403 auth.forbidden`). An administrator whose status is blocked is refused by the second-factor service with that status's code: its factor stays and no session ends, so reactivate it first. `setAdministratorPassword({ id, password }, actor)` is for a `SystemActor` only (any other actor answers `403 auth.forbidden`): it hashes the password with the library's policy, stores it and revokes every session and token of the administrator; it does not clear the login lockout counter. `changeOwnPassword({ currentPassword, newPassword, sid? }, actor)` is for a platform administrator and changes its own password: the current password is proved first (`401 auth.invalid_credentials` otherwise), then the new one is checked against the policy, the row is read again and the new hash is stored, and every other session ends. If the row now holds another password hash the call answers `409 auth.account_state_conflict`, if it was blocked meanwhile `403`, and if it was removed `404`; nothing is written. The port has no compare-and-set, so a write landing between that last read and the update is not detected. Recovery advice: suspend, set the password, then reactivate; reset the second factor after the reactivation, because a blocked account's reset is refused. `sid` is the caller's session id; with a `sid` that names one of its live sessions that session's refresh token is kept, and without one, or with one that matches no live session, every session ends. The epoch bump that ends the other sessions' access tokens also ends the caller's current access token; its refresh session stays, so the next refresh signs a new one. If the call fails after the write, the new password may already be current. The calls are audited as `platform.admin.mfa_reset`, `platform.admin.password_set` and `platform.admin.password_changed`; a call whose deployment lacks a part (after `platform` and `repository`: `findById`, then the write it ends in (`updateMfa` for the reset, `updatePassword` for the two password calls), then `mfa`, `platformAuth` or `reauthentication`) answers `501` with `details.missing` naming it, before the audit event, and one without the audit hook answers `503` before any hash or write. Neither password reaches a log line, an audit event or an error. `describeConfig()` also reports `canResetMfa`, `canSetPassword` and `canChangeOwnPassword`, and `isManagementConfigured`: `true` when the plane is enabled and `canList`, `canCount`, `canCreate`, `canChangeRole`, `canSuspend`, `canReactivate` and `canRevokeSessions` all hold. The second-factor and password flags stay out of it, so a deployment without a second factor is still managed. Like `canCreate`, it does not cover the `onAdminAction` hook or an empty `platformHierarchy`. `PlatformAuthService.revokeOtherPlatformSessions(userId, sid)` ends every refresh session of the administrator except the one whose id is `sid`, and announces `other_sessions_revoked`; a `sid` that is absent, malformed or matches no live session ends every session.

**Creating the first administrator.** No HTTP route creates it, and an application must never mount one that is unauthenticated: the first administrator is created by a script that builds the application without an HTTP adapter and calls the service as a system actor. The host module binds `BYMAX_AUTH_PLATFORM_USER_REPOSITORY` with an implementation of `create` and `findByEmail`, and registers `onAdminAction`: without the hook the call answers `503 auth.audit_unavailable` before anything is hashed. The password comes from the environment or from standard input, never from an argument, because an argument is visible in the process list and in shell history.

```ts
import { NestFactory } from '@nestjs/core'
import { PlatformAdminService } from '@bymax-one/nest-auth/admin'

import { AppModule } from './app.module'

async function main(): Promise<void> {
  const password = process.env['PLATFORM_ADMIN_PASSWORD']
  const email = process.env['PLATFORM_ADMIN_EMAIL']
  if (password === undefined || email === undefined) {
    throw new Error('Set PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD')
  }
  const context = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] })
  try {
    const admins = context.get(PlatformAdminService, { strict: false })
    const { created } = await admins.createAdministrator(
      { email, name: 'Platform Admin', password, role: 'SUPER_ADMIN' },
      { system: true, name: 'cli:create-platform-admin' }
    )
    console.log(created ? 'administrator created' : 'an administrator with that e-mail exists')
  } finally {
    await context.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'create-platform-admin failed')
  process.exitCode = 1
})
```

The `role` passed must be a key of `roles.platformHierarchy` (the script uses `'SUPER_ADMIN'`). Running it twice is safe: the second run answers `created: false` and leaves the stored password as it was. The account is active and has no second factor, so under `platform.mfa: 'required'` its first sign-in is enrolment-only.

**The platform plane has its own `statuses` and `protectedRole`.** `BymaxAuthAdminModule.forRoot({ auth, platform: { statuses, protectedRole } })` (and the same object returned by a `forRootAsync` factory under `platform`) names the status strings of platform administrators, default `'active'` and `'suspended'`, and the platform role whose last non-blocked holder a role change or a suspension protects. `protectedRole` must be a key of `roles.platformHierarchy`; when it is omitted it is the one role that includes every other, and with the platform plane enabled and neither, the module refuses to start. With the plane off it is not read, so a host that never enabled it still boots. With the platform plane enabled and a platform user repository bound, `platform.statuses.suspended` must be one of `blockedStatuses` and `platform.statuses.active` must not be (both compared ignoring letter case), or the module fails at boot, as the account plane's does. `platform` takes only `statuses` and `protectedRole`: any other key fails at boot with a message that names the key (`platform has an unknown key '<key>'`) and lists `statuses` and `protectedRole` as the only keys, and the refusals about `statuses` are worded `platform.statuses`. `createAdministrator` stores `platform.statuses.active`.

---

### Tenant registry: `TenantAdminService`

`BymaxAuthAdminModule` also exports `TenantAdminService`, the administrative surface of the tenant registry. It needs the host's `ITenantRegistry` bound to `BYMAX_AUTH_TENANT_REGISTRY` and mounts **no route**. Every method but `describeConfig()` takes the caller, which must be a platform administrator (`plane: 'platform'`) or a named `SystemActor`; a dashboard actor answers `403 auth.forbidden` before the registry is touched.

- **Reads:** `listTenants`, `getTenant` and `countTenants` read through the registry; `describeConfig()` reports which registry methods exist (`canCreate`, `canUpdate`, and the read flags). The write flags report the registry method only: a write also needs an `onAdminAction` hook, and the four status writes need `update`.
- **`createTenant(input, actor)`** stores a new `active` tenant and returns the row. **`updateTenant(tenantId, expectedVersion, patch, actor)`** changes its display name, host label, domains or metadata and returns the new row; `expectedVersion` is the version you read. Input is validated before any I/O: ids 1 to 128 characters not starting with `~`, a display name of 1 to 128, at most 10 domains, at most 20 metadata keys of 1 to 64 characters with values of at most 512. A host label may not start with `xn--` (the punycode prefix of an internationalised name) or be reserved, in any case; a custom domain may still be a punycode name such as `xn--bcher-kva.example`. A domain may not be the base domain or sit at any depth under it (`example.org` and `a.b.example.org` under the base `example.org`; `notexample.org` is fine), because the gate reads those names as host labels. `input` and `patch` must be plain objects: a class instance, such as the one `ValidationPipe({ transform: true })` builds, answers `400`.
- **`suspendTenant({ tenantId, reason? }, actor)`**, **`resumeTenant({ tenantId }, actor)`**, **`scheduleTenantDeletion({ tenantId, deleteAfter, reason? }, actor)`** and **`cancelTenantDeletion({ tenantId }, actor)`** move a tenant between statuses and return the row. `reason` is at most 256 characters; `deleteAfter` is a `Date` at least `tenants.minDeletionDelayDays` days ahead. Suspending and resuming a tenant that is pending deletion answers `409 auth.tenant_conflict` with `details.field: 'status'`. Resuming clears `suspendedAt`. Cancelling restores `suspended` when the tenant was suspended before the deletion was scheduled, and `active` otherwise. A deletion whose instant has passed can be neither cancelled nor scheduled again (`409`, `status`); scheduling a deletion not yet due again moves its instant. **A request that changes nothing** (suspending a suspended tenant, cancelling when nothing is scheduled, scheduling the same instant) answers with the row, rewrites the cache and records **no event**. A write that finds the row has moved on re-reads it and decides again, up to three attempts, under the one `requested` event; after three it answers `409` on `version`.
- **`auth.tenant.deletion_due`** reports, at least once, that a scheduled deletion has come due. The library deletes nothing: when a lookup (`assertUsable` or the host resolver) reads a `pending_deletion` row whose instant has passed, it calls `onAdminAction` once with the system actor `system`, the tenant as target, outcome `succeeded` and `details.deletionScheduledFor`; the host purges. A claim of 60 seconds keeps concurrent lookups from reporting together, a hook that throws, or does not answer within 3 seconds, leaves the claim to expire so a later lookup reports again, and a hook that returns in time is remembered for 90 days. Before it calls the hook the lookup reads the tenant again from the registry, not from the cache, and reports only when that row is still `pending_deletion` at the same instant: a deletion cancelled or moved while an old entry is still cached is not reported, and nor is one whose read fails or takes more than 3 seconds (the claim then expires and a later lookup tries again). A slow registry and a slow hook can delay one lookup by up to 3 seconds each, apart from the Redis commands, which the client's `commandTimeout` bounds. A cancel can still land between that read and the purge, so the host reads the tenant again right before it purges. The report never fails the lookup, so the hook must tolerate a repeat. It comes from a lookup: a tenant nobody looks up is never reported, and nor is any while the mode is `off`. A host that needs certainty lists the pending tenants itself.
- **All six writes are audited** as `auth.tenant.created`, `auth.tenant.updated`, `auth.tenant.suspended`, `auth.tenant.resumed`, `auth.tenant.deletion_scheduled` and `auth.tenant.deletion_cancelled` (`requested`, then `succeeded` or `failed`; a write the registry stored whose cache overwrite failed is `succeeded` with `cacheUpdated: false`, a status write whose first read finds the tenant already in the wanted status records no event, and one whose re-read, after the row moved on, finds it closes `succeeded` with `changed: false`, a status write the row refuses after `requested` (a deletion whose instant passed while the write waited for the audit hook or, in a cancel, for Redis) closes `failed` with `409 auth.tenant_conflict` on `status`, an answer that is not the row the port promises is `failed` with `registryAnswered: true`, and a registry call that rejects with anything but a collision is `failed` with `outcomeUnknown: true`, because the row may have been stored; a collision, a missing tenant and a stale version are plain `failed`) and need `onAdminAction`; with none they answer `503 auth.audit_unavailable`, and a hook that fails on `requested` answers `503 auth.audit_failed` with nothing written. A registry without the method answers `501 auth.feature_not_configured`.
- **Errors:** `400 auth.validation` for a malformed input; `404 auth.tenant_not_found` for an update of a missing tenant; `409 auth.tenant_conflict` with `details.field` set to `version` (the row moved on: read it again), or to `id`, `hostLabel` or `domain` (already taken), or to `status` (a status write the row's status or instant forbids, answered before `requested` or, when the instant passes while the write waits for the audit hook or, in a cancel, for Redis, after it, closed `failed`); `503 auth.tenant_registry_unavailable` when the registry or the cache cannot answer, or answers a row the port does not promise (the wrong id, a create not at version 1 and `active`, an update not at the expected version plus one, a status write whose status or `deletionScheduledFor` or `suspendedAt` is not the one written); `500 auth.internal` when the row it answers is malformed.
- **After a `503` or a `500 auth.internal`:** the write may have reached the registry. Read the tenant with `getTenant`. If it is there, an update with the version it now holds rewrites the cache; a repeated `createTenant` answers `409` on `id` and does not.
- **The cache:** with `tenants.mode` other than `off` and a `cacheTtlSeconds` above 0 the write overwrites the tenant's cached entries at once, so a lookup that follows is not held back by `cacheTtlSeconds`. The id entry is written only when the cache does not hold a newer version of the row, so two writers that cross end on the newer one, except that a create always replaces the entry: a create whose cache step finishes after a later write of the same new tenant puts version 1 back for up to `cacheTtlSeconds`. A change made outside the library, a tenant re-created by the host under an id whose higher version is still cached included, is seen after at most `cacheTtlSeconds`, 300 seconds at the most. With the mode `off` nothing is cached and nothing is written to Redis.

---

### Reading workspaces: `WorkspaceAdminService`

`WorkspaceAdminService` reads the workspaces of the tenants a back office serves. It is registered only when `workspaces` is enabled and the host bound its `IWorkspaceRepository`, so inject it with `@Optional()`. Its reads write nothing except that `listPendingInvitations` prunes expired entries from the workspace's invitation index, and it applies the actor rules of `AuthAccountAdminService` with one narrowing: a dashboard actor reads its own tenant and a platform actor reads across tenants. A system actor is refused with `403 auth.forbidden`, because these reads are for people.

- **`listWorkspaces`, `countWorkspaces`, `getWorkspace`, `listMembers` and `listPendingInvitations`** read one tenant; **`listWorkspacesAcrossTenants` and `countWorkspacesAcrossTenants`** are for a platform actor. A page is at most 100 rows and a query at most 128 characters; a `tenantIds` list holds at most 50 distinct ids. Every bound is refused with `400 auth.validation`, never clamped.
- **They need optional `IWorkspaceRepository` methods:** `list`, `count`, `listAcrossTenants` and `countAcrossTenants`. A read whose method the repository lacks answers `501 auth.feature_not_configured`; `listPendingInvitations` answers it too when workspace invitations are off. Their parameter and result types are `ListWorkspacesParams`, `ListWorkspacesAcrossTenantsParams`, `CountWorkspacesParams`, `WorkspaceDirectoryRow`, `WorkspaceDirectoryPage` and `WorkspaceCounts`; the invitation page is `InvitationPage`. A host that reads the repository itself wraps it with `guardWorkspaceRepository(repository)`, the same view the admin module takes. `runWorkspaceDirectoryConformance` in `@bymax-one/nest-auth/testing` checks them, and skips by name what the repository does not provide.
- **`describeConfig()`** reports, without a read, what this host can do and every bound it enforces (`AdminWorkspaceConfig`). A back office reads it to show only what answers.
- **A row** carries the workspace, `memberCount`, up to three `owners` (oldest membership first, with name and e-mail; an owner whose user row is gone comes back with the id and an empty name and e-mail), the full `ownerCount` and `pendingInvitationCount`. That count is an upper bound: an invitation that has expired stays in it until the next listing of the workspace's invitations drops it, and it is `null` when invitations are off or the count did not answer in 2 s.
- **These reads are not audited.** A read is audited only when it returns another person's sessions; no workspace read does, so `onAdminAction` is not required for them. They return e-mail addresses **in full**, and the controller must not log the results. A host that wants a trail of reads records it in its own controller.
- **A repository that answers a malformed row, or a row of another tenant, fails the read with `auth.internal`**; the host's own error text never reaches the caller, and neither does a date whose conversion throws. Three cases answer otherwise: `getWorkspace`, `listMembers` and `listPendingInvitations` answer `404 auth.workspace_not_found` for a workspace of another tenant, `listMembers` drops a membership row of another tenant or workspace, or one that names no tenant, and an owner of another tenant keeps its id with an empty name and e-mail. A workspace row or an owner's user row that names no tenant (the field missing or not a string) is not another tenant's: it is the repository's fault and answers `500 auth.internal`. A **workspace row** with no tenant fails `listWorkspaces`, `listWorkspacesAcrossTenants`, `getWorkspace`, `listMembers`, `listPendingInvitations` and the status changes; a status change reads the workspace first, so nothing is written. An **owner's user row** with no tenant fails only the calls that read owners, `listWorkspaces`, `listWorkspacesAcrossTenants` and `getWorkspace`, and the status changes on a repository that has `list`, which read the workspace back **after** the write: the status may already be stored, and the closing event is `succeeded`, when that `500` arrives. `listMembers` and `listPendingInvitations` never read owners. `listMembers` rebuilds each membership field by field from `AuthMembership`, so a field the host's row carries beyond it never reaches the caller; an omitted `invitedByUserId` reads as `null`, and a page longer than the limit asked for fails with `auth.internal`.

### Changing a workspace's status: `suspendWorkspace`, `reactivateWorkspace`, `restoreWorkspace`

`WorkspaceAdminService` also changes the status of a workspace for an operator, through `WorkspaceService.changeStatusForOperator` (its argument type is `OperatorWorkspaceChange`). Each call is audited as `auth.workspace.suspended`, `auth.workspace.reactivated` or `auth.workspace.restored` **before** it writes (through `onAdminAction`; a host without the hook, or whose hook fails, answers `503` and nothing is written), ends every member's cached access, and returns an `AdminWorkspaceChange`: the workspace as `getWorkspace` answers it when the repository has a `list`, and otherwise (read back with `findById`) the workspace fields alone, with `memberCount`, `owners`, `ownerCount` and `pendingInvitationCount` **absent**, never `null`, `0` or `[]` (`getWorkspace` still answers `501` there). The `requested` event carries `details: { to }`, the status the verb leads to; the closing event adds `from`, the status read before the write (equal to `to` on a repeat, the refusing status on a `409`, absent when the call failed before the read). The persisted workspace event keeps its own name, `workspace.suspended`, `workspace.reactivated` or `workspace.restored`, with `actorUserId: null` and the operator in `actorPlane` and `actorId`; it reaches `onWorkspaceEvent` too.

- **`suspendWorkspace(ref, actor, { reason? })` and `reactivateWorkspace(ref, actor)` are for a platform actor.** A dashboard actor answers `403 auth.forbidden`. The `reason` is one to 500 characters and is checked before the audit. It is not in the `onAdminAction` details, a log, or the audit rows a workspace member reads, but it is stored with the persisted `workspace.suspended` event, and `onWorkspaceEvent` receives that whole event with the `reason`: do not forward it to a workspace member. The `reason` of a repeat (a suspend of a workspace that is already suspended) is not stored.
- **`restoreWorkspace(ref, actor)` takes a platform actor or a dashboard actor of the workspace's tenant.** The workspace must be `pending_deletion` and inside its grace period. An unknown workspace, one of another tenant and one past its grace period answer `404 auth.workspace_not_found`; an `active`, `suspended` or `deleted` one answers `409 auth.workspace_status_conflict`.
- **A restore can bring back a workspace with no owner.** When the only owner scheduled the deletion and then deleted their account, `MembershipService.removeAllForUser` removed their membership, and no member can restore the workspace; an operator can during the grace period. A co-owner still can: on the restore route only an owner restores a workspace pending deletion, and the owner role must hold `deleteWorkspace`. The workspace comes back `active` with **no owner**: `ownerCount` is `0` when the repository has a `list`. No member can become owner through the library, so the host assigns one in its own store. The restore also cancels the deletion that owner asked for.
- **A repeat is safe.** Suspending a suspended workspace or reactivating an active one writes nothing and reports nothing, but ends the cached access again, so a call that failed on the bump is repaired by repeating it. A restore is not repeatable: when its write went through and the bump failed, the workspace is `active` and a repeat answers `409`; call `WorkspaceAccessService.invalidateWorkspace` to repair the cache. In every verb a bump that fails after the write fails the call, and the closing event is `failed` although the status changed.
- **Reactivating stores no deletion schedule.** A workspace that was suspended and reactivated is `active` with none, and `finalizeDeletion` answers `not_pending` for it until an owner schedules a deletion again. A suspended workspace is never finalized.
- **A suspend or reactivate that lost a race is re-read.** If the workspace holds the wanted status, it counts as a repeat; if it is gone, `404`; any other status, `409`.
- **A member's `scheduleDeletion` and `restore` answer `409 auth.workspace_status_conflict` when a suspension wins their race** (they answered `404`).
- **The calls work without `list`.** Only the four directory fields of the answer depend on it. A `list` that exists and fails fails the call after the write: the closing event is `succeeded` and the change may already be stored, so a repeat of `suspendWorkspace` or `reactivateWorkspace` succeeds and a repeat of `restoreWorkspace` answers `409`. An owner's user row that names no tenant fails the same way, and a repeat of `suspendWorkspace` or `reactivateWorkspace` answers `500 auth.internal` too.
- **Exports.** `AdminWorkspaceChange` is exported from `@bymax-one/nest-auth/admin` next to `AdminWorkspaceSummary`; the admin services are documented in this section and are not in a table of exports.

### Reading the event log: `AuthEventsAdminService`

`AuthEventsAdminService` reads the authentication event log for a back office, of one tenant or, for a platform actor, of several. It is registered with the admin module whatever the host binds; a read answers `501 auth.feature_not_configured` unless `events.enabled` is on and the host bound `BYMAX_AUTH_EVENT_REPOSITORY` with its `list` method. A dashboard actor reads its own tenant and a platform actor reads any tenant; the system caller is refused with `403 auth.forbidden`.

- **`listEvents(params, actor)`** returns one page of `AuthEventView`, newest first. `tenantId`, `from` and `to` are required; `from` is inclusive and `to` exclusive, both ISO-8601 instants with a `Z` offset, and the window is at most `events.maxWindowMs`. `types`, `reasons`, `userId`, `email`, `ip`, `sessionFamily` and `plane` narrow the read; `limit` is at most `events.maxLimit` and defaults to `events.defaultLimit`. Every bound is refused with `400 auth.validation`, never clamped, and so is an own key that is not a parameter, an own symbol key, an own accessor, and a parameter the call only inherits.
- **A caller paging keeps the same `from` and `to`.** The cursor is sealed to the tenant, the window and every filter, so a `to` that moves restarts the read at the first page; the store's cursor reaches the caller signed but readable, so it must carry nothing the caller may not see (no address, no email); `limit` may change between pages.
- **Every read is audited, and the audit comes first.** The method records `auth.events.read` through `onAdminAction` before the store is asked, with the tenant, the window and the page size, and never a filter value. A host with no `onAdminAction` hook gets `503 auth.audit_unavailable`, and one whose hook throws gets `503 auth.audit_failed`; the store is not asked in either case.
- **A view carries a network and a handle, never the address.** `ipMasked` is the address with its host part hidden (`198.51.100.x`) and `ipHandle` is a keyed hash of the address the store holds, so two events of one address share a handle. Under `events.storeIp: 'masked'` the store holds the network, so the handle groups by network, and every row stored without an address shares the handle of `unknown`. The `ip` filter is reduced to the stored form before the store sees it; `ip: 'unknown'` is `400`. A caller who may filter by `ip` can confirm a guessed address: under `storeIp: 'full'` the host part behind `ipMasked` is found by trying candidate addresses, and `storeIp: 'masked'` prevents it. After a host switches `storeIp`, rows written under the other mode do not match an `ip` filter.
- **`email` is normalized as login does** (trimmed, lowercased). With `events.storeEmail: 'none'` the store holds no address, so the filter matches nothing.
- **A row the store returns outside the tenant, the window or a filter is left out, counted in the audit record and logged as `AUTH_EVENTS_STORE_OUT_OF_SCOPE`, with no value.** A page can therefore hold fewer rows than `limit`. A store that answers a malformed page, fails, or does not answer within `events.timeoutMs` gives `503 auth.service_unavailable`.
- **`describeConfig()`** reports, with one bounded probe of the store, whether the store is configured and reachable and every bound the reads enforce (`AuthEventsConfig`). The probe asks for one row and discards the answer unread.
- **The audit hook sees tenant ids and counts, and the caller sees e-mail addresses in full.** The controller must not log the results.

#### The vocabulary and who may read it

An event has one of these types. `login_failed` and `sessions_revoked` carry a reason; a reason outside the list of its type is stored as `null`, and every other type only ever carries `null`. The types and reasons are exported as `AUTH_EVENT_VOCABULARY` and the values of `via` as `AUTH_EVENT_VIAS`.

<!-- auth-event-vocabulary:start -->

| Type                         | Reasons                                                                                                                                                                                                                          |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `login`                      | none                                                                                                                                                                                                                             |
| `login_failed`               | `invalid_credentials`, `account_blocked`, `email_not_verified`, `locked_out`                                                                                                                                                     |
| `logout`                     | none                                                                                                                                                                                                                             |
| `register`                   | none                                                                                                                                                                                                                             |
| `lockout`                    | none                                                                                                                                                                                                                             |
| `refresh_token_reuse`        | none                                                                                                                                                                                                                             |
| `mfa_challenge_failed`       | none                                                                                                                                                                                                                             |
| `mfa_enabled`                | none                                                                                                                                                                                                                             |
| `mfa_disabled`               | none                                                                                                                                                                                                                             |
| `mfa_reset`                  | none                                                                                                                                                                                                                             |
| `password_changed`           | none                                                                                                                                                                                                                             |
| `password_reset`             | none                                                                                                                                                                                                                             |
| `email_verified`             | none                                                                                                                                                                                                                             |
| `email_changed`              | none                                                                                                                                                                                                                             |
| `sessions_revoked`           | `logout`, `session_revoked`, `other_sessions_revoked`, `all_sessions_revoked`, `account_unavailable`, `password_changed`, `password_reset`, `mfa_enabled`, `mfa_disabled`, `session_evicted`, `refresh_reuse`, `account_deleted` |
| `oauth_login`                | none                                                                                                                                                                                                                             |
| `account_deleted`            | none                                                                                                                                                                                                                             |
| `account_deletion_scheduled` | none                                                                                                                                                                                                                             |
| `account_deletion_cancelled` | none                                                                                                                                                                                                                             |
| `unlock`                     | none                                                                                                                                                                                                                             |

<!-- auth-event-vocabulary:end -->

A dashboard controller reads the tenant and the actor from the verified token, never from the body, and sits behind the application's own admin guard:

```ts
import { Body, Controller, Post, UseGuards } from '@nestjs/common'
import { CurrentUser, JwtAuthGuard, Roles, RolesGuard } from '@bymax-one/nest-auth'
import type { DashboardJwtPayload } from '@bymax-one/nest-auth'
import { AuthEventsAdminService } from '@bymax-one/nest-auth/admin'
import type { AdminActorInput, ListAuthEventsInput } from '@bymax-one/nest-auth/admin'

@Controller('back-office/auth-events')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class BackOfficeAuthEventsController {
  constructor(private readonly events: AuthEventsAdminService) {}

  // The tenant and the actor come from the verified token; a tenant in the body is replaced.
  @Post('search')
  search(
    @CurrentUser() caller: DashboardJwtPayload,
    @Body() body: Omit<ListAuthEventsInput, 'tenantId'>
  ) {
    const actor: AdminActorInput = {
      plane: 'dashboard',
      userId: caller.sub,
      role: caller.role,
      tenantId: caller.tenantId
    }
    return this.events.listEvents({ ...body, tenantId: caller.tenantId }, actor)
  }
}
```

> **Warning.** An event log that an ordinary user can reach is an oracle about other people's accounts: it answers who signed in, from which network, and which addresses exist. The library authorizes nothing here beyond the tenant of the actor; the route, the guard and the role are the host's, so put the route behind the strictest admin guard the application has.

#### Reading across tenants: `listEventsAcrossTenants`

- **`listEventsAcrossTenants(params, actor)`** returns one page of `AuthEventViewAcrossTenants` (an `AuthEventView` with the `tenantId` of its row), newest first, for a **platform actor only**. A dashboard actor and the system caller are refused with `403 auth.forbidden` before the store is asked. `params` is `ListAuthEventsAcrossTenantsInput`: the same window, filters and page as `listEvents`, with `tenantIds` in place of `tenantId`; a call that sends `tenantId`, or `tenantIds` to `listEvents`, is `400 auth.validation`.
- **`tenantIds` is one to 50 distinct ids of 1 to 128 characters, or absent.** Absent, or an own `undefined`, reads every tenant and the platform plane, so a host that derives the list from its own data must refuse when that list is missing. A row of the platform plane carries the empty tenant (`tenantId: ''`), so it is returned only when `tenantIds` is absent.
- **A caller paging keeps the same `from`, `to` and `tenantIds`.** The cursor is sealed to the kind of read and the tenants it named, in any order, so a read that names other tenants, or none, restarts at the first page.
- **The audit record names the scope, never a tenant.** `auth.events.read` carries `scope` (`tenants` or `all`) and `tenantCount`, with no tenant id and no filter value; the same `503` applies when the host has no `onAdminAction` hook.
- **Exports.** `@bymax-one/nest-auth/admin` exports `AuthEventsAdminService` and the types of its inputs and results.

```ts
import { Body, Controller, Post, UseGuards } from '@nestjs/common'
import {
  CurrentUser,
  JwtPlatformGuard,
  PlatformRoles,
  PlatformRolesGuard
} from '@bymax-one/nest-auth'
import type { PlatformJwtPayload } from '@bymax-one/nest-auth'
import { AuthEventsAdminService } from '@bymax-one/nest-auth/admin'
import type { AdminActorInput, ListAuthEventsAcrossTenantsInput } from '@bymax-one/nest-auth/admin'

@Controller('platform/auth-events')
@UseGuards(JwtPlatformGuard, PlatformRolesGuard)
@PlatformRoles('super_admin')
export class PlatformAuthEventsController {
  constructor(private readonly events: AuthEventsAdminService) {}

  @Post('search')
  search(
    @CurrentUser() caller: PlatformJwtPayload,
    @Body() body: ListAuthEventsAcrossTenantsInput
  ) {
    const actor: AdminActorInput = { plane: 'platform', userId: caller.sub, role: caller.role }
    return this.events.listEventsAcrossTenants(body, actor)
  }
}
```

#### Counting the events: `countByReason` and `countByIp`

- **`countByReason(params, actor)`** returns one row for each type and reason that has events in the window, `{ items: [{ type, reason, count }] }`; a missing reason stays `null`. **`countByIp(params, actor)`** returns the busiest addresses, `{ items: [{ ipMasked, ipHandle, count, distinctAccounts }], isComplete }`, busiest first. `from` is inclusive and `to` exclusive, with the window bound of `listEvents`; `types` narrows the read; every bound is refused with `400 auth.validation`, never clamped, and so is a key that is not a parameter.
- **The address is never returned.** Each row carries the network (`ipMasked`) and a keyed handle (`ipHandle`), as `listEvents` does. `distinctAccounts` counts accounts, an account being its plane, tenant and user id together, never a bare user id: the same id in two tenants, or on the dashboard and the platform plane, is two accounts.
- **`topN` is 1 to 50 and defaults to 10.** The service asks the store for one address more than `topN`, shows `topN`, and sets `isComplete: false` when the store held more. Without `types`, `countByIp` counts `login_failed` and `lockout`, intersected with `events.types`; when none of them is recorded it answers an empty, complete list without asking the store.
- **The tenant.** `countByReason` and `countByIp` take a `tenantId`: a dashboard actor of that tenant or a platform actor may call, and `''` names the platform plane, for a platform actor alone (`listEvents` does not take `''` and answers `400 auth.validation`; read the events of the platform plane with `listEventsAcrossTenants` and no `tenantIds`, whose rows carry `tenantId: ''`). `countByReasonAcrossTenants` and `countByIpAcrossTenants` take `tenantIds` (one to 50, or absent for every tenant and the platform plane) and are for a platform actor only. A dashboard actor on another tenant, and the system caller, answer `403 auth.forbidden` before the store is asked.
- **Audit.** Each call is audited as `auth.events.read` through `onAdminAction` before the store is asked, with the scope, the window and `topN`, never a tenant id of a read across tenants, a filter value or an address. A host with no hook gets `503 auth.audit_unavailable`; a store that fails, is slow or answers a shape that is not a count gets `503 auth.service_unavailable`.
- **A store must pass the conformance kit.** The order of `countByIp` and the answer for a window with no events are the store's: `runAuthEventPortConformance` from `@bymax-one/nest-auth/testing` checks them.
- `AuthEventsConfig` also reports `maxExportRows`, the resolved `events.maxExportRows`.

#### Exporting the events: `exportEvents`

- **`exportEvents(params, actor)`** returns an `AsyncIterable` of `AuthEventView`, newest first, for one tenant (`tenantId`) or, for a platform actor alone, the platform plane (`tenantId: ''`). It takes the window and the filters of `listEvents` and no `limit` or `cursor`: the export pages the store itself, at most `events.maxLimit` rows at a time. It mounts no route.
- **Checks happen at the call, reads at the first row.** A body that is not valid, an actor that may not export and a host with no event store are refused when `exportEvents` is called (`400`, `403`, `501`). Nothing is read and nothing is recorded until the first row is pulled.
- **The size is bounded.** `events.maxExportRows` caps the rows. When the log holds more, the export stops at the cap and the iterator's return value says `truncated: true`; read it with `next()`, since `for await` discards it. A store that repeats a cursor, answers an empty page with a cursor, answers a malformed page, answers more rows than it was asked for (a page that cannot be trusted, refused before any of its rows is yielded), or leaves out more than `events.maxExportRows` rows fails the export with `503 auth.service_unavailable`, closed `failed`; a page the store does not answer within `events.timeoutMs` does the same.
- **Every export is audited, from its first pull.** `auth.events.exported` is recorded `requested` before the first read (a host without an `onAdminAction` hook answers `503 auth.audit_unavailable` and no row is read) and `succeeded` or `failed` when the walk ends. The details carry the scope, the window, the names of the filters and the row count, `truncated` and `completed`, never a filter value or an address. A consumer that stops early closes `succeeded` with `completed: false`; one that abandons the iterator without closing it leaves only `requested`. A `signal` already aborted at the first pull throws its reason with nothing read and nothing recorded.
- **An abort is never a short file.** Aborting the optional `signal` ends the export before a page, between rows and while a page is awaited: the iterator throws the signal's `reason` at the next `next()`, never a summary of a cut export, and the record closes `failed` there; `return()` after an abort (a `break`) closes `succeeded` with `completed: false`, and an abort with no further pull leaves only `requested`. An abort that lands after the last row of the last page has nothing left to stop, so the export finishes `succeeded` with `completed: true`. The store receives a signal that aborts with either the caller's or the page timeout.
- **A row never carries the address.** Each view has `ipMasked` and `ipHandle`, as in `listEvents`. A row the store returns outside the tenant or the filters is left out, counted in the audit record and logged as `AUTH_EVENTS_STORE_OUT_OF_SCOPE`.
- **An e-mail address and a user agent are chosen by the person who signs in.** A CSV of the events must quote them as the audit export does, so that a cell that starts like a formula becomes text.

```ts
const walk = events.exportEvents({ tenantId, from, to, types: ['login_failed'] }, actor)
const lines = ['at,type,reason,email,userAgent']
let step = await walk.next()
while (step.done !== true) {
  const e = step.value
  lines.push([e.at, e.type, e.reason ?? null, e.email ?? null, e.userAgent].map(csvCell).join(','))
  step = await walk.next()
}
const { rows, truncated } = step.value
```

#### Purging the events: `purgeEvents` and `purgeEventsAcrossTenants`

- **`purgeEvents({ tenantId, before, limit }, actor)`** deletes at most `limit` events (1 to 10,000) older than `before` from one tenant, or from the platform plane with `tenantId: ''`, for a platform actor alone. **`purgeEventsAcrossTenants({ before, limit }, actor)`** does it across every tenant and the platform plane, for a platform actor alone. `before` is an ISO-8601 instant with a `Z` offset and is not in the future. A dashboard actor and the system caller are refused with `403`.
- **It returns `{ deleted, isComplete }`.** `isComplete` is `true` when fewer than `limit` went: the store deletes as many as `limit` allows, so none older than `before` is left in that scope. Call again until it is `true`:

```ts
let result
do {
  result = await events.purgeEvents({ tenantId, before, limit: 10_000 }, actor)
} while (!result.isComplete)
```

- **After a `503` from the store the outcome is unknown.** A store that throws, answers a malformed number or does not answer within `events.timeoutMs` leaves the audit record `failed` with `outcomeUnknown: true`, and the library never retries. Call again with the same `before`: it only deletes events older than that instant, so repeating it is safe. `503 auth.audit_unavailable` and `503 auth.audit_failed` come before the store is asked, so nothing was deleted; a closing event the hook fails to record is logged and changes neither the answer nor the outcome.
- **Every purge is audited** as `auth.events.purged`, recorded before the store is asked, with the scope, `before` and `limit`; the deleted count is recorded when it ends.

## ⏱️ Rate limit (what the library limits, and what a global limiter skips)

`@bymax-one/nest-auth/rate-limit` tells a host's own limiter which routes this library already limits, and describes those limits for an administration screen.

```ts
import { BymaxAuthModule } from '@bymax-one/nest-auth'
import {
  BymaxAuthRateLimitModule,
  AuthRateLimitDescriptionService
} from '@bymax-one/nest-auth/rate-limit'

// `authOptions` is your options factory, the function you would pass to `registerAsync` as `useFactory`.
const auth = BymaxAuthModule.registerAsync({ useFactory: authOptions })

@Module({ imports: [auth, BymaxAuthRateLimitModule.forRoot({ auth, isGlobal: true })] })
export class AppModule {}

// elsewhere: inject AuthRateLimitDescriptionService and call describe()
```

- **A global (`APP_GUARD`) or subclassed `AuthRateLimitGuard` is not recognised by the startup check.** Bind `AuthRateLimitGuard` itself with `@UseGuards` on the handler or its controller. The check fails closed: a handler guarded only that other way is reported as unguarded and the application does not start.
- **`AuthRateLimitIdentity` names the caller for your own limiter.** `BymaxAuthRateLimitModule.forRoot({ auth, planes?, isGlobal? })` also provides and exports it; bind it as the host's identity port with `{ provide: BYMAX_RATE_LIMIT_IDENTITY, useExisting: AuthRateLimitIdentity }`. `identify(request)` answers `{ tenantId, subjectId }`: a tenant-owned service key is `{ key.tenantId, key.id }`, an installation-level key is `{ '~apikey', key.id }` (`AUTH_RATE_LIMIT_API_KEY_TENANT`), a dashboard user is `{ tenantId, sub }` and a platform operator is `{ '~platform', sub }` (`AUTH_RATE_LIMIT_PLATFORM_TENANT`). `planes` (an `AuthRateLimitPlane[]`: `'api-key'`, `'dashboard'`, `'platform'`; all three by default, handed to the identity under `BYMAX_AUTH_RATE_LIMIT_PLANES`) limits which credentials it reads (`forRoot` throws on anything else, naming the option and not the value), and the result is an `AuthRateLimitSubject`. It never throws and never refuses a request, and it answers `undefined`, so that your limiter counts the client address, for no credential, a credential that does not authenticate (wrong, unknown, revoked or expired key, bad token), a tenant that starts with `~`, or a store that could not answer. **Anything that is not named is limited by address, never unlimited**, so a run of wrong secrets is counted against the caller's address. A key header that names no key does not hide a dashboard or platform token that authenticates, and a key that authenticates is named before any token. It checks the credential by the steps the guards take, with MFA and account status not required, which is enough to name a caller and not to admit one. It records no key use and calls no `onApiKeyRequest`.
- **Its cost, and why.** A global limiter runs before the route's guards, so a service-key request is read twice, here and again by `ApiKeyGuard`: two store reads and two digests, with the same steps for an unknown key and a wrong secret. A request is resolved once however many times your limiter asks. When it cannot name the caller because a store did not answer, or a tenant starts with `~`, it logs `AUTH_RATE_LIMIT_IDENTITY_UNAVAILABLE` with a `reason`, at most once per 30 seconds per reason, and no fault text.
- **`readAuthenticatedRateLimitSubject(request)`** reads the same subject from `request.apiKey` or `request.user`, with no store read. It verifies nothing: use it only on a route after the guards ran, for example in a limiter that is bound as a route guard. Where your limiter runs first, use `identify`.

- **Which routes another limiter skips is answered per application, through core's port.** The module provides `AuthRateLimitExternalLimiter` under `BYMAX_RATE_LIMIT_EXTERNAL_LIMITER`, the port `@bymax-one/nest-core` **1.9.1 or later** reads from the application it runs in. It answers `true` for a handler only when `rateLimit.enabled` is `true`, the handler declares `@AuthRateLimit` **and** `AuthRateLimitGuard` is bound on the handler or its controller, so two applications built from the same controller classes in one process never decide for each other. `isLimitedByAuthRateLimit(handler, controller, options)` answers the same question for one handler, and `AUTH_RATE_LIMIT_METADATA` names the key `@AuthRateLimit` writes. **No handler metadata is written by default.** Binding the port yourself as well makes core refuse to start, because it finds two providers.
- **`rateLimit.writeExternalMarker: true` (typed `BymaxAuthRateLimitMarkerOption`) writes the metadata as well, for a limiter that is not core's.** Every handler that carries `@AuthRateLimit` then gets `bymax-one:rate-limit:external` set to `true` (`BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA`) on the same terms as above, at startup, and `AuthRateLimitMarkerService` does the marking. **Mixed-application caveat:** the metadata is one value on the handler function, shared by every application of the process built from the same controller classes, so it fails closed: it reads `true` only while every such application enforces the limit, and an application with the limiter off writes `false` for the rest of the process whatever order they started in. A process where some applications enforce the limit and some do not therefore counts the enforcing application's route twice, once by the other limiter and once by this library, and logs `AUTH_RATE_LIMIT_MARKER_MIXED` once for the handler. **Applications of one process that share a controller class must set it the same:** a mix is refused at startup, in either start order, because one application's marker would make core's limiter skip another application's route.
- **The unread-marker warning assumes core's options provider is a singleton.** `AUTH_RATE_LIMIT_MARKER_UNREAD` is written when `ModuleRef.get` cannot find core's limiter options under their key; if core ever bound that provider request-scoped or transient, `get` would throw and the application would log one extra warning. An end-to-end test that boots core's real module guards the assumption.
- **A limit with no guard refuses to start.** A handler, in this library or in your application, that declares `@AuthRateLimit` while `AuthRateLimitGuard` is bound on neither the handler nor its controller makes the application fail at startup, naming the controller and the handler. It does so even with `rateLimit.enabled: false`, because the mistake would surface the day the limiter is turned on.
- **`describe()` returns an `AuthRateLimitDescription`.** A counter is keyed by the client address and the route (`key: 'address-per-route'`). `routes` holds one `AuthRateLimitRoute` per limited handler, sorted by `handler` (`'<Controller>.<handler>'`), with `windowSeconds` the window rounded up to whole seconds.

---

## 📊 Observability

The flows count what they do whether or not anything publishes it: the module registers `AuthMetricsTally`, a few integer counts keyed by closed sets, and the optional `@bymax-one/nest-auth/observability` subpath reads them. It needs `@prometheus-io/client` and a metrics registry that discovers contributors by the `bymax-one:metrics-contributor` metadata key (`@bymax-one/nest-core` >= 1.8.0 does); the package itself imports no other Bymax library.

```ts
import { AuthMetrics, AuthRedisHealthIndicator } from '@bymax-one/nest-auth/observability'

@Module({
  imports: [BymaxAuthModule.registerAsync({/* ... */})],
  providers: [AuthMetrics, AuthRedisHealthIndicator] // discovered by the metrics and health modules
})
export class ObservabilityModule {}
```

### Metrics

Every label is a member of a closed set, a sample exists for each plane and outcome from the first scrape, and no id, tenant, user, address or message is ever a label. `plane` is `dashboard` or `platform`.

| Name                                   | Type    | Labels             | Meaning                                                                                                   |
| -------------------------------------- | ------- | ------------------ | --------------------------------------------------------------------------------------------------------- |
| `bymax_auth_logins_total`              | counter | `plane`, `outcome` | Login attempts. `outcome`: `success`, `invalid_credentials`, `locked`, `mfa_required`, `blocked`          |
| `bymax_auth_refresh_total`             | counter | `plane`, `outcome` | Refresh attempts. `outcome`: `rotated`, `reuse_detected`, `expired`, `invalid`                            |
| `bymax_auth_mfa_verifications_total`   | counter | `plane`, `outcome` | MFA challenges. `outcome`: `success`, `invalid` (a wrong code, or a token that does not verify), `locked` |
| `bymax_auth_bruteforce_lockouts_total` | counter | none               | Identifiers locked out after too many failures, counted once at the failure that reaches the threshold    |

A login that ends any other way (an unverified address, a server error) is not counted. `POST /mfa/challenge` serves both planes, so its `plane` is the plane of the session it ends with and, for a refused challenge, the plane of the token it verified; a token that does not verify (counted as `invalid`) has no plane and counts as `dashboard`. `reuse_detected` is a refresh that presented an already-consumed token; `expired` is a session past `jwt.absoluteSessionLifetimeDays`. The caller receives the same `auth.refresh_token_invalid` for every refused refresh.

### Spans

With `@opentelemetry/api` installed and an SDK registered, each of these routes runs inside a span carrying `bymax.auth.plane`, except `POST /mfa/challenge`, which serves both planes and whose span names none because the token decides it; without them nothing is created. A failed span carries the library error code (`auth.invalid_credentials`) and never the message.

| Span                  | Routes                                                            |
| --------------------- | ----------------------------------------------------------------- |
| `auth.login`          | `POST /login`, `POST /platform/login`                             |
| `auth.refresh`        | `POST /refresh`, `POST /platform/refresh`                         |
| `auth.mfa.verify`     | `POST /mfa/challenge`, `POST /platform/mfa/challenge`             |
| `auth.password_reset` | `POST /password/forgot-password`, `POST /password/reset-password` |

### Readiness

`AuthRedisHealthIndicator` (name `auth-redis`) asks the Redis client the module was given for a `PING`: one round trip, nothing written, no detail reported. It gives up after 4 seconds, under the 5 seconds the readiness aggregator of `@bymax-one/nest-core` waits by default, or as soon as the aggregator's signal aborts, and probes that arrive while a `PING` is still pending share it, so a store that never answers is asked at most once per 4-second window rather than once per probe; a `PING` that has outlived the timeout is dropped and the next probe sends a fresh one, so readiness recovers when the store does. `AuthHealthProbe` is the same question for a host that wires its own check. A `PING` the client fails is rejected with the library's own `Error`, `The authentication store failed the PING.`, naming in parentheses the code of the error reply (`WRONGPASS`, `LOADING`) or the kind of outage (`closed`, `unreachable`) when the client's error names one. The client's error, message, command and `cause` are not forwarded.

### Log events

The flows write each event as one object through the plain Nest `Logger`: `{ ...fields, event, message }`, with `subjectUserId` beside the fields when the event names a user (see below), so a field can never replace the code or the message. The `event` is a code from the table, the `message` is the library's own text for it (the Message column), and every field is a closed value, a library-made id or `detail`, a description the library composed of a failure.

Who an event may name is split by what it records. A **success or audit event** (level `log`) may carry `userId` and `tenantId` as declared fields, because an audit trail without "who" is useless; these are the ids of your own database, and `actorUserId` is the user who performed an invitation. An event that carries `userId` also carries the same value as `subjectUserId`: `@bymax-one/nest-logger` owns the key `userId` for the user acting on the request and drops it from any object payload, so without the copy the audit line would reach its destination with no user. Read `subjectUserId` there, and `userId` with any other logger. A **refusal or failure** names no user and no tenant, because a log that says which account was refused lets whoever reads it enumerate accounts; the refresh reuse events carry `familyId`, the lineage of a refresh token, which is library-made. No event of any level carries an email address, a provider name, an IP address, a token or a code, and no text a host or a store wrote. `detail` is never the `Error` the host or the store threw, because a relay can quote the code it was sent; it is the library's description of the failure (`describeChannelStatus`), which drops the channel's text. A spec pins both halves of this: the catalog lists only the field names above, only `log` events name a user or a tenant, and no logger call in the library writes an identity as text.

A Nest `Logger` calls the host logger and discards what it returns, so a host logger that throws synchronously cannot change what the flow does (the throw is swallowed), while a host logger that is asynchronous and rejects is the host's own unhandled rejection. Measured: behind a Nest `Logger` that rejection is not caught anywhere, and it ends the process with exit code 1 unless your application handles `unhandledRejection`. Make a host logger synchronous, or handle `unhandledRejection` at the process level.

| Code                                             | Level | Message                                                                                                                                                     | When                                                                                                                                                                                                                                                                                                     | Fields                               |
| ------------------------------------------------ | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `AUTH_LOGIN_LOCKED`                              | warn  | login: account locked                                                                                                                                       | A login is refused because the account is at its failure ceiling                                                                                                                                                                                                                                         | `plane`                              |
| `AUTH_LOGIN_INVALID_CREDENTIALS`                 | warn  | login: invalid credentials                                                                                                                                  | A login is refused for a wrong password (the platform plane also writes it for an unknown account)                                                                                                                                                                                                       | `plane`                              |
| `AUTH_MFA_CODE_INVALID`                          | warn  | MFA: invalid code                                                                                                                                           | An MFA code is refused (flow: challenge, enable, disable, recovery_codes)                                                                                                                                                                                                                                | `plane`, `flow`                      |
| `AUTH_MFA_LOCKED`                                | warn  | MFA: account locked                                                                                                                                         | An MFA step is refused because the account is at its failure ceiling (flow: challenge, disable, recovery_codes)                                                                                                                                                                                          | `plane`, `flow`                      |
| `AUTH_MFA_RESET`                                 | warn  | MFA: removed administratively                                                                                                                               | An administrator removes the MFA factor of an account                                                                                                                                                                                                                                                    | `plane`                              |
| `AUTH_PASSWORD_REJECTED`                         | warn  | the current password was rejected                                                                                                                           | A password re-proof is refused (flow: change_password, email_change)                                                                                                                                                                                                                                     | `flow`                               |
| `AUTH_ACCOUNT_LOCKED`                            | warn  | account locked                                                                                                                                              | A password re-proof is refused because the account is at its failure ceiling (flow: change_password, email_change, reauthentication)                                                                                                                                                                     | `flow`                               |
| `AUTH_REAUTHENTICATION_REFUSED`                  | warn  | reauthentication refused                                                                                                                                    | A sensitive action is refused for lack of a recent authentication (reason: no_recent_authentication)                                                                                                                                                                                                     | `plane`, `reason`                    |
| `AUTH_REFRESH_REUSE_DETECTED`                    | warn  | refresh: reuse of a consumed token detected, revoking its family                                                                                            | A refresh token that was already exchanged is presented again                                                                                                                                                                                                                                            | `plane`, `familyId`                  |
| `AUTH_REFRESH_FAMILY_REVOKED`                    | warn  | refresh: token family revoked after reuse detection                                                                                                         | The family of a reused refresh token has been revoked                                                                                                                                                                                                                                                    | `plane`, `familyId`                  |
| `AUTH_REFRESH_REFUSED`                           | warn  | refresh: no valid session or grace window found                                                                                                             | A refresh token matches no live session and no grace window                                                                                                                                                                                                                                              | `plane`                              |
| `AUTH_SESSION_LIFETIME_EXCEEDED`                 | warn  | refresh: the session has outlived the absolute lifetime cap                                                                                                 | A rotation is refused because the login it descends from is older than jwt.absoluteSessionLifetimeDays                                                                                                                                                                                                   | none                                 |
| `AUTH_TOKEN_REVOCATION_REFUSED`                  | warn  | a dashboard token carrying no tenant is refused without a store read                                                                                        | A revocation check cannot name the epoch key of a token (reason: missing_tenant)                                                                                                                                                                                                                         | `reason`                             |
| `AUTH_WS_TICKET_REFUSED`                         | warn  | ws-ticket: refused                                                                                                                                          | A WebSocket ticket is refused (reason: mfa_not_satisfied, no_life_left, unknown_or_used, session_revoked, expired, tenant_mismatch, tenant_binding, plane, account_gone, account_blocked)                                                                                                                | `reason`                             |
| `AUTH_OAUTH_ORIGIN_REFUSED`                      | warn  | oauth: origin refused                                                                                                                                       | A central-callback origin is refused (reason: not_allowed, host_check_failed)                                                                                                                                                                                                                            | `reason`                             |
| `AUTH_OAUTH_HANDOFF_REFUSED`                     | warn  | oauth: handoff refused                                                                                                                                      | A central-callback handoff is refused (reason: origin_not_allowed, not_enabled, invalid_or_expired, unparseable, malformed, host_mismatch, cookie_mismatch, tenant_mismatch, account_refused)                                                                                                            | `reason`                             |
| `AUTH_OAUTH_STATE_REFUSED`                       | warn  | oauth: callback state refused                                                                                                                               | An OAuth callback is refused (reason: not_bound, provider_mismatch, origin_missing, origin_unexpected, invalid_or_expired, unparseable)                                                                                                                                                                  | `reason`                             |
| `AUTH_OTP_STORE_FAILED`                          | error | email verification: the code could not be stored                                                                                                            | The store refuses the write of an email-verification code                                                                                                                                                                                                                                                | `detail`                             |
| `AUTH_IDENTIFIER_REFUSED`                        | error | brute-force: an identifier was refused                                                                                                                      | An identifier passed to the lockout counter is not usable (reason: forbidden_characters, too_long)                                                                                                                                                                                                       | `reason`                             |
| `AUTH_LOGIN_SUCCEEDED`                           | log   | login: succeeded                                                                                                                                            | A login completes and its tokens are issued (via: password, oauth)                                                                                                                                                                                                                                       | `plane`, `userId`, `tenantId`, `via` |
| `AUTH_LOGIN_MFA_CHALLENGED`                      | log   | login: MFA challenge issued                                                                                                                                 | A login is answered with an MFA challenge instead of tokens (via: password, oauth)                                                                                                                                                                                                                       | `plane`, `userId`, `tenantId`, `via` |
| `AUTH_LOGOUT`                                    | log   | logout                                                                                                                                                      | A logout has looked up its owner; the user id is left out when no account could be named                                                                                                                                                                                                                 | `plane`, `userId`                    |
| `AUTH_USER_REGISTERED`                           | log   | register: user registered                                                                                                                                   | An account is created by a registration, an OAuth login or an administrator (via: password, oauth, admin; an id_token sign-in that creates one logs oauth)                                                                                                                                               | `userId`, `tenantId`, `via`          |
| `AUTH_TOKENS_ISSUED`                             | log   | tokens issued for an existing user                                                                                                                          | The host asks the library to issue tokens for a user id it has already authenticated                                                                                                                                                                                                                     | `userId`, `tenantId`                 |
| `AUTH_EMAIL_VERIFIED`                            | log   | email verified                                                                                                                                              | The email address of an account is verified                                                                                                                                                                                                                                                              | `userId`, `tenantId`                 |
| `AUTH_ACCOUNT_UNLOCKED`                          | log   | lockout cleared by an administrator                                                                                                                         | An administrator clears the lockout of an account                                                                                                                                                                                                                                                        | `tenantId`                           |
| `AUTH_EMAIL_CHANGE_REQUESTED`                    | log   | email change: verification sent                                                                                                                             | A verification is sent for a requested email change                                                                                                                                                                                                                                                      | `userId`                             |
| `AUTH_EMAIL_CHANGE_RESENT`                       | log   | email change: verification sent again                                                                                                                       | The pending change's verification was mailed again, with a new token; the earlier link stops working                                                                                                                                                                                                     | `userId`                             |
| `AUTH_EMAIL_CHANGE_CANCELLED`                    | log   | email change: pending change cancelled                                                                                                                      | The pending change was withdrawn: by the account (`DELETE /email/change`), or dropped when its address was taken                                                                                                                                                                                         | `userId`                             |
| `AUTH_EMAIL_CHANGE_REPLACED`                     | log   | email change: pending change replaced, verification sent                                                                                                    | A second address change replaces the pending one; the earlier link stops working and a new verification is sent                                                                                                                                                                                          | `userId`                             |
| `AUTH_EMAIL_CHANGED`                             | log   | email change: address changed                                                                                                                               | An email change is confirmed                                                                                                                                                                                                                                                                             | `userId`                             |
| `AUTH_ACCOUNT_DELETED`                           | log   | account deletion: account deleted                                                                                                                           | An account is deleted through `AccountDeletionService` or `AuthAccountAdminService.deleteUser`                                                                                                                                                                                                           | `tenantId`, `userId`                 |
| `AUTH_ACCOUNT_DELETION_CANCEL_PASSWORD_ACCEPTED` | log   | account deletion cancel: password accepted                                                                                                                  | `POST /account/delete/cancel` accepts the password, whatever the second factor then answers                                                                                                                                                                                                              | `tenantId`, `userId`                 |
| `AUTH_ACCOUNT_DELETION_CANCEL_PROVED`            | log   | account deletion cancel: proof accepted                                                                                                                     | `POST /account/delete/cancel` accepts the whole proof, password and second factor, whether or not a deletion was scheduled                                                                                                                                                                               | `tenantId`, `userId`                 |
| `AUTH_INVITATION_CREATED`                        | log   | invitation created                                                                                                                                          | An invitation is created (actorUserId: the inviter)                                                                                                                                                                                                                                                      | `tenantId`, `actorUserId`            |
| `AUTH_INVITATION_REVOKED`                        | log   | invitation withdrawn                                                                                                                                        | An invitation is withdrawn (actorUserId: who withdrew it)                                                                                                                                                                                                                                                | `tenantId`, `actorUserId`            |
| `AUTH_INVITATION_ACCEPTED`                       | log   | invitation accepted                                                                                                                                         | An invitation is accepted and the account joins the tenant                                                                                                                                                                                                                                               | `userId`, `tenantId`                 |
| `AUTH_MFA_CHALLENGE_PASSED`                      | log   | MFA: challenge passed                                                                                                                                       | An MFA challenge is answered correctly                                                                                                                                                                                                                                                                   | `plane`, `userId`                    |
| `AUTH_MFA_SETUP_STARTED`                         | log   | MFA: setup initiated                                                                                                                                        | An MFA setup is started                                                                                                                                                                                                                                                                                  | `plane`, `userId`                    |
| `AUTH_MFA_ENABLED`                               | log   | MFA: enabled                                                                                                                                                | An MFA factor is confirmed and enabled                                                                                                                                                                                                                                                                   | `plane`, `userId`                    |
| `AUTH_MFA_DISABLED`                              | log   | MFA: disabled                                                                                                                                               | An MFA factor is disabled by its owner                                                                                                                                                                                                                                                                   | `plane`, `userId`                    |
| `AUTH_MFA_RECOVERY_CODES_REGENERATED`            | log   | MFA: recovery codes regenerated                                                                                                                             | The recovery codes of an account are replaced                                                                                                                                                                                                                                                            | `plane`, `userId`                    |
| `AUTH_MFA_NOTHING_TO_RESET`                      | log   | MFA: no second factor to remove                                                                                                                             | An administrator resets the MFA of an account that has no factor                                                                                                                                                                                                                                         | `plane`, `userId`                    |
| `AUTH_WS_TICKET_ISSUED`                          | log   | ws-ticket: issued                                                                                                                                           | A WebSocket ticket is issued                                                                                                                                                                                                                                                                             | `userId`, `tenantId`                 |
| `AUTH_REHASH_SKIPPED`                            | log   | rehash on verify skipped: the stored hash changed                                                                                                           | A password rehash after a successful login is skipped because the stored hash changed in the meantime                                                                                                                                                                                                    | none                                 |
| `AUTH_LOCKOUT_STATE_UNREADABLE`                  | warn  | login: lockout state unreadable for the onLockout hook                                                                                                      | The lockout state cannot be read when the onLockout hook is about to run                                                                                                                                                                                                                                 | `detail`                             |
| `AUTH_EMAIL_CHANGE_TOKEN_STALE`                  | warn  | email change: the token is no longer bound to the account password                                                                                          | A confirmation is refused because the password changed after the token was issued                                                                                                                                                                                                                        | none                                 |
| `AUTH_PASSWORD_RESET_TOKEN_STALE`                | warn  | password reset: the token was issued against a password that has since changed                                                                              | A reset is refused because the password changed after the token was issued                                                                                                                                                                                                                               | none                                 |
| `AUTH_MFA_SETUP_KEY_CONSUMED`                    | warn  | MFA: the setup key was consumed by a concurrent request                                                                                                     | Two requests race to confirm the same MFA setup and one loses                                                                                                                                                                                                                                            | none                                 |
| `AUTH_INVITATION_REFUSED`                        | warn  | invitation: refused                                                                                                                                         | An invitation is refused (reason: outranked, changed_under_rank_check, revoke_outranked, inviter_cannot_grant)                                                                                                                                                                                           | `reason`                             |
| `AUTH_OAUTH_CREATE_REFUSED`                      | warn  | oauth: create refused, the account already exists                                                                                                           | An OAuth profile would create an account that already exists in the tenant                                                                                                                                                                                                                               | none                                 |
| `AUTH_OAUTH_LINK_REFUSED`                        | warn  | oauth: link refused                                                                                                                                         | An OAuth sign-in would link an account that already holds another provider identity, or offer by address an account that never verified it                                                                                                                                                               | none                                 |
| `AUTH_OAUTH_PROVIDER_ERROR`                      | warn  | oauth: the provider returned an error on the callback                                                                                                       | The provider redirects back with an error instead of a code (error: an RFC 6749 code, or other)                                                                                                                                                                                                          | `error`                              |
| `AUTH_OAUTH_EXCHANGE_FAILED`                     | error | oauth: the code exchange or profile fetch failed                                                                                                            | The plugin fails during the code exchange or the profile fetch                                                                                                                                                                                                                                           | `detail`                             |
| `AUTH_OAUTH_ID_TOKEN_REFUSED`                    | warn  | oauth: ID token refused                                                                                                                                     | A native ID-token sign-in is refused (via: google, apple; reason: malformed, algorithm, header, unknown_key, key, signature, issuer, audience, expired, not_yet_valid, issued_in_future, too_old, subject, nonce, email, email_not_verified)                                                             | `via`, `reason`                      |
| `AUTH_OAUTH_JWKS_UNAVAILABLE`                    | error | oauth: the provider signing keys could not be fetched                                                                                                       | The JWKS of Google or Apple (via: google, apple) cannot be fetched, parsed or bounded within its limits; the sign-in answers 503                                                                                                                                                                         | `via`, `detail`                      |
| `AUTH_DELIVERY_FAILED`                           | error | delivery failed                                                                                                                                             | A notification cannot be delivered (kind: the notification that failed)                                                                                                                                                                                                                                  | `kind`, `detail`                     |
| `AUTH_PASSWORD_RESET_ROLLBACK_FAILED`            | error | password reset: the rollback delete failed                                                                                                                  | The stored reset token cannot be deleted after its delivery failed                                                                                                                                                                                                                                       | `detail`                             |
| `AUTH_SESSION_EVICTION_SKIPPED`                  | error | session limit: eviction skipped                                                                                                                             | A session record cannot be read while the session limit is enforced                                                                                                                                                                                                                                      | `detail`                             |
| `AUTH_SESSION_EVICTION_FAILED`                   | error | session limit: eviction failed                                                                                                                              | A session cannot be removed, or the sessions counted again, while the session limit is enforced                                                                                                                                                                                                          | `detail`                             |
| `AUTH_SESSION_LIMIT_RESOLVER_INVALID`            | error | session limit: maxSessionsResolver returned a value that is not a positive whole number                                                                     | The answer of the resolver is unusable and defaultMaxSessions applies                                                                                                                                                                                                                                    | none                                 |
| `AUTH_EMAIL_NOT_SENT`                            | log   | no-op email provider: nothing was sent                                                                                                                      | The no-op provider receives a message to deliver (kind: the method called)                                                                                                                                                                                                                               | `kind`                               |
| `AUTH_MFA_SETUP_PAYLOAD_INVALID`                 | warn  | MFA: a stored payload is not valid JSON                                                                                                                     | A stored MFA payload cannot be parsed (kind: setup, recovery_codes)                                                                                                                                                                                                                                      | `kind`                               |
| `AUTH_WORKSPACE_AUDIT_APPEND_FAILED`             | error | a workspace audit event could not be appended                                                                                                               | The audit port throws or rejects while the library appends an invitation event (code: the library error code, or `unknown`)                                                                                                                                                                              | `type`, `code`                       |
| `AUTH_EVENT_APPEND_FAILED`                       | error | an authentication event could not be appended                                                                                                               | The event store throws or rejects while the library appends an event                                                                                                                                                                                                                                     | `type`                               |
| `AUTH_HOOK_FAILED`                               | error | a hook or a fire-and-forget step failed                                                                                                                     | A hook, or a step that runs beside a flow such as the last-login write, fails (how: threw, rejected)                                                                                                                                                                                                     | `hook`, `how`                        |
| `AUTH_STORE_FAILED`                              | error | a store or repository operation failed                                                                                                                      | A store or repository operation fails and the flow reports it (operation: the named step)                                                                                                                                                                                                                | `operation`, `detail`                |
| `AUTH_STORE_DEGRADED`                            | warn  | a store or repository operation failed and the flow went on                                                                                                 | A store or repository operation fails and the flow goes on without it (operation: the named step)                                                                                                                                                                                                        | `operation`, `detail`                |
| `AUTH_RECORD_INVALID`                            | warn  | a stored record is not valid                                                                                                                                | A stored record cannot be parsed (record: stored_invitation, reset_context, session_json)                                                                                                                                                                                                                | `record`                             |
| `AUTH_TENANT_UNREGISTERED`                       | log   | a request resolved to a tenant the registry does not hold                                                                                                   | With `tenants.mode` `observe` or `enforce`, once per tenant per cache window (tenantId: the id the flow decided, from the resolver or, with none, from the request body, cut at 128 characters)                                                                                                          | `tenantId`                           |
| `AUTH_TENANT_HOST_UNKNOWN`                       | log   | a request named a host that no tenant owns                                                                                                                  | Once per cache window, whatever the host: the event carries no host, no hash and no tenant id, so while Redis answers a caller cannot grow the log by changing the `Host` header; while it does not, each request writes one `AUTH_STORE_DEGRADED` line. Every lookup is still counted under `not_found` | none                                 |
| `AUTH_TENANT_UNUSABLE`                           | log   | a request resolved to a tenant that is suspended or pending deletion                                                                                        | With `tenants.mode` `observe` or `enforce`, once per tenant, reason and cache window (tenantId: the id the flow decided, cut at 128 characters; reason: `suspended_observed` or `pending_deletion_observed` in `observe`, `suspended` or `pending_deletion` in `enforce`)                                | `tenantId`, `reason`                 |
| `AUTH_PROVIDER_MISSING`                          | warn  | no email provider is configured                                                                                                                             | A flow needs the email provider and none is configured (flow: email_verification_otp, password_reset_token, password_reset_otp)                                                                                                                                                                          | `flow`                               |
| `AUTH_RATE_LIMIT_MARKER_MIXED`                   | warn  | rate limit: two applications disagree on a limit, so a global limiter counts it                                                                             | Two applications of one process share a controller class, and one has the limiter off for a `@AuthRateLimit` handler (written once per handler); logged only with `rateLimit.writeExternalMarker: true`                                                                                                  | `handler`                            |
| `AUTH_RATE_LIMIT_MARKER_UNREAD`                  | warn  | rate limit: the marker is off and no core limiter reads the port; a limiter that is not core's counts these routes again, set rateLimit.writeExternalMarker | The application limits a `@AuthRateLimit` route, `rateLimit.writeExternalMarker` is `false` and no core limiter is wired in it; written once per process                                                                                                                                                 | none                                 |
| `AUTH_RATE_LIMIT_IDENTITY_UNAVAILABLE`           | warn  | rate limit: the caller could not be named, so the client address is counted                                                                                 | `AuthRateLimitIdentity` could not verify the credential because a store did not answer (reason: unavailable), or a tenant id starts with the reserved `~` (reason: reserved_tenant). At most once per 30 seconds per reason                                                                              | `reason`                             |
| `AUTH_BREACH_CHECK_UNAVAILABLE`                  | warn  | the breach check did not answer and the password was admitted                                                                                               | The breach checker does not answer (reason: unavailable, unreachable, threw)                                                                                                                                                                                                                             | `reason`                             |
| `AUTH_API_KEY_OWNER_NOT_STORED`                  | error | api key: the repository did not store the owner of a new tenant key, so it was revoked                                                                      | `issue` or `rotate` for a tenant: `findById` did not return the tenant the row was created with, so the key was revoked and no plaintext was returned                                                                                                                                                    | none                                 |
| `AUTH_API_KEY_REFUSED`                           | error | api key: refused                                                                                                                                            | An API-key route is refused for a configuration the host must fix (reason: unscoped_route, audit_hook_missing)                                                                                                                                                                                           | `reason`                             |
| `AUTH_TENANT_SCOPE_VIOLATED`                     | warn  | login: the repository returned an account outside the requested tenant                                                                                      | The user repository returns an account of another tenant, so findByEmail does not scope by its tenant argument                                                                                                                                                                                           | none                                 |
| `AUTH_UNHANDLED_EXCEPTION`                       | error | unhandled exception                                                                                                                                         | An exception reaches the library's filter (surface: http, ws, graphql, rpc)                                                                                                                                                                                                                              | `surface`, `detail`                  |

#### Discriminators

The fields that name a step come from sets the library owns, typed in the code and listed here; none is ever text a host or a store wrote.

- **`hook`** of `AUTH_HOOK_FAILED`: `beforeRegister`, `afterRegister`, `beforeLogin`, `afterLogin`, `afterLogout`, `afterPlatformLogout`, `onLoginFailed`, `onLockout`, `onRefreshTokenReuseDetected`, `afterMfaEnabled`, `afterMfaDisabled`, `afterMfaRecoveryCodesRegenerated`, `onNewSession`, `afterEmailVerified`, `afterPasswordReset`, `onOAuthLogin`, `afterInvitationAccepted`, `onSessionEvicted`, `onSessionsRevoked`, `onApiKeyRequest`, `onApiKeyLifecycle`, `onAdminAction`, `beforeWorkspaceCreate`, `onWorkspaceEvent`, `beforeAccountDeletion`, `afterAccountDeletion`, `onAccountDeletionScheduled`, `onAccountDeletionCancelled`, `afterProfileUpdated`, `onEmailChangeLifecycle`, `updateLastLogin`, `accessDenied`, `maxSessionsResolver`.
- **`operation`** of `AUTH_STORE_FAILED` and `AUTH_STORE_DEGRADED`: `account_status_cache_write`, `api_key_last_used_flush`, `api_key_lookup`, `api_key_tenant`, `cache_invalidation`, `dead_member_prune`, `grace_pointer_prune`, `logout_marker_clear`, `logout_owner_keep`, `mfa_lock_release`, `mfa_reencryption`, `new_session_user_lookup`, `redis` (a failed call of the Redis store that is not an outage; written `redis:<family>`, such as `redis:rl`, `redis:lf` or `redis:ep`, when the first key the command names has a family), `register_resend_cooldown`, `rehash_on_verify`, `resend_cooldown_release`, `reset_account_lookup`, `reset_cooldown_release`, `reset_cooldown_store`, `reset_issue`, `scheduled_deletion_withdrawal`, `session_cleanup`, `session_detail_read`, `session_detail_rotation`, `session_record_read`, `tenant_binding_lookup`, `tenant_deletion_due`, `tenant_host_lookup`, `tenant_registry_lookup`, `tenant_registry_observe`, `workspace_cache_read`, `workspace_cache_write`.
- **`kind`** of `AUTH_DELIVERY_FAILED`: `passwordResetToken`, `passwordResetOtp`, `emailVerificationOtp`, `passwordChanged`, `emailChangeVerification`, `emailChanged`, `emailChangeCancelled`, `accountDeletionScheduled`, `mfaEnabled`, `mfaDisabled`, `newSessionAlert`, `invitation`, `workspaceInvitation`, `email_verification_otp`, `password_changed_notice`, `password_reset_token`, `password_reset_otp`, `mfa_enabled_notice`, `mfa_disabled_notice`, `mfa_reset_notice`, `email_change_notice`, `email_change_cancelled_notice`.

---

## 🏗️ Architecture

The package runs **inside** your NestJS application as a dynamic module — not as a separate service:

```
┌─────────────────────────────────────────────┐
│           Your NestJS Application            │
│                                             │
│  ┌───────────────────────────────────────┐  │
│  │       @bymax-one/nest-auth            │  │
│  │                                       │  │
│  │  Controllers ←→ Services ←→ Redis     │  │
│  │  Guards ←→ Crypto (node:crypto)       │  │
│  │  Decorators ←→ Token Manager (JWT)    │  │
│  └──────────┬────────────┬───────────────┘  │
│             │            │                   │
│     ┌───────▼──┐  ┌──────▼───────┐          │
│     │ IUser    │  │ IEmail       │          │
│     │ Repo     │  │ Provider     │          │
│     │ (yours)  │  │ (yours)      │          │
│     └──────────┘  └──────────────┘          │
└─────────────────────────────────────────────┘
```

### Design Principles

| Principle                  | Description                                                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **🔌 Interface-Driven**    | Define contracts, inject implementations — works with Prisma, TypeORM, Drizzle, or any SQL ORM                                               |
| **🔒 Secure by Default**   | scrypt hashing, HttpOnly cookies, JWT blacklisting, brute-force protection — all enabled out of the box                                      |
| **🪶 Zero Runtime Deps**   | `"dependencies": {}` — adds no runtime deps of its own; crypto is native `node:crypto`. Required peers (NestJS, ioredis…) come from your app |
| **🌳 Tree-Shakeable**      | `sideEffects: false`, subpath exports, ESM-only output                                                                                       |
| **⚡ Conditional Loading** | Unconfigured features don't register — no wasted memory or startup time                                                                      |

---

## 🔐 Security Model

The security architecture follows established standards and industry best practices.

### JWT Token Type Discrimination

Every token carries a `type` claim that guards validate before accepting:

| Token type        | Issued when                               | Accepted by            |
| ----------------- | ----------------------------------------- | ---------------------- |
| `'dashboard'`     | Successful login or MFA challenge         | `JwtAuthGuard`         |
| `'platform'`      | Platform admin login or MFA challenge     | `JwtPlatformGuard`     |
| `'mfa_challenge'` | Login with MFA enabled (pre-verification) | MFA challenge endpoint |

This prevents **token type confusion attacks** — a class of vulnerability documented by [OWASP](https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/06-Session_Management_Testing/10-Testing_JSON_Web_Tokens) where a token issued for one purpose is accepted by another. The same pattern is used by AWS Cognito (`token_use` claim) and recommended by [Curity's JWT best practices guide](https://curity.io/resources/learn/jwt-best-practices/).

`JwtPlatformGuard` returns `PLATFORM_AUTH_REQUIRED` (not the generic `TOKEN_INVALID`) when a dashboard token is submitted to a platform route — so clients can distinguish wrong-context from expired/invalid errors.

### Separate Auth Contexts for Multi-Tenant SaaS

Platform admins and tenant users are fully isolated stacks — separate repositories, JWT payloads, guards, and routes. A platform admin token cannot access tenant routes, and a tenant token cannot access platform routes, regardless of role. This aligns with the architecture recommended by AWS, Logto, and WorkOS for multi-tenant SaaS platforms.

**Suspending or banning a platform admin.** After `IPlatformUserRepository.updateStatus(id, status)` sets a blocked status, `JwtPlatformGuard` refuses an access token already issued at once, because it reads the account status on every request; `POST /platform/refresh` and a new login are refused too. Only with `platform.checkStatus: false` does an issued token last until it expires (`jwt.accessExpiresIn`, 15 minutes by default). Call `PlatformAuthService.revokeAllPlatformSessions(id)` as well: it ends the refresh sessions and the issued access tokens, with `platform.checkStatus` either way.

The `tenantId` is always extracted from the validated JWT — never from the request body — preventing tenant spoofing at the architecture level.

### Token Revocation via Redis JTI Blacklist

Access tokens are short-lived (default 15 minutes) and immediately revocable: a Redis JTI blacklist refuses one token, and an entry keyed by the token's `sid` refuses every access token of a sign-in that ended and leaves the account's other sign-ins alone. Ending one session ends every refresh session of its sign-in. Refresh tokens rotate on every use with a configurable grace window to handle concurrent requests. This is the industry-standard hybrid approach used by Auth0, Okta, and SuperTokens — combining short lifetimes for low-latency revocation with rotating refresh tokens for session continuity.

### A Request the Host's Deadline Already Cut

With `@bymax-one/nest-core`, a request its deadline answered with `504` writes no session and evicts
none: the library reads the signal nest-core leaves on the request and refuses to create or rotate a
session, or to evict one for the session limit, once it has aborted.

Two cases remain. An abort that lands inside a single script call cannot undo that call. An abort
after the session was written but before the response leaves a session the client was told did not
happen. An eviction that has started stops before the next session it would remove.

### A Process That Changes Its Own Built-ins

Code running in your process can plant a key on `Object.prototype` or replace a built-in after the library loaded (`Array.prototype.some`, `Map.prototype.get`, `crypto.timingSafeEqual`, `Reflect.getMetadata`). A role check, a revocation lookup, a token signature check and an `@Public()` route are all decided with such built-ins, so the library does not decide with a runtime it cannot vouch for.

- Some primitives are taken once, when the module loads (`src/server/utils/captured-builtins.ts`, `src/server/crypto/captured-crypto.ts`). A built-in the library calls by name and does not take at load is not bound: at most it is compared when a decision is made, as the next item says.
- What it cannot copy (the functions the JWT libraries read at each call: `node:crypto` and the `Hash`, `Hmac`, `Sign` and `Verify` objects it hands back, `JSON.parse` and `JSON.stringify`, `Buffer`; `Reflector`; the methods of arrays, strings, maps and sets that the guards and services decide with) is recorded when the module loads and compared whenever a decision is made: at the entry of a verification, a signature, a hash and a cookie, at the start of each guard that decides, and again after each lookup a guard or a service waits for.
- A call made while one of them differs, or while a key is planted on `Object.prototype`, is refused with `auth.internal` (HTTP 500) and a count, never a name. A refusal is not turned into another answer, so a polluted process answers 500 and does not look like every token being invalid.

The trade-off: a monitoring agent, polyfill or test double that **replaces** one of the recorded functions after the library loaded makes the library refuse until it is put back. Only the functions the library's sources call or read are recorded, so a function nothing calls can be patched freely, and `Promise`, `Date`, `Intl` and the timers (which test doubles replace) are never compared. Load such a patch before the library, or have it wrap without replacing the recorded functions.

The set is the union of what the library's sources call and what the JWT chain (`@nestjs/jwt`, `jsonwebtoken`, `jws`, `jwa` and their dependencies) reads, found by a test that reads the installed packages, so it is exact for the versions the library is tested with; a newer version of those packages that reads another built-in is covered once the list is updated.

The boundary: the library checks the runtime's own built-ins (JavaScript globals and their prototypes, and the `node:*` modules). A host that replaces exports of `jsonwebtoken`, `jws` or `jwa` after load is outside what the library checks: that is code targeting a dependency, the same class as replacing the library itself.

### Security Checklist

When integrating `@bymax-one/nest-auth` in production, verify each of the following:

- `cookies.resolveDomains` MUST validate against an allowlist of configured domains
- MFA recovery without TOTP requires admin intervention (no self-service)
- `@MaxLength(128)` on password DTOs prevents algorithmic-DoS via oversized scrypt inputs
- JWT algorithm pinning to HS256 prevents algorithm-confusion attacks
- Constant-time comparisons via `crypto.timingSafeEqual` for all secret comparisons
- HttpOnly cookies; `Secure` enforced in production; `SameSite=Lax` by default on the access and
  session-signal cookies, so the OAuth provider's cross-site redirect back to your app still
  carries them. The refresh cookie is `Strict` under `lax` and `strict`, and `None` only when
  you configure `cookies.sameSite: 'none'`.
  Deployments that do not need that redirect can take the stricter posture with
  `cookies.sameSite: 'strict'`. CSRF does not rest on this setting — `TrustedOriginGuard` is
  applied to every controller and runs before authentication.

**The tokens are never readable from JavaScript, and verifying that end-to-end is yours.** Under
cookie delivery this library never writes a token to `localStorage`, `sessionStorage`, or a
JS-readable cookie: `access_token` and `refresh_token` are `HttpOnly`, and the only readable
cookie is `has_session=1`, a hint carrying no credential so a SPA can tell a session probably
exists without touching a token.

This library's suite asserts **its half** — that the `Set-Cookie` headers carry those flags — and
it structurally cannot assert the other half. A token leaking into JS-readable storage is
invisible from the server: the API answers identically, the wire looks correct, and every test
here passes. Only a browser observes it. **If you run a browser suite, assert there that
`localStorage` and `sessionStorage` are empty and that `document.cookie` carries neither token**;
it is the one guarantee cookie delivery exists for and the one no server-side test can reach.

---

## 🛡️ Security Table

| Layer              | Implementation                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------ |
| Password Hashing   | `node:crypto` scrypt (N=2¹⁷, r=8, p=1, keyLen=64) — OWASP's recommended minimum                        |
| MFA Encryption     | AES-256-GCM with 12-byte random IV per call                                                            |
| TOTP               | HMAC-SHA1 per RFC 4226/6238, ±1 step window                                                            |
| Token Generation   | `crypto.randomBytes(32)` — 256 bits of entropy                                                         |
| Secret Comparison  | `crypto.timingSafeEqual` (constant-time)                                                               |
| JWT                | HS256 via `@nestjs/jwt`, JTI blacklist via Redis                                                       |
| Cookies            | HttpOnly, Secure, SameSite=Lax (override to `strict`), refresh cookie Strict, path-scoped              |
| Brute-Force        | Redis atomic counters per HMAC(email, identifier key)                                                  |
| CSRF (OAuth)       | 64-char hex state nonce, single-use via `getdel()`                                                     |
| Refresh Rotation   | Single-use tokens with a grace window; a replay past it revokes that login's whole family lineage      |
| Cross-Site Writes  | `Origin` / `Sec-Fetch-Site` check on cookie-authenticated writes — the gap `SameSite=None` leaves open |
| Breached Passwords | Optional Have I Been Pwned range check by k-anonymity; only a 5-char SHA-1 prefix leaves the process   |
| Rate Limiting      | Per-IP fixed-window counters in Redis, keyed by `HMAC(ip)` — enforced by the library, not by the host  |
| Session Lifetime   | Optional absolute cap on how long one login can be extended by rotation                                |

---

## 🧱 Tech Stack

<p>
  <img src="https://img.shields.io/badge/NestJS-12-E0234E?style=flat-square&logo=nestjs&logoColor=white" alt="NestJS" />
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React" />
  <img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=next.js&logoColor=white" alt="Next.js" />
  <img src="https://img.shields.io/badge/Node.js-26%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/Redis-7%2B-DC382D?style=flat-square&logo=redis&logoColor=white" alt="Redis" />
  <img src="https://img.shields.io/badge/Jest-30-C21325?style=flat-square&logo=jest&logoColor=white" alt="Jest" />
</p>

---

## 🧪 Testing & Quality

Authentication is critical infrastructure, so the suite is held to a bar beyond "it runs" — every behavior is pinned so that a regression **fails a test**.

- ✅ **100% line coverage** — statements, branches, functions, and lines, enforced as a release gate across unit + e2e
- ✅ **100% mutation score** — verified with [Stryker](https://stryker-mutator.io/) against a `break` threshold of 100, **no survivors and nothing left uncovered** (the latest cold measurement is in [docs/mutation_testing_results.md](./docs/mutation_testing_results.md))
- ✅ **Thousands of tests** — unit and end-to-end, spanning all five subpaths
- ✅ **Every equivalent mutant documented** — each mutant that no test can kill (a redundant guard, a dependency array of stable references) carries an inline `// Stryker disable` with the reason, so the score is an accounting rather than a number

```bash
pnpm test          # unit suite
pnpm test:cov:all  # unit + e2e, 100% coverage gate
pnpm mutation      # Stryker mutation testing
```

> [!NOTE]
> Line coverage proves a line _executed_ under test; mutation testing proves a test _would fail_ if that line were wrong. The full methodology and per-area breakdown are in [docs/mutation_testing_results.md](./docs/mutation_testing_results.md).

---

## 📖 API Reference

### HTTP Endpoints

#### What the routes that mail a code answer

What a screen that waits for a code needs comes from the server:

```typescript
interface CodeDelivery {
  expiresInSeconds: number // configured lifetime of a code or link
  resendAvailableInSeconds: number // the nominal cooldown, 60
}
```

| Route                            | Answer                                                                      |
| -------------------------------- | --------------------------------------------------------------------------- |
| `POST /register`                 | `201`; `emailVerification` carries it when a verified address is required   |
| `POST /resend-verification`      | `200` with it                                                               |
| `POST /password/forgot-password` | `200` with it (the token lifetime when `passwordReset.method` is `'token'`) |
| `POST /password/resend-otp`      | `200` with it (always the OTP lifetime: this route mails an OTP)            |
| `POST /password/verify-otp`      | `200` with `{ verifiedToken, expiresInSeconds }`                            |

The numbers are the same for every address and every ask: `resendAvailableInSeconds` is the nominal
cooldown, and the time left on a running one is enforced without being reported.
`expiresInSeconds` is the configured lifetime, not the time an issued code has left, and no
number says that a message was sent. A backend that runs a flow from its own code reads a flow's
values with `CodeDeliveryService.describe('email_verification' | 'password_reset', { tenantId, email })`.
`createAuthClient` returns them from `register`, `forgotPassword`, `resendResetOtp` and
`resendVerification`. `AUTH_CODE_RESEND_COOLDOWN_SECONDS` is exported from `./shared`.

Conditionally registered controllers (mfa, sessions, platform, invitations, oauth, password-reset) only mount their endpoints when the corresponding feature is enabled in `BymaxAuthModule.registerAsync()`.

| Method | Path                           | Auth / Guard                                             | Description                                                   |
| ------ | ------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------- |
| POST   | `/register`                    | Public                                                   | Register a new dashboard user and issue tokens                |
| POST   | `/login`                       | Public                                                   | Authenticate with email/password (may return MFA challenge)   |
| POST   | `/logout`                      | Public (reads both credentials)                          | Revoke the session and its access tokens                      |
| POST   | `/refresh`                     | Public (refresh cookie or body)                          | Rotate refresh token, issue new access token                  |
| GET    | `/me`                          | `JwtAuthGuard`                                           | Current dashboard user payload                                |
| POST   | `/ws-ticket`                   | `JwtAuthGuard`, `UserStatusGuard`                        | Mint a single-use ticket for a WebSocket upgrade              |
| POST   | `/verify-email`                | Public                                                   | Verify email with OTP                                         |
| POST   | `/resend-verification`         | Public                                                   | Resend email-verification OTP                                 |
| POST   | `/password/forgot-password`    | Public                                                   | Request password reset (token or OTP)                         |
| POST   | `/password/reset-password`     | Public                                                   | Submit new password with reset token                          |
| POST   | `/password/verify-otp`         | Public                                                   | Verify password-reset OTP                                     |
| POST   | `/password/resend-otp`         | Public                                                   | Resend password-reset OTP                                     |
| POST   | `/mfa/setup`                   | `JwtAuthGuard`, `UserStatusGuard`                        | Generate TOTP secret and recovery codes                       |
| POST   | `/mfa/verify-enable`           | `JwtAuthGuard`, `UserStatusGuard`                        | Confirm setup and enable MFA                                  |
| POST   | `/mfa/challenge`               | Public + `@SkipMfa()`                                    | Submit TOTP/recovery code after login                         |
| POST   | `/mfa/disable`                 | `JwtAuthGuard`, `UserStatusGuard`                        | Disable MFA for the current user                              |
| POST   | `/mfa/recovery-codes`          | `JwtAuthGuard`, `UserStatusGuard`                        | Replace the recovery codes, proving a fresh OTP               |
| GET    | `/sessions`                    | `JwtAuthGuard`, `UserStatusGuard`                        | List active sessions for the current user                     |
| POST   | `/sessions/revoke-all`         | `JwtAuthGuard`, `UserStatusGuard`                        | Revoke every session except the caller's                      |
| DELETE | `/sessions/:id`                | `JwtAuthGuard`, `UserStatusGuard`                        | Revoke a specific session                                     |
| POST   | `/invitations`                 | `JwtAuthGuard`, `UserStatusGuard`, `InvitationRoleGuard` | Create a tenant invitation                                    |
| POST   | `/invitations/accept`          | Public                                                   | Accept an invitation and create the user                      |
| POST   | `/invitations/revoke`          | `JwtAuthGuard`, `UserStatusGuard`, `InvitationRoleGuard` | Withdraw a pending invitation                                 |
| GET    | `/email/change`                | `JwtAuthGuard`, `UserStatusGuard`                        | Read the pending address change, or `null` (never the token)  |
| POST   | `/email/change`                | `JwtAuthGuard`, `UserStatusGuard`                        | Request an address change (re-proves the current password)    |
| POST   | `/email/change/confirm`        | Public                                                   | Confirm it with the token mailed to the new address           |
| POST   | `/email/change/resend`         | `JwtAuthGuard`, `UserStatusGuard`                        | Mail the pending change again, with a new token               |
| DELETE | `/email/change`                | `JwtAuthGuard`, `UserStatusGuard`                        | Withdraw the pending address change                           |
| GET    | `/account/deletion`            | `JwtAuthGuard`, `UserStatusGuard`                        | What a deletion would meet: the workspaces that block it      |
| POST   | `/account/delete`              | `JwtAuthGuard`, `UserStatusGuard`                        | Delete the caller's own account (re-proves the caller)        |
| POST   | `/account/delete/cancel`       | Public                                                   | Withdraw a scheduled deletion (proves e-mail, password, code) |
| POST   | `/platform/login`              | Public                                                   | Platform admin login (separate token context)                 |
| POST   | `/platform/mfa/challenge`      | Public                                                   | Platform admin MFA challenge                                  |
| GET    | `/platform/me`                 | `JwtPlatformGuard`                                       | Current platform admin payload                                |
| POST   | `/platform/ws-ticket`          | `JwtPlatformGuard`                                       | Mint a single-use ticket for a platform WebSocket upgrade     |
| POST   | `/platform/logout`             | Public (refresh token in body)                           | Revoke the session and its access tokens                      |
| POST   | `/platform/refresh`            | Public (refresh token in body)                           | Rotate the platform refresh token                             |
| DELETE | `/platform/sessions`           | `JwtPlatformGuard`                                       | Revoke all platform sessions                                  |
| POST   | `/platform/mfa/setup`          | `JwtPlatformGuard`                                       | Generate the admin's TOTP secret and recovery codes           |
| POST   | `/platform/mfa/verify-enable`  | `JwtPlatformGuard`                                       | Confirm setup and enable MFA for the admin                    |
| POST   | `/platform/mfa/disable`        | `JwtPlatformGuard`                                       | Disable the admin's MFA, proving a fresh OTP                  |
| POST   | `/platform/mfa/recovery-codes` | `JwtPlatformGuard`                                       | Replace the admin's recovery codes                            |
| POST   | `/password/change`             | `JwtAuthGuard` + `UserStatusGuard`                       | Change the password, proving the current one                  |
| POST   | `/password/set`                | `JwtAuthGuard` + `UserStatusGuard`                       | Create the first password of an account that has none         |
| GET    | `/oauth/:provider`             | Public + `@SkipMfa()`                                    | Initiate OAuth authorization redirect                         |
| GET    | `/oauth/:provider/callback`    | Public + `@SkipMfa()`                                    | Handle OAuth callback, exchange code, issue tokens            |
| GET    | `/oauth/handoff`               | Public + `@SkipMfa()`                                    | Redeem a central-callback handoff code and sign in            |
| POST   | `/oauth/:provider/token`       | Public + `@SkipMfa()`                                    | Sign a native app in with its Apple or Google ID token        |

> **An account holds one pending address change.** `GET /email/change` reads it (`{ pending: null }`
> when there is none) and never shows the token. A second `POST /email/change` replaces the first. Both
> store the request before the mail is sent, so a failed delivery leaves a change pending that the
> account can see, resend or cancel; `POST /email/change/resend` is the remedy, and it is held back for
> a minute after each mail and once the last permitted mail is sent (`429` with `Retry-After`; the same instant is
> `resendAvailableAt` on the read). A resend swaps in a new token and the old link stops working; the
> expiry does not move. Two resends that race can both mail, and one of the two links is then dead.
> `DELETE /email/change` answers `204` whether or not anything was pending. When it withdrew one, the
> account's current address is told (`sendEmailChangeCancelledNotification`, optional). A resend whose
> address was taken in the meantime answers `409` and drops the change. Tokens issued before the
> per-account index existed stay confirmable, up to `tokenTtlSeconds`, but are not shown here.

> `GET /sessions` marks `isCurrent` by the refresh token the request carries. When none reaches it (a
> bearer client that sends none, or a refresh cookie whose path does not cover the route), it marks the
> sessions of the login the access token's `sid` names.

> **`DELETE /sessions/:id` ends the sign-in of the named session, and only that one.** Its refresh
> sessions and access tokens end; other sign-ins keep working. A sign-in can hold several sessions when a
> refresh token was replayed inside the grace window, and revoking any of them ends them all,
> including the caller's own if it is one of them. When the stored session names no family, it
> advances the account's token epoch instead, so every access token of the account answers `401`
> until its client refreshes. `POST /sessions/revoke-all` always advances the epoch.

> **The platform plane uses a refresh cookie only in cookie delivery.** With
> `platform.tokenDelivery: 'bearer'` (the default) `extractPlatformRefreshToken` reads
> `req.body.refreshToken` and the access token is the `Authorization` header, so a consumer sending
> platform credentials as cookies is sending something the server does not read. With `'cookie'` the
> platform cookies are the only credentials read and the body and header are ignored; see
> [Platform console](#-platform-console-bearer-or-cookie). `platform/logout` and `platform/refresh` are `@Public()`
> for the same reason their dashboard twins are: an operator whose fifteen-minute access token
> expired must still be able to end the session, or the seven-day refresh session of the
> highest-privilege identity in the system outlives the console they walked away from. Both
> still READ the access token when one is sent, and `logout` blacklists its `jti`.

> **The OAuth routes require `cookie-parser`.** `GET /oauth/:provider` plants an HttpOnly
> `oauth_state` cookie carrying the flow's `state`, and the callback refuses any request that
> does not send it back — the binding RFC 6749 §10.12 requires, without which an attacker can
> hand a victim a callback URL and have the victim's browser complete the attacker's login.
> Mount `app.use(cookieParser())` before the module's routes or every callback answers 401.

#### Restricting who may invite (`invitations.requiredRole`)

By default `POST /invitations` and `POST /invitations/revoke` are open to every signed-in account of
the tenant; the only limit is that an inviter cannot grant a role above their own. When registration
is invitation-only, an ordinary account can therefore mint accounts. Set `invitations.requiredRole` to
the lowest role allowed to invite:

```ts
invitations: { enabled: true, requiredRole: 'ADMIN' }
```

A caller holding that role, or a role that includes it in `roles.hierarchy`, passes. Anyone else gets
`403 auth.insufficient_role` on both routes. `POST /invitations/accept` stays public, but an
invitation is redeemable only while its inviter still meets the role: once the inviter is below it,
redeeming answers `auth.invalid_invitation_token` and creates no account. A refused redemption
consumes the invitation, so a new one is needed once the inviter meets the role again. The value must name a role in
`roles.hierarchy`; anything else fails at boot. Unset, which is the default, changes nothing.

`InvitationService.invite()` and `revokeInvitation()` hold a direct caller to the same role, judged by
the role the account holds now.

The route guard judges the role claim of the access token, for as long as that token lives, the same as
`RolesGuard`; the service then judges the account. A demotion therefore takes effect at once: a caller
whose token still says the required role passes the guard and is refused by the service with
`403 auth.insufficient_role`. A promotion still waits for the token to be refreshed, because the guard
refuses the old token first.

### Request bodies

Validated by `createAuthValidationPipe()` with `whitelist` and `forbidNonWhitelisted`, so an
unknown property is a `400 auth.validation` rather than a silently ignored field. `tenantId` is
optional on every **unauthenticated** body below (≤128 chars, no control characters) and scopes
the operation to one organization. `POST /password/change` is the exception: it is behind
`JwtAuthGuard`, takes its tenant from the JWT, and declares no `tenantId` — so sending one is an
unknown property, and `forbidNonWhitelisted` answers `400 auth.validation`. That same rule is why
it **declares** `refreshToken`: an undeclared field would be refused rather than read. Email
fields are trimmed and lowercased before they reach the service, so the stored identity matches
the case-insensitive lookup and every email-keyed control.

`refreshToken` is **optional, and both answers are valid requests.** Send it and the device making
the change stays signed in; omit it and every session ends — which is the right answer when you are
rotating a credential you believe was stolen. Where the server looks for it follows
`tokenDelivery`: the refresh cookie under `'cookie'`, this body field under `'bearer'`, and the
cookie first then this field under `'both'` — so a `'both'` caller with no refresh cookie must send
it here to keep its session.

| Endpoint                         | Body                                                                             |
| -------------------------------- | -------------------------------------------------------------------------------- |
| `POST /register`                 | `{ email, password, name }` — `name` 2–128                                       |
| `POST /login`                    | `{ email, password }`                                                            |
| `POST /verify-email`             | `{ email, otp }` — `otp` is **exactly 6 digits**                                 |
| `POST /resend-verification`      | `{ email }`                                                                      |
| `POST /password/forgot-password` | `{ email }`                                                                      |
| `POST /password/verify-otp`      | `{ email, otp }`                                                                 |
| `POST /password/resend-otp`      | `{ email }`                                                                      |
| `POST /password/reset-password`  | `{ email, newPassword }` **plus exactly one** of `token`, `otp`, `verifiedToken` |
| `POST /password/change`          | `{ currentPassword, newPassword }` — optional `refreshToken`, see below          |
| `POST /password/set`             | `{ newPassword }` — optional `refreshToken`, see below                           |

**Create a password for an account that has none.** An account that signed up through a provider
holds no password. `POST /password/set` gives it one: the caller holds a live session whose sign-in
is recent, and the
route answers `204`. The account view of every sign-in, refresh and `GET /me` carries
`hasPassword`, so a client knows which form to show. An account that already has a password
answers `409 auth.password_already_set` before the re-authentication is asked, and the stored hash
is never replaced; changing one is `POST /password/change`. The write is a compare-and-set through
the optional `IUserRepository.setPasswordIfAbsent({ id, tenantId, passwordHash })`, which stores
the hash only while none is stored and answers whether it did. A host without the method answers
`501 auth.feature_not_configured`; the conditional write is what keeps two concurrent calls from
both storing a hash. Like a change, a
set ends every other session of the account and keeps the caller's, then sends the
password-changed notice and records the event. The notice goes out before a refused session sweep
raises, on `POST /password/change` as well. The same account asks no current password to change its
address: `POST /email/change` accepts a missing `currentPassword` for an account with no password
and asks the recent sign-in instead.

Three constraints are worth stating because they are not visible from the field names:

- **`reset-password` carries exactly one proof.** `token` is the emailed URL parameter, `otp` the
  emailed 4–8 character code, and `verifiedToken` the 64-character handle `POST
/password/verify-otp` returns (5-minute TTL) so the OTP need not be re-submitted. All three are
  optional at the validation boundary and the mutual exclusivity is enforced in the service — a
  body carrying none or more than one is rejected there, not by the DTO.
- **The password length the DTO enforces is not your policy.** `@MinLength(8)` is structural: it
  is the floor NIST SP 800-63B-4 §3.1.1.1 permits under any circumstance, and it is what a
  decorator can express, since decorators evaluate before any configuration exists. The real
  floor is `password.minLength` — **default 15** — enforced by `PasswordService`, which answers
  the same `auth.validation` code and `details` shape. A client that validates against 8 will see
  a `400` from the service.
- **`login` deliberately floors `password` at 1 character.** Rejecting only the empty string
  stops a caller from spending a full scrypt derivation for free; enforcing the configured policy
  length here would leak it as a pre-KDF timing signal, because a request failing validation
  returns before the hash runs.

#### OpenAPI: the security posture writes itself

A deployment that builds its OpenAPI document with `@bymax-one/nest-core` **1.4.0 or later** gets
this library's operations described automatically: which schemes exist, which operation requires
which, and which are reachable unauthenticated. Nothing to enable and nothing to import; the module
registers a contributor and nest-core merges its fragments. The answer depends on your
configuration, so it is derived at your boot:

| your options                   | what the document says                                                                                                                                                                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tokenDelivery: 'cookie'`      | `bymaxAuthAccessCookie` and `bymaxAuthRefreshCookie`, **carrying your cookie names**                                                                                                                                                                                         |
| `tokenDelivery: 'bearer'`      | `bymaxAuthAccessBearer` only — no refresh scheme exists, and `logout`/`refresh` instead carry a documented `{ refreshToken }` body                                                                                                                                           |
| `tokenDelivery: 'both'`        | both access schemes as **alternatives** (`security: [{cookie}, {bearer}]`, which OpenAPI reads as OR)                                                                                                                                                                        |
| `controllers.platform: true`   | The platform plane follows `platform.tokenDelivery`, never the dashboard's: `bymaxPlatformAccessBearer` in `'bearer'` (the default), `bymaxPlatformAccessCookie` and `bymaxPlatformRefreshCookie` in `'cookie'`. The **registration** switch decides, not `platform.enabled` |
| a controller you did not mount | nothing at all: no operation, and no scheme only it would have referenced                                                                                                                                                                                                    |

A scheme the resolved options cannot satisfy is **absent**, never defined-and-unreferenced.

The names — `bymaxAuthAccessCookie`, `bymaxAuthAccessBearer`, `bymaxAuthRefreshCookie`,
`bymaxPlatformAccessBearer`, `bymaxPlatformAccessCookie`, `bymaxPlatformRefreshCookie` — are stable identifiers. Renaming one is a break a generated client
feels, so they will not change; their **definitions** are config-derived.

Import them rather than spelling them: a hand-written literal drifts from your configuration. A
platform-only deployment guarding its own routes with `JwtAuthGuard` has to declare the dashboard
access scheme itself, because the fragment only declares what you mounted.

```typescript
import { AUTH_SECURITY_SCHEMES } from '@bymax-one/nest-auth'

// [{ bymaxAuthAccessCookie: [] }], spelled by the package that owns the name
const security = [{ [AUTH_SECURITY_SCHEMES.accessCookie]: [] }]
```

Each operation also lists the client errors (4xx) it can answer, one response per status. Each
response has a `description` naming its codes and an `x-bymax-error-codes` array a generated client
can switch on. The throttle guard's `429 auth.too_many_requests` appears only when `rateLimit.enabled`. Server errors
(5xx) are not listed per operation. The body each response declares follows `openapi.errorBodies`:

| `openapi.errorBodies` | what each error response declares                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `'nested'` (default)  | an `application/json` body: `{ error: { code, message, details } }`, the body `AuthExceptionFilter` writes          |
| `'none'`              | no `content` key: the `description` and `x-bymax-error-codes` only, so another filter's library can document a body |

With nest-core's envelope filter enabled, set `openapi: { errorBodies: 'none' }`: that filter writes
its own body. Any other value is refused at startup.

This package does not depend on `@bymax-one/nest-core`. From nest-core 1.6.1 the request-body
schemas of every mounted DTO are described too. Which nest-core version contributes what, how to
remove hand-written `operationSecurity` entries and derive the document-level default with
`authDocumentSecurity`, and the machine-readable schemas under `conformance/` are in
[OpenAPI documents and `@bymax-one/nest-core`](./docs/openapi-interop.md).

### Server services for operations that are not routes

Services cover what a guard or a route cannot, each documented in
[Server services](./docs/server-services.md):

- **Administrative operations** — support-desk operations that ship as methods with no HTTP route.
- **`AuthRevocationService`** — check revocation outside a guard.
- **`AuthTokenVerifierService`** — authorise a long-lived transport (a WebSocket, an SSE stream, a
  message consumer): signature, token type, the revocation channels, account status and the MFA
  policy, with the same refusals the guards give.
- **`AccountStatusService.invalidate`** — drop an account's cached status after you persist a
  status change.

### Server Guards

| Guard                | Decorator                       | Purpose                                                          |
| -------------------- | ------------------------------- | ---------------------------------------------------------------- |
| `JwtAuthGuard`       | —                               | Validates JWT from cookie or `Authorization: Bearer` header      |
| `RolesGuard`         | `@Roles('admin')`               | Hierarchical role check                                          |
| `UserStatusGuard`    | —                               | Blocks inactive/banned users (Redis-cached status)               |
| `MfaRequiredGuard`   | `@SkipMfa()`                    | Enforces MFA verification on protected routes                    |
| `JwtPlatformGuard`   | —                               | Platform admin JWT validation (Bearer only)                      |
| `PlatformRolesGuard` | `@PlatformRoles('super_admin')` | Platform role hierarchy enforcement                              |
| `ApiKeyGuard`        | `@ServiceKey('read')`           | Service API key for machine callers; fails closed without scopes |

> [!NOTE]
> Three additional guards — `SelfOrAdminGuard` (ownership checks), `OptionalAuthGuard` (routes that behave differently for anonymous vs authenticated users), and `WsJwtGuard` (JWT authentication on WebSocket gateways) — are exported from the public `@bymax-one/nest-auth` barrel. Use them exactly like the core guards above. `SelfOrAdminGuard` also holds a route that captures the tenant (`:tenantId`, `:tenant_id` or `:tenant`) to the token's tenant: a capture that differs from `req.user.tenantId`, disagrees with another capture, or is empty is refused with `403` before the self-or-admin decision, so neither a matching id nor the `admin` role reaches into another tenant. A wildcard capture arrives as an array and is refused, and the id (`:userId` or `:id`) must be one non-empty path segment, so an empty value or a decoded `%2F` is refused too. Only those three capture names are read: a route that names the tenant `{org}` or captures none is decided by identity and role alone, and your handler must bind the tenant itself. If a capture name is used at two nesting levels Express keeps the inner value, and a parent router mounted without `mergeParams` does not expose its captures to the inner route, so the guard does not see them.

> [!NOTE]
> Over HTTP and WebSocket these guards and the parameter decorators read the request or socket. Under
> any other context type, such as a microservice message handler, they read only what a guard of this
> library established for that call: list `JwtAuthGuard`, `JwtPlatformGuard` or `OptionalAuthGuard`
> first. A `user` set by other code is not read there.

### One error envelope

Every failure the module raises answers with the same body, so a client parses `error.code` and
nothing else:

```json
{ "error": { "code": "auth.invalid_credentials", "message": "…", "details": null } }
```

That includes malformed requests: the controllers mount `createAuthValidationPipe()`, which
answers `auth.validation` with the offending fields under `error.details` as
`[{ "field": "email", "message": "…" }]` rather than the framework's own shape.

The client also reads the flat envelope an application on `@bymax-one/nest-core` answers with:

```json
{ "statusCode": 401, "code": "auth.invalid_credentials", "message": "…", "details": [] }
```

Either way `AuthClientError` carries `code`, and `body` holds the same view of the answer, with
`statusCode` and `error` taken from the HTTP response. `correlationId` is set when the body has one.
The Next.js workspace reader attaches both to the error it throws.

Failures the module did **not** raise are the application's to answer, so nothing is imposed on
them by default. Register the optional filter to bring them into the same envelope:

```typescript
app.useGlobalFilters(new AuthExceptionFilter())
```

It passes an `AuthException` through untouched, keeps the status any other `HttpException`
chose, and answers an unhandled throw with `auth.internal` and a generic message — never the
thrown one.

A GraphQL resolver has no HTTP response to write to. There the filter throws an `HttpException`
as it was thrown, and replaces anything else with an `AuthException` carrying `auth.internal`, so
the thrown message reaches no client. GraphQL renders what it is given: the envelope is not part of
the GraphQL error, and a `formatError` of yours can read it from the original error.

On a message transport the filter hands the exception to the transport's own default filter, from the optional peer `@nestjs/microservices`. On a WebSocket
gateway use `WsAuthExceptionFilter` instead.

> **Do not register it on a `@bymax-one/nest-core` application.** The two filters are mutually
> exclusive and this one wins: `useGlobalFilters` binds ahead of an `APP_FILTER` provider, and
> `@Catch()` with no argument catches everything, so nest-core's envelope filter never runs.
> The same request answers `{ error: { code, message, details } }` with this filter
> registered and the flat `{ statusCode, code, message, timestamp, path, details }` without it.
> Registering both therefore **loses** `statusCode`, `timestamp`, `path` and the correlation id,
> which is the opposite of what adding a filter looks like it should do.
>
> On nest-core, take theirs: it already recognises this library's envelope and passes the code,
> message and per-field details through unchanged. The symptom of getting it wrong is a body
> nested under `error` where the rest of your application answers flat.
>
> **This library does not test the composition** — it would have to depend on nest-core to do so,
> and it depends on nothing. Assert it in your own suite: the code, the per-field details, and the
> flat fields (`statusCode`, `timestamp`, `path`) surviving a real request.

#### On a WebSocket, the envelope needs its own filter

`AuthException` extends `HttpException`, which Nest's WebSocket layer does not recognise, so a
gateway that applies `WsJwtGuard` also needs `WsAuthExceptionFilter`; without it the refusal reaches
the client as `Internal server error`. See
[On a WebSocket, the envelope needs its own filter](./docs/websocket-upgrades.md#on-a-websocket-the-envelope-needs-its-own-filter).

#### The HTTP status belongs to the code

Every code answers exactly one status, and the status is derived from the code rather than
chosen at the throw site — `AuthException` takes no status argument. A client can switch on
`error.code` and the status line together. The table is pinned in
[`conformance/wire-contract.json`](./conformance/wire-contract.json) under
`errorCatalog.statuses` and asserted against that file.

| Status | Codes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|  `400` | `auth.validation` · `auth.oauth_origin_not_allowed` · `auth.password_compromised` · `auth.password_reset_token_invalid` · `auth.email_change_token_invalid` · `auth.invalid_invitation_token` · `auth.mfa_not_enabled` · `auth.mfa_setup_required` · `auth.workspace_required`                                                                                                                                                                                                                                                                                        |
|  `401` | `auth.invalid_credentials` · `auth.token_invalid` · `auth.refresh_token_invalid` · `auth.mfa_invalid_code` · `auth.mfa_temp_token_invalid` · `auth.otp_invalid` · `auth.oauth_failed` · `auth.platform_auth_required` · `auth.api_key_invalid` · `auth.token_expired` · `auth.token_revoked` · `auth.token_missing` · `auth.otp_expired` · `auth.otp_max_attempts`                                                                                                                                                                                                    |
|  `403` | `auth.account_inactive` · `auth.account_suspended` · `auth.account_banned` · `auth.account_pending_deletion` · `auth.pending_approval` · `auth.email_not_verified` · `auth.mfa_required` · `auth.mfa_enrollment_required` · `auth.insufficient_role` · `auth.forbidden` · `auth.untrusted_origin` · `auth.reauthentication_required` · `auth.api_key_scope_insufficient` · `auth.invitation_email_mismatch` · `auth.registration_closed` · `auth.workspace_limit_reached` · `auth.insufficient_workspace_role` · `auth.workspace_suspended` · `auth.tenant_suspended` |
|  `404` | `auth.session_not_found` · `auth.email_change_not_pending` · `auth.api_key_not_found` · `auth.workspace_not_found` · `auth.user_not_found` · `auth.tenant_not_found`                                                                                                                                                                                                                                                                                                                                                                                                  |
|  `409` | `auth.email_already_exists` · `auth.password_already_set` · `auth.mfa_already_enabled` · `auth.mfa_state_conflict` · `auth.oauth_email_mismatch` · `auth.last_owner` · `auth.already_member` · `auth.workspace_pending_deletion` · `auth.api_key_limit_reached` · `auth.last_admin` · `auth.account_state_conflict` · `auth.tenant_conflict` · `auth.workspace_status_conflict`                                                                                                                                                                                       |
|  `429` | `auth.account_locked` · `auth.too_many_requests`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
|  `501` | `auth.feature_not_configured`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
|  `500` | `auth.internal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
|  `503` | `auth.service_unavailable` · `auth.audit_unavailable` · `auth.audit_failed` · `auth.tenant_registry_unavailable`                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

`AUTH_ERROR_STATUS` ships from `@bymax-one/nest-auth/shared`, beside `AUTH_ERROR_CODES`, if you
need the mapping at runtime — for a typed client, an API document, or a test that asserts against
it:

```ts
import { AUTH_ERROR_CODES, AUTH_ERROR_STATUS } from '@bymax-one/nest-auth/shared'
```

> **Assert your fixtures against the catalogue, not against string literals.** `AUTH_ERROR_CODES`
> is exported from `@bymax-one/nest-auth/shared` so a suite can check that every code it branches
> on is one the server can actually produce. A branch on a code the server never sends (for example
> `auth.unauthorized`, which does not exist) is silent forever: it simply never runs, and the
> handler it replaces is the one that matters. The check is one test over your own source.
>
> **Five codes are internal-only and never reach a client**: `auth.token_expired`,
> `auth.token_revoked`, `auth.token_missing` (all collapsed onto `auth.token_invalid`) and
> `auth.otp_expired`, `auth.otp_max_attempts` (onto `auth.otp_invalid`). Each says so in its own
> JSDoc. They are in the catalogue because both implementations share it and both use them
> internally for logs and control flow — branching on them client-side is the same dead branch as
> an invented code, for a subtler reason.

> **Anti-enumeration reads through the status too.** `POST /password/forgot-password` and
> `POST /password/resend-otp` and `POST /resend-verification` answer `200`,
> **whether or not the address exists**.
> A `200` there does not mean an email was sent, and treating it as confirmation re-introduces
> the account enumeration the endpoints exist to prevent. `POST /password/verify-otp` answers `200`
> only for a correct code; for the same reason the OTP failures
> collapse: a wrong code, a record that expired, and an exhausted attempt ceiling are one code
> (`auth.otp_invalid`) at one status (`401`) — a `429` on the ceiling would say the address was
> registered, since only a record that exists can reach one.

> **A verification code that cannot be stored.** `POST /register` stores the code after the account is created, and
> `POST /resend-verification` stores it before it sends. When the store refuses the write, both answer as
> they do when it succeeds, except that a registration starts no resend cooldown, no email is sent (it would carry a code nothing holds), and one error line records
> `[AUTH_OTP_STORE_FAILED] email_verification` and only the shape of the failure, never the address, the user id or text the store wrote. The user
> asks for a new code through `POST /resend-verification`.

> **When a password-reset request fails.** A failure that is the same for every address answers
> after the same timing floor as every other exit: `503` (`auth.service_unavailable`) when the
> resend-cooldown store or your repository's `findByEmail` says it cannot answer, `500`
> (`auth.internal`) for any other failure of either. The answer is the same for every address because the
> cooldown is the first thing every request consults, and a failure of the account lookup releases it so
> the retry is not refused. A failure after the account is known (storing the
> code, or the mail provider failing after the response has left) is logged, the `200` stands and the
> cooldown is kept, so a registered address is throttled as an unknown one is. A `findByEmail`
> that takes longer than the cooldown and then fails releases the cooldown by key, and
> by then that key may belong to a later request, whose cooldown is removed early: keep
> `findByEmail` well under the cooldown. A mail provider that fails late never touches the
> cooldown, so the address stays throttled for the rest of its window.

### Server Decorators

| Decorator                    | Usage                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------- |
| `@CurrentUser()`             | Extract JWT payload from request: `@CurrentUser() user: DashboardJwtPayload` |
| `@Roles(...roles)`           | Set required roles: `@Roles('admin', 'manager')`                             |
| `@PlatformRoles(...roles)`   | Set required platform roles: `@PlatformRoles('super_admin')`                 |
| `@Public()`                  | Mark route as public (skip JWT guard)                                        |
| `@ServiceKey(...scopes)`     | Machine-caller route: scopes + JWT bypass + `ApiKeyGuard`, in one            |
| `@ApiKeyScopes(...scopes)`   | Declare required scopes only (when binding `ApiKeyGuard` yourself)           |
| `@ServiceKeyAny(...scopes)`  | Like `@ServiceKey`, but the key must hold at least one of the scopes         |
| `@ApiKeyAnyScope(...scopes)` | Declare accepted scopes only (when binding `ApiKeyGuard` yourself)           |
| `@CurrentApiKey()`           | Inject the verified key: `@CurrentApiKey() key: ApiKeyPrincipal`             |
| `@SkipMfa()`                 | Skip MFA verification for this route                                         |
| `@AllowMfaEnrollment()`      | Let an administrator who has not enrolled reach this platform route          |

### Every other server export

Everything the server entry exports that the sections above do not describe. The row groups what the names are; the types and the contracts are in the code that exports them, and a spec keeps this list in step with `src/server/index.ts` both ways.

| Group                                 | Exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | What they are                                                                                                                                                                                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Injection tokens                      | `BYMAX_AUTH_ACCOUNT_PROVISIONER`, `BYMAX_AUTH_API_KEY_CLOCK`, `BYMAX_AUTH_API_KEY_REPOSITORY`, `BYMAX_AUTH_BREACH_CHECKER`, `BYMAX_AUTH_EVENT_REPOSITORY`, `BYMAX_AUTH_MEMBERSHIP_REPOSITORY`, `BYMAX_AUTH_OPTIONS`, `BYMAX_AUTH_PLATFORM_USER_REPOSITORY`, `BYMAX_AUTH_USER_REPOSITORY`, `BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY`, `BYMAX_AUTH_WORKSPACE_REPOSITORY`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Symbols the options, repositories, breach checker, API-key clock and account provisioner are provided under.                                                                                                                    |
| Option types                          | `AUTH_SECRET_MIN_LENGTH`, `AuthModuleAsyncOptions`, `BymaxAuthModuleOptions`, `BymaxAuthRateLimitOptions`, `ClientIpSource`, `RegistrationMode`, `ResolvedOptions`, `TenantResolverRequest`, `WorkspaceOptions`, `WorkspacePermissionOptions`, `WorkspaceRoleList`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | The types of the module options, of the async registration and of the resolved options, and the minimum secret length.                                                                                                          |
| Crypto helpers                        | `decrypt`, `encrypt`, `generateSecureToken`, `hmacSha256`, `sha256`, `timingSafeCompare`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The `node:crypto` helpers the library itself uses, exported for hosts that must match them.                                                                                                                                     |
| Error catalogue                       | `AUTH_ERROR_MESSAGES`, `AuthErrorCode`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | The default end-user message of each error code and the type of a code.                                                                                                                                                         |
| OpenAPI                               | `AUTH_SECURITY_SCHEMES`, `AuthDocumentSecurityParams`, `AuthGuardFamily`, `OpenApiSecurityRequirement`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | The security schemes and the helpers that describe which guard family protects a route.                                                                                                                                         |
| Hooks                                 | `ApiKeyAccessEvent`, `ApiKeyDenyReason`, `ApiKeyLifecycleEvent`, `BeforeRegisterResult`, `BeforeWorkspaceCreateResult`, `EmailChangeLifecycleEvent`, `HookContext`, `NoOpAuthHooks`, `OAuthLoginContext`, `OAuthLoginResult`, `SessionRevocationReason`, `SessionsRevokedEvent`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | The no-op implementation of the hooks and the types their arguments and results use.                                                                                                                                            |
| Request types                         | `AuthenticatedRequest`, `PlatformAuthenticatedRequest`, `WorkspaceRequest`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | The request as the guards leave it, for the dashboard plane, the platform plane and the workspace.                                                                                                                              |
| Results                               | `AuthResult`, `MfaChallengeResult`, `MfaSetupResult`, `OAuthMfaChallengeResult`, `PlatformAuthResult`, `PlatformMeResult`, `RotatedTokenResult`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | What the flows answer with: tokens, an MFA challenge, the platform result, a rotated token, the MFA setup.                                                                                                                      |
| Email provider                        | `AUTH_EMAIL_KINDS`, `AuthEmailCatalogue`, `AuthEmailContext`, `AuthEmailKind`, `AuthEmailMessage`, `AuthEmailSink`, `DefaultAuthEmailProviderOptions`, `DeliveryErrorPolicy`, `DeliveryErrorPolicyMap`, `InviteData`, `NoOpEmailProvider`, `SessionAlertInfo`, `WorkspaceInviteData`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | The bundled providers and the types of the messages, the catalogue, the sink and the delivery policy.                                                                                                                           |
| Token payloads                        | `AuthPlane`, `MfaTempPayload`, `PlatformJwtPayload`, `RevocableTokenPayload`, `VerifiedAccessToken`, `VerifiedWorkspaceAccessToken`, `VerifyAccessTokenOptions`, `WorkspaceCheck`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | The payloads of the tokens the library signs, the verified access token, the claims a revocation check reads, and the plane, the options and the workspace check of the verifier.                                               |
| OAuth                                 | `OAuthProfile`, `OAuthProviderPlugin`, `OAuthService`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | The plugin contract, the profile a plugin returns and the service that runs the flow.                                                                                                                                           |
| Platform repository                   | `AuthPlatformUser`, `CreatePlatformUserData`, `IPlatformUserRepository`, `ListPlatformUsersParams`, `PlatformUserCounts`, `PlatformUserPage`, `SafeAuthPlatformUser`, `UpdatePlatformMfaData`, `UpdatePlatformRoleParams`, `UpdatePlatformRoleResult`, `UpdatePlatformStatusGuardedParams`, `UpdatePlatformStatusGuardedResult`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | The contract you implement for platform administrators and the types it exchanges.                                                                                                                                              |
| User repository types                 | `CreateUserData`, `CreateWithOAuthData`, `FindManyUsersByIdsParams`, `FindUserByEmailParams`, `FindUserByOAuthIdParams`, `LinkOAuthParams`, `SafeAuthUser`, `TenantScopedUserRef`, `UpdateEmailParams`, `UpdateEmailVerifiedParams`, `UpdateMfaData`, `UpdateMfaParams`, `UpdatePasswordParams`, `UpdateProfileParams`, `UpdateStatusParams`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | The parameter and data types of the user repository you implement.                                                                                                                                                              |
| Administrative audit                  | `AdminAuditActor`, `AdminAuditEvent`, `AdminAuditOutcome`, `AdminAuditTarget`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | The event the admin audit hook receives.                                                                                                                                                                                        |
| Capability names                      | `BYMAX_AUTH_CAPABILITIES`, `BymaxAuthCapabilityName`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Brute-force results                   | `FailureSettlement`, `SuccessSettlement`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | What the two settle methods of `BruteForceService` answer.                                                                                                                                                                      |
| Account provisioner                   | `IAccountProvisioner`, `ProvisionAccountInput`, `ProvisionedAccount`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | What the admin subpath creates an account through: the library's own service, under the provisioner token.                                                                                                                      |
| Membership and workspace repositories | `ANY_WORKSPACE_MEMBER`, `AccountRemovalAudit`, `ActingMember`, `AuthMembership`, `AuthWorkspace`, `ChangeMembershipRoleParams`, `CountOwnedParams`, `CreateMembershipParams`, `CreateMembershipResult`, `CreateWorkspaceResult`, `CreateWorkspaceWithOwnerParams`, `GuardedWriteResult`, `LastActiveWorkspaceRef`, `ListMembershipsForUserParams`, `ListMembershipsForWorkspaceParams`, `ListSoleOwnedParams`, `MemberChangeResult`, `MembershipPage`, `MembershipRef`, `MembershipStatus`, `MembershipWithWorkspace`, `RemoveAllMembershipsParams`, `RemoveAllMembershipsResult`, `RemoveMembershipParams`, `RemovedMembership`, `RenameWorkspaceParams`, `RenameWorkspaceResult`, `SetLastActiveWorkspaceParams`, `TransferOwnershipParams`, `TransferOwnershipResult`, `UpdateWorkspaceStatusParams`, `UpdateWorkspaceStatusResult`, `WorkspaceActor`, `WorkspaceAuditEvent`, `WorkspaceRef`, `WorkspaceStatus` | The parameter, result and record types of the membership and workspace repositories, the acting member, and the any-member role marker.                                                                                         |
| Password checkers                     | `AllowAllBreachChecker`, `CommonPasswordChecker`, `HibpBreachChecker`, `IPasswordBreachChecker`, `reduceToBaseWord`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | The common-password screen, the breach checkers and the contract a breach checker implements.                                                                                                                                   |
| Guards and pipe                       | `AuthFieldError`, `AuthRateLimitGuard`, `RequestEncodingGuard`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | The rate-limit and request-encoding guards and the shape of a field error the validation pipe returns.                                                                                                                          |
| Decorator keys and types              | `ALLOW_MFA_ENROLLMENT_KEY`, `ALLOW_PENDING_WORKSPACE_KEY`, `AllowMfaEnrollment`, `AuthRateLimit`, `AuthRateLimitWindow`, `Authenticated`, `CurrentWorkspaceContext`, `IS_PUBLIC_KEY`, `PLATFORM_ROLES_KEY`, `ROLES_KEY`, `RequestEncoding`, `RequestEncodingPolicy`, `SKIP_MFA_KEY`, `WORKSPACE_PERMISSION_KEY`, `WORKSPACE_ROLES_KEY`, `WorkspaceAction`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Decorators not described above, the metadata keys behind the decorators and the types of their arguments.                                                                                                                       |
| Request DTOs                          | `AcceptInvitationDto`, `ChangePasswordDto`, `CreateInvitationDto`, `ForgotPasswordDto`, `LoginDto`, `MfaChallengeDto`, `MfaDisableDto`, `MfaRegenerateRecoveryCodesDto`, `MfaVerifyDto`, `PlatformLoginDto`, `RegisterDto`, `ResendOtpDto`, `ResendVerificationDto`, `ResetPasswordDto`, `VerifyEmailDto`, `VerifyOtpDto`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | The validated request bodies of the routes.                                                                                                                                                                                     |
| Services                              | `AuthCapabilitiesService`, `AuthService`, `BruteForceService`, `CodeDeliveryService`, `EmailChangeService`, `InvitationService`, `MembershipService`, `MfaService`, `OtpService`, `PasswordResetService`, `PlatformAuthService`, `ProfileService`, `ReauthenticationService`, `SessionService`, `TokenDeliveryService`, `WorkspaceActionsService`, `WorkspaceCallerService`, `WorkspaceInvitationService`, `WorkspaceService`, `WsTicketService`                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | The services a host can inject to run a flow from its own code.                                                                                                                                                                 |
| Service parameter and response types  | `AccountEventClient`, `BearerAuthResponse`, `BothAuthResponse`, `CookieAuthResponse`, `CreateSessionParams`, `ListSessionsParams`, `LiveSessionParams`, `PlatformBearerAuthResponse`, `RegistrationResponse`, `RevokeAllExceptCurrentParams`, `RevokeAllSessionsParams`, `RevokeSessionParams`, `SessionInfo`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | The parameters of the session service, the token-delivery responses and the client of a recorded account event.                                                                                                                 |
| Metrics outcomes                      | `AUTH_PLANES`, `LOGIN_OUTCOMES`, `LoginOutcome`, `MFA_OUTCOMES`, `MfaOutcome`, `REFRESH_OUTCOMES`, `RefreshOutcome`, `TENANT_REFUSAL_REASONS`, `TenantRefusalReason`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | The closed sets of outcomes the login, MFA and refresh counters count, the tenant refusal reasons, and the planes.                                                                                                              |
| WebSocket tickets                     | `HandshakeLike`, `WS_TICKET_TTL_SECONDS`, `WsTicketPlane`, `WsTicketSnapshot`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | The lifetime of a ticket and the snapshot a ticket stands for.                                                                                                                                                                  |
| Utilities                             | `describeError`, `hasRole`, `redactSecrets`, `sanitizeHeaders`, `sleep`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Small helpers the library uses and exports: error description with redaction, role check, header sanitising, sleep.                                                                                                             |
| API keys                              | `API_KEY_MAX_LABEL_LENGTH`, `ApiKeyClock`, `ApiKeyListQuery`, `ApiKeyListState`, `ApiKeyPage`, `ApiKeyState`, `AuthApiKey`, `AuthApiKeySummary`, `IssueApiKeyInput`, `IssuedApiKey`, `ListApiKeysParams`, `RotateApiKeyInput`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | The key records, the inputs to issue, rotate and list keys, the repository's list query and page, the label limit and the clock.                                                                                                |
| Workspace audit trail                 | `IWorkspaceAuditRepository`, `ListAllAuditParams`, `ListTenantAuditParams`, `ListWorkspaceAuditParams`, `PlatformWorkspaceAuditView`, `StoredWorkspaceAuditEvent`, `StoredWorkspaceAuditEventWithWorkspace`, `TenantWorkspaceAuditView`, `WorkspaceAuditCrossTenantPosition`, `WorkspaceAuditFilter`, `WorkspaceAuditPage`, `WorkspaceAuditPersonView`, `WorkspaceAuditPosition`, `WorkspaceAuditQuery`, `WorkspaceAuditResponse`, `WorkspaceAuditService`, `WorkspaceAuditType`, `WorkspaceAuditView`                                                                                                                                                                                                                                                                                                                                                                                                             | The audit port, its records and filters, the service and the views it returns.                                                                                                                                                  |
| Tenant registry                       | `AuthTenant`, `BYMAX_AUTH_TENANT_REGISTRY`, `ITenantRegistry`, `ListTenantsParams`, `NewAuthTenant`, `RESERVED_TENANT_LABELS`, `TENANT_CONFLICT_FIELDS`, `TENANT_STATUSES`, `TenantConflictError`, `TenantConflictField`, `TenantGateService`, `TenantPage`, `TenantPatch`, `TenantStatus`, `TenantUpdateFailure`, `TenantsMode`, `TenantsOptions`, `isTenantConflict`, `registryTenantResolver`, `RegistryTenantResolverConfig`, `tenantConflict`                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Authentication event log              | `AUTH_EVENT_TYPES`, `AUTH_EVENT_VIAS`, `AUTH_EVENT_VOCABULARY`, `AuthEventIpCount`, `AuthEventPlane`, `AuthEventReadOptions`, `AuthEventReasonCount`, `AuthEventRecord`, `AuthEventsFilter`, `AuthEventsOptions`, `AuthEventsScope`, `AuthEventType`, `AuthEventVia`, `CountAuthEventsParams`, `IAuthEventRepository`, `ListAuthEventsParams`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | The event port, its records, filters and options, and the closed vocabulary of event types, reasons and ways of signing in. The port counts with two typed methods, countByReason and countByIp, rather than one generic count. |
| Workspace helpers and records         | `AcceptedInvitation`, `AcceptedSignup`, `BootstrapInvitationRecord`, `FinalizeResult`, `MemberInvitationRecord`, `MembershipBumpFailedError`, `MyWorkspaces`, `ResolvedWorkspaceMember`, `ScheduledDeletion`, `ScheduledDeletionAccount`, `CancelledDeletionAccount`, `SignupRequest`, `StoredWorkspaceInvitation`, `WORKSPACE_CURSOR_MAX_LENGTH`, `WORKSPACE_CURSOR_PART_MAX_LENGTH`, `WORKSPACE_CURSOR_TENANT_MAX_LENGTH`, `WORKSPACE_ID_MAX_LENGTH`, `WORKSPACE_OWNER_ROLE_MAX_LENGTH`, `WorkspaceAccess`, `WorkspaceAccessView`, `WorkspaceInvitationPreview`, `WorkspaceInvitationView`, `WorkspaceJobContext`, `assertWorkspaceId`, `decodeWorkspaceCursor`, `decodeWorkspaceScopedName`, `encodeWorkspaceCursor`, `isWorkspaceOwnerRole`, `readWorkspacePosition`, `workspacePositionOf`, `workspaceQueryKey`                                                                                               | Helpers, limits, views, records and one error class of the workspace feature.                                                                                                                                                   |

`TenantGateService` is exported so the admin subpath can reach the tenant cache; it is not a surface for a host to call.

### React Hooks

| Hook                            | Returns                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useSession()`                  | `{ user, status, isLoading, refresh(), lastValidation }` — current session state and revalidation helper                                                                                                                                                                                                                                                                                 |
| `useAuth()`                     | `{ login(), logout(), register(), forgotPassword(), resetPassword() }` — auth actions                                                                                                                                                                                                                                                                                                    |
| `useAuthStatus()`               | `{ isAuthenticated, isLoading }` — derived state                                                                                                                                                                                                                                                                                                                                         |
| `useMfa(client)`                | `{ isEnabled, status, setup(), verifyEnable(), disable(), regenerateRecoveryCodes() }` — the account's second factor; `client` is `createMfaClient()`. `verifyEnable` and `disable` end every session on the server, so they clear the local one and `useSession().status` becomes `unauthenticated`. The secret and recovery codes are returned to your component and held nowhere else |
| `usePlatformSession()`          | `{ admin, status, isLoading, mfaEnrollmentRequired, refresh(), lastValidation }` — the platform administrator's session; `mfaEnrollmentRequired` is set while the server demands enrolment; inside `PlatformAuthProvider`                                                                                                                                                                |
| `usePlatformAuth()`             | `{ login(), mfaChallenge(), logout() }` — platform sign-in, MFA completion and sign-out                                                                                                                                                                                                                                                                                                  |
| `useSessions(client)`           | `{ sessions, status, refresh(), revoke(sessionHash), revokeOthers() }` — the live sessions; `client` is `createSessionsClient()`                                                                                                                                                                                                                                                         |
| `usePendingEmailChange(client)` | `{ pending, status, refresh(), cancel(), resend() }` — the pending address change; call `refresh()` after `requestEmailChange`; `cancel` leaves `pending` `null`, `resend` shows the change as the server now holds it; `client` is `createAccountClient()`                                                                                                                              |

### Account clients

Separate factories, so a frontend that does not use one ships none of it. Each takes the same
configuration as `createAuthClient` (pass the same `authFetch` to share one refresh).

| Factory                    | Calls                                                                                                                                                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createMfaClient()`        | `setup({ password? })`, `verifyEnable(code)`, `disable(code)`, `regenerateRecoveryCodes(code)`                                                                                                                                                                |
| `createSessionsClient()`   | `list()`, `revoke(sessionHash)`, `revokeOthers(refreshToken?)`                                                                                                                                                                                                |
| `createAccountClient()`    | `setPassword({ newPassword, refreshToken? })`, `requestEmailChange({ newEmail, currentPassword? })`, `confirmEmailChange({ token })`, `getPendingEmailChange()`, `cancelEmailChange()`, `resendEmailChange()` → `{ pending }`, `deleteAccount({ password? })` |
| `createInvitationClient()` | `invite({ email, role, tenantName? })`, `revoke({ email })`, `accept({ token, name, password })` → `AuthResult`                                                                                                                                               |

`createAuthClient()` also has `verifyEmail()`, `changePassword()`, `verifyResetOtp()`, `getWsTicket()`,
`updateProfile(name)` and `oauthUrl(provider, { tenantId?, workspaceInvitation? })`, which builds the URL
that starts an OAuth sign-in and makes no request. `updateProfile` sends `PATCH /me` and answers the
updated account, the body `getMe()` answers. It needs `controllers.profile: true`, and the `AuthProvider` user is not
updated by it, so call `getMe()` or the revalidation your host already runs afterwards.

`revoke` takes the **`sessionHash`** of a listed session: the 64-character lowercase-hex handle. The
`id` is for display; passing it, or anything else that is not a `sessionHash`, rejects with a `TypeError`
before any request. The hash is not a credential; it cannot be turned back into the refresh token.

### Next.js Factories

| Factory                        | Type         | Purpose                         |
| ------------------------------ | ------------ | ------------------------------- |
| `createAuthProxy()`            | Proxy config | Auth-aware proxy for `proxy.ts` |
| `createSilentRefreshHandler()` | GET handler  | iframe-based token refresh      |
| `createClientRefreshHandler()` | POST handler | Client-triggered token refresh  |
| `createLogoutHandler()`        | POST handler | Clear tokens and session        |

---

## 🚫 What This Library Does NOT Do

- **It does not store your users.** You implement `IUserRepository` (and the workspace, membership and API-key repositories if you enable those); the library never imports an ORM or a database driver.
- **It does not send email.** You implement `IEmailProvider`; the bundled `DefaultAuthEmailProvider` renders messages and hands them to a transport you supply.
- **It does not take a custom OAuth provider.** Google, through `oauth.google`, is the only one; `OAuthProviderPlugin` is exported as a type and there is no way to register an implementation.
- **It does not delete users on its own.** `IUserRepository.delete` is optional: with it, and `controllers.accountDeletion` on, a signed-in user deletes their own account, and the library removes the memberships, sessions and records it holds first. A back office deletes another account through `AuthAccountAdminService.deleteUser`; the route and who may call it are the host's. The tenant's pending invitation addressed to the account is withdrawn only in a process that mounts `controllers.invitations`. When `IUserRepository.delete` committed and then threw, the call fails with the row gone and the second session revocation does not run. `IUserRepository` also declares the optional `scheduleDeletion`, `cancelScheduledDeletion` and `beginDeletion`, the conditional writes of a deletion that waits out a grace period (`ScheduleUserDeletionParams` with `ScheduleUserDeletionOutcome`, `CancelScheduledDeletionOutcome`, `BeginUserDeletionParams` with `BeginUserDeletionOutcome`). `accountDeletion.graceDays` above `0` needs those three methods, and the module checks for them at boot.
- **It does not mount an admin API for service keys, platform operations or account administration.** `ApiKeyService`, the support-desk operations, `AuthAccountAdminService` and `WorkspaceAdminService` are methods; the routes and who may call them are yours.
- **It does not rate-limit per service key.** Per-address limits on the auth routes are built in; limits on your own routes and on a verified key are yours (`@nestjs/throttler`).
- **It does not authenticate a WebSocket on `@nestjs/platform-ws`.** `WsJwtGuard` reads a Socket.IO `handshake`, which the raw `ws` adapter does not provide.
- **It does not store the event log, authorize its reader or locate an address.** The events go to the store you bind, the route that reads them and its guard are yours, and an address is shown as a network and a handle, never as a place.
- **It does not depend on Passport, a crypto package, or `@bymax-one/nest-core`.** Cryptography is `node:crypto`; guards verify the JWT through `@nestjs/jwt`.

---

## 🤝 Contributing

Contributions are welcome! Please read our contributing guidelines before submitting a pull request.

```bash
# Clone the repository
git clone https://github.com/bymaxone/nest-auth.git
cd nest-auth

# Install dependencies
pnpm install

# Run tests
pnpm test

# Build
pnpm build

# Type check
pnpm typecheck
```

---

## 🔒 Security Policy

If you discover a security vulnerability, please **do not** open a public issue. Instead, email us at **support@bymax.one** with details. We take security seriously and will respond promptly.

---

## 📄 License

[MIT](./LICENSE) © [Bymax One](https://github.com/bymaxone)

---

<p align="center">
  <sub>Built with ❤️ by <a href="https://github.com/bymaxone">Bymax One</a></sub>
</p>
