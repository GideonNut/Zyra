-- Generated from Better Auth 1.7.31 with auth-models.mjs, applied only during migration.
create table public."zyra_auth_user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" boolean not null, "image" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);
--> statement-breakpoint
create table public."zyra_auth_session" ("id" text not null primary key, "expiresAt" timestamptz not null, "token" text not null unique, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null, "ipAddress" text, "userAgent" text, "userId" text not null references public."zyra_auth_user" ("id") on delete cascade);
--> statement-breakpoint
create table public."zyra_auth_account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references public."zyra_auth_user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, "scope" text, "password" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null);
--> statement-breakpoint
create table public."zyra_auth_verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" timestamptz not null, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);
--> statement-breakpoint
create table public."zyra_auth_rate" ("id" text not null primary key, "key" text not null unique, "count" integer not null, "lastRequest" bigint not null);
--> statement-breakpoint
create index "zyra_auth_session_userId_idx" on public."zyra_auth_session" ("userId");
--> statement-breakpoint
create index "zyra_auth_account_userId_idx" on public."zyra_auth_account" ("userId");
--> statement-breakpoint
create index "zyra_auth_verification_identifier_idx" on public."zyra_auth_verification" ("identifier");
--> statement-breakpoint
revoke all on public.zyra_auth_account, public.zyra_auth_session, public.zyra_auth_user, public.zyra_auth_verification, public.zyra_auth_rate from public;
