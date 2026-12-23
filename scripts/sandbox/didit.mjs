import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  AccessError,
  digest,
  withMerchant,
} from "../../src/db/merchant-session.ts";
import { Conflict } from "./onboarding.mjs";
import { shopConfig } from "./runtime.mjs";

function hosted(value) {
  const url = new URL(value);
  if (url.origin !== "https://verify.didit.me" || url.username || url.password)
    throw Error("Unexpected verification host");
  return url.href;
}

// No live mode, identity documents, client-supplied decisions or Firestore imports.
export function diditSandbox(env, origin, request = fetch) {
  if (env.DIDIT_ENVIRONMENT !== "sandbox" || !env.DIDIT_API_KEY)
    throw Error("Didit sandbox credentials required");
  const workflow = z.uuid().parse(env.DIDIT_WORKFLOW_ID);
  async function call(path, body) {
    const response = await request(
      "https://verification.didit.me/v3/session/" + path,
      {
        method: body ? "POST" : "GET",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
          "x-api-key": env.DIDIT_API_KEY,
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      },
    );
    if (!response.ok) throw Error("Didit sandbox unavailable");
    return response.json();
  }
  return {
    workflow,
    async check(owner, previous) {
      const vendor = digest("zyra:4d:sandbox:" + workflow + ":" + owner);
      let created;
      if (!previous) {
        created = await call("", {
          workflow_id: workflow,
          vendor_data: vendor,
          callback: origin + "/",
          callback_method: "both",
          sandbox_scenario: "approve",
        });
        if (created.vendor_data !== vendor || created.workflow_id !== workflow)
          throw Error("Unexpected sandbox session");
      }
      const id = z.uuid().parse(previous ?? created.session_id);
      const data = await call(id + "/decision/");
      if (
        data.session_id !== id ||
        data.vendor_data !== vendor ||
        data.environment !== "sandbox" ||
        data.workflow_id !== workflow ||
        data.session_kind !== "user"
      )
        throw Error("Didit session mismatch");
      const status = String(data.status).toLowerCase().replaceAll("_", " ");
      if (
        status === "approved" &&
        data.id_verifications?.some(
          (item) => item.status?.toLowerCase() === "approved",
        )
      )
        return { id, state: "approved" };
      if (status === "declined") return { id, state: "declined" };
      if (["expired", "kyc expired", "abandoned"].includes(status))
        return { id, state: "expired" };
      const url = ["not started", "in progress", "awaiting user"].includes(
        status,
      )
        ? hosted(created?.url ?? data.session_url)
        : undefined;
      return { id, state: "pending", url };
    },
  };
}

// Never hold SQL locks across Didit's network calls. Recheck the owner, workflow,
// session and last event after I/O, so a stale result cannot replace a newer one.
export function verificationService(pool, provider) {
  shopConfig(pool);
  const starting = new Set();
  async function current(db, ctx) {
    if (ctx.role !== "owner" || ctx.actor !== ctx.owner)
      throw new AccessError(403);
    const {
      rows: [row],
    } = await db.query(
      `select b.settings->>'kycWorkflow' workflow, e.didit_session,e.event_key,e.decision
      from zyra.businesses b join zyra.business_profiles p on p.business_id=b.id left join lateral
        (select didit_session,event_key,decision from zyra.kyc_events
         where merchant_id=$1 and environment='test' and workflow=$2
         order by observed_at desc,(decision='approved') asc limit 1) e on true
      where b.id=$3`,
      [ctx.owner, provider.workflow, ctx.business],
    );
    if (row?.workflow !== provider.workflow) throw new AccessError(403);
    return row;
  }
  return async (token, session, action, prior) => {
    if (!session) throw new AccessError(409);
    const before = await withMerchant(
      pool,
      token,
      session,
      async (db, ctx) => ({
        ...(await current(db, ctx)),
        owner: ctx.owner,
      }),
    );
    const fresh =
      !before.didit_session ||
      ["expired", "declined"].includes(before.decision);
    if (fresh && action !== "startKyc") return {};
    if (action === "startKyc" && prior !== before.didit_session)
      throw new AccessError(409);
    if (starting.has(before.owner))
      throw new Conflict("Verification is updating. Try again.");
    starting.add(before.owner);
    try {
      const result = await provider.check(
        before.owner,
        fresh ? null : before.didit_session,
      );
      await withMerchant(pool, token, session, async (db, ctx) => {
        await db.query("select id from zyra.merchants where id=$1 for update", [
          ctx.owner,
        ]);
        const row = await current(db, ctx);
        if (ctx.owner !== before.owner || row.event_key !== before.event_key)
          throw new AccessError(409);
        if (!fresh && row.decision === result.state) return;
        if (fresh)
          await db.query(
            "insert into zyra.kyc_sessions(didit_session,merchant_id,environment,workflow) values($1,$2,'test',$3)",
            [result.id, ctx.owner, provider.workflow],
          );
        await db.query(
          `insert into zyra.kyc_events(merchant_id,environment,workflow,didit_session,decision,event_key,observed_at)
          values($1,'test',$2,$3,$4,$5,clock_timestamp())`,
          [
            ctx.owner,
            provider.workflow,
            result.id,
            result.state,
            "didit-sandbox:" + randomUUID(),
          ],
        );
        await db.query(
          "insert into zyra.audit_events(business_id,actor,action,subject) values($1,$2,$3,$4)",
          [
            ctx.business,
            "didit-sandbox",
            "sandbox.kyc." + result.state,
            result.id,
          ],
        );
      });
      return result;
    } finally {
      starting.delete(before.owner);
    }
  };
}
