// Only call from an admin-authenticated handler. Keep settlement metadata and
// verification data out of the business directory. Preserve exact pesewas.
export const overviewQuery = `
select b.id,b.slug,b.name,b.created_at as "createdAt",
       (b.owner_verified_at <= now() and not b.settings ? 'ownershipReview') as "ownerVerified",
       case when b.settings->>'ownershipSource'='operator-confirmed' then 'Confirmed during migration' else 'Registered' end as ownership,
       (select count(*)::int from zyra.products p where p.book_id=k.id and p.archived_at is null) as products,
       (select count(*)::int from zyra.invoices i where i.book_id=k.id) as "totalInvoices",
       receipts.paid,receipts.ghs,receipts.last as "lastActivity",
       (select count(*)::int from zyra.staging_wallets where business_id=b.id) as "stagingWallets",
       (select count(*)::int from zyra.wallets where book_id=k.id) as "legacyWallets"
from zyra.businesses b join zyra.books k on k.business_id=b.id and k.environment='test'
cross join lateral (
 select count(distinct invoice_id)::int paid,
 (coalesce(sum(amount),0)/100)::numeric(80,2)::text ghs, max(confirmed_at) last
 from zyra.payments where book_id=k.id and state='confirmed' and asset='GHS'
) receipts
where not b.personal order by b.name,b.id`;
