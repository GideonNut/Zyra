// Only call from an admin-authenticated handler. Keep settlement metadata and
// verification data out of the business directory. Preserve exact pesewas.
export const overviewQuery = `
select b.id,b.slug,b.name,b.category,b.created_at as "createdAt",
       (b.owner_verified_at <= now() and not b.settings ? 'ownershipReview') as "ownerVerified",
       case when b.settings->>'ownershipSource'='operator-confirmed' then 'Confirmed during migration' else 'Registered' end as ownership,
       (select count(*)::int from zyra.products p where p.book_id=k.id and p.archived_at is null) as products,
       (select count(*)::int from zyra.invoices i where i.book_id=k.id) as "totalInvoices",
       receipts.paid,receipts.ghs,receipts.last as "lastActivity",
       (select count(*)::int from zyra.staging_wallets where business_id=b.id) as "stagingWallets",
       (select count(*)::int from zyra.wallets where book_id=k.id) as "legacyWallets"
from zyra.businesses b join zyra.books k on k.business_id=b.id and k.environment='test'
cross join lateral (
 select count(distinct invoice_id) filter(where exists(select from zyra.sales s where s.invoice_id=payments.invoice_id))::int paid,
 (coalesce(sum(amount),0)/100)::numeric(80,2)::text ghs, max(confirmed_at) last
 from zyra.payments where book_id=k.id and state='confirmed' and asset='GHS'
) receipts
where not b.personal order by b.name,b.id`;

import type { PoolClient } from "pg";
import { z } from "zod";

export const directoryAction = z.discriminatedUnion("action", [
  z.strictObject({
    id: z.uuid(),
    action: z.literal("profile"),
    name: z.string().trim().min(2).max(80),
    category: z.string().trim().min(1).max(60),
  }),
  z.strictObject({
    id: z.uuid(),
    action: z.enum(["revokeSessions", "cancelInvites"]),
    confirmSlug: z.string().min(1).max(64),
  }),
]);

// Called inside a transaction after the platform session and deployment are checked.
export async function administer(
  db: PoolClient,
  input: z.infer<typeof directoryAction>,
) {
  const business = await db.query(
    `select b.slug from zyra.businesses b where b.id=$1 and not b.personal
    and exists(select from zyra.books where business_id=b.id and environment='test')
    and not exists(select from zyra.books where business_id=b.id and environment<>'test')
    for update`,
    [input.id],
  );
  if (
    !business.rowCount ||
    (input.action !== "profile" && business.rows[0].slug !== input.confirmSlug)
  )
    return false;
  if (input.action === "profile") {
    await db.query(
      "update zyra.businesses set name=$2,category=$3 where id=$1",
      [input.id, input.name, input.category],
    );
  } else if (input.action === "revokeSessions") {
    await db.query(
      "update zyra.merchant_sessions set revoked_at=now() where business_id=$1 and revoked_at is null",
      [input.id],
    );
  } else {
    await db.query(
      "update zyra.staff_invitations set revoked_at=now() where business_id=$1 and accepted_at is null and revoked_at is null",
      [input.id],
    );
  }
  await db.query(
    "insert into zyra.audit_events(business_id,actor,action,subject) values($1,'superadmin',$2,$1::uuid::text)",
    [input.id, "admin." + input.action],
  );
  return true;
}
