import { StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";
import {
  digest,
  withMerchant,
  AccessError,
} from "../../src/db/merchant-session.ts";
import { shopConfig } from "./runtime.mjs";

// Mounted only with real OTP delivery. The optional staging allowlist can narrow access further.
export function stagingWallets(env, request = fetch) {
  const key = env.CROSSMINT_STAGING_API_KEY;
  const allowed = env.CROSSMINT_TEST_EMAIL?.split(",").map((value) =>
    value.trim().toLowerCase(),
  );
  if (!key) return null;
  return async (business, email, chainType) => {
    if (
      !z.email().safeParse(email).success ||
      (allowed && !allowed.includes(email)) ||
      !["evm", "stellar"].includes(chainType)
    )
      throw new AccessError(403);
    const owner = "email:" + email;
    const response = await request(
      "https://staging.crossmint.com/api/2025-06-09/wallets",
      {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
        headers: {
          "Content-Type": "application/json",
          "X-API-KEY": key,
          "x-idempotency-key": digest("zyra:4e:" + business + ":" + chainType),
        },
        body: JSON.stringify({
          chainType,
          owner,
          config: { recoveryMethods: [{ type: "email", email }] },
        }),
      },
    );
    if (![200, 201].includes(response.status))
      throw Error("Wallet setup unavailable");
    const wallet = await response.json();
    const { config, address } = wallet;
    const matches = (signer) =>
      signer?.type === "email" && signer.email === email;
    if (
      wallet.type !== "smart" ||
      wallet.owner !== owner ||
      wallet.chainType !== chainType ||
      !matches(config?.adminSigner) ||
      !Array.isArray(config.recoveryMethods) ||
      config.recoveryMethods.length !== 1 ||
      !matches(config.recoveryMethods[0]) ||
      (chainType === "stellar"
        ? config.recoveryMethods[0].status !== "active"
        : config.recoveryMethods[0].chains !== undefined &&
          config.recoveryMethods[0].chains?.["base-sepolia"]?.status !==
            "active") ||
      (config.delegatedSigners !== undefined &&
        (!Array.isArray(config.delegatedSigners) ||
          config.delegatedSigners.length)) ||
      typeof address !== "string" ||
      (chainType === "stellar"
        ? !StrKey.isValidContract(address)
        : !/^0x[0-9a-fA-F]{40}$/.test(address) || /^0x0{40}$/.test(address))
    )
      throw Error("Unexpected staging wallet");
    return chainType === "evm" ? address.toLowerCase() : address;
  };
}

export function provisioner(pool, create) {
  shopConfig(pool);
  const pending = new Set();
  return async (token, session, user) => {
    if (!create || !user?.emailVerified || !session) return;
    async function eligible(db, ctx) {
      if (ctx.role !== "owner" || ctx.actor !== ctx.owner)
        throw new AccessError(403);
      const {
        rows: [row],
      } = await db.query(
        `select b.id, e.event_key from zyra.businesses b
        join zyra.business_profiles p on p.business_id=b.id
        join zyra.merchants m on m.id=b.owner_id
        join zyra.identities i on i.merchant_id=m.id and i.provider='better-auth' and i.subject=$2 and i.revoked_at is null
        join lateral (select event_key,decision from zyra.kyc_events where merchant_id=m.id
          and workflow=b.settings->>'kycWorkflow' and environment='test'
          order by observed_at desc,(decision='approved') asc limit 1) e on e.decision='approved'
        where b.id=$1 and m.contact_email=$3 and zyra.unrestricted(b.id,'payments') for share of m`,
        [ctx.business, user.id, user.email],
      );
      return row;
    }
    const initial = await withMerchant(pool, token, session, eligible);
    if (!initial || pending.has(initial.id)) return;
    pending.add(initial.id);
    try {
      for (const chain of ["evm", "stellar"]) {
        const needed = await withMerchant(
          pool,
          token,
          session,
          async (db, ctx) => {
            if ((await eligible(db, ctx))?.event_key !== initial.event_key)
              return false;
            return !(
              await db.query(
                "select 1 from zyra.staging_wallets where business_id=$1 and chain=$2",
                [initial.id, chain],
              )
            ).rowCount;
          },
        );
        if (!needed) continue;
        const address = await create(initial.id, user.email, chain);
        await withMerchant(pool, token, session, async (db, ctx) => {
          if ((await eligible(db, ctx))?.event_key !== initial.event_key)
            throw new AccessError(409);
          await db.query(
            "insert into zyra.staging_wallets(business_id,chain,address) values($1,$2,$3)",
            [initial.id, chain, address],
          );
          await db.query(
            "insert into zyra.audit_events(business_id,actor,action,subject) values($1,$2,$3,$4)",
            [initial.id, ctx.owner, "sandbox.wallet.created", chain],
          );
        });
      }
    } finally {
      pending.delete(initial.id);
    }
  };
}
