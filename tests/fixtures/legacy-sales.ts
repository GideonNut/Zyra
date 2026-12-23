import { getFirestoreInstance, COLLECTIONS } from "@/lib/firestore";
import { sessionOwner } from "@/lib/merchant/session";
import { dailyReport, dayOf, type Entry, type Report } from "@/lib/merchant/report";
import { getStellarNetwork } from "@/lib/stellar";
import { validSlug } from "@/lib/company-claim";
import { getAddress } from "thirdweb/utils";

export async function POST(request: Request) {
  const fail = (error: string, status = 400) => Response.json({ error }, { status });
  try {
    const { action, slug, day, owner: expected } = await request.json();
    if ((slug != null && !validSlug(slug)) || !["read","close"].includes(action)) return fail("Invalid request");
    const owner = await sessionOwner(request, slug);
    if (!owner || expected !== owner) return fail("Sign in as the owner.", 403);
    const today = dayOf(Date.now());
    if (typeof day !== "string" || !/^20\d\d-\d\d-\d\d$/.test(day) || day > today ||
        !Number.isFinite(Date.parse(day)) || dayOf(day) !== day) return fail("Choose a valid day up to today.");
    // Never wait on a second database inside a Firestore transaction.
    const rehearsal = action === "read" && slug && process.env.ZYRA_REHEARSAL_READS === "1"
      ? await import("@/db/rehearsal") : null;
    const preview = rehearsal ? await rehearsal.compare(slug, { owner }, null, data => data, "receipts") : null;
    const db = getFirestoreInstance();
    const network = getStellarNetwork();
    const reports = db.collection("merchantReports").doc(owner + ":" + (slug || "")).collection("days");
    const result = await db.runTransaction(async tx => {
      const closed = (await tx.get(reports)).docs.map(doc => doc.data() as Report);
      const history = closed.map(r => r.day).sort().reverse();
      const saved = closed.find(r => r.day === day);
      if (saved) return { report: saved, history };
      async function records(name: string, key = "merchantOwner", value = owner) {
        const query = db.collection(name).where(slug ? "companySlug" : key, "==", slug || value);
        const docs = (await tx.get(query)).docs.filter(d => slug || !d.get("companySlug"));
        if (preview && rehearsal && name === COLLECTIONS.COMPANY_INVOICES) {
          const rows = docs.map(d => ({ ...d.data(), id: d.id })) as import("@/lib/company-invoice-storage").CompanyInvoice[];
          try {
            return rehearsal.receipts(slug, rows, preview) as FirebaseFirestore.DocumentData[];
          } catch {
            console.warn("Sales snapshot changed. Using Firestore.");
          }
        }
        return docs.map(d => d.data());
      }
      const receiver = !slug && network === "testnet" ?
        (await tx.get(db.collection("stellarTestnetMerchantWallets").doc(owner + ":"))).get("receiver") : undefined;
      const [fiat, stellar, evm, attempts] = await Promise.all([
        records(slug ? COLLECTIONS.COMPANY_INVOICES : COLLECTIONS.MOBILE_MONEY_INVOICES),
        receiver ? records(COLLECTIONS.STELLAR_PAYMENT_LINKS, "receiver", receiver) : records(COLLECTIONS.STELLAR_PAYMENT_LINKS),
        records(COLLECTIONS.THIRDWEB_PAYMENT_LINKS, "receiver", getAddress(owner)),
        records("paystackAttempts"),
      ]);
      if (!slug && receiver) {
        const ids = new Set(stellar.map(link => link.id));
        stellar.push(...(await records(COLLECTIONS.STELLAR_PAYMENT_LINKS)).filter(link => !ids.has(link.id)));
      }
      if (!slug && getAddress(owner) !== owner) {
        evm.push(...await records(COLLECTIONS.THIRDWEB_PAYMENT_LINKS, "receiver", owner));
      }
      const entries: Entry[] = [];
      const settled = new Set<string>();
      for (const sale of fiat) {
        // Stellar confirmations also write a company invoice. Count the payment link only.
        if (sale.paymentMethod === "crypto" || settled.has(sale.reference)) continue;
        settled.add(sale.reference);
        const manual = sale.paymentMethod === "cash" || sale.metadata?.skip_payment;
        const [whole, fraction = ""] = String(sale.amount).split(".");
        entries.push({ id: sale.reference, status: "paid", time: sale.paid_at || sale.createdAt,
          currency: (sale.domain === "test" ? "Test " : "") + sale.currency, method: sale.paymentMethod, decimals: manual ? fraction.length : 2,
          amount: manual ? whole + fraction : String(sale.amount),
          fee: manual ? "0" : sale.feeMinor ?? null });
      }
      for (const attempt of attempts) {
        if (!settled.has(attempt.id)) entries.push({ id: attempt.id, method: attempt.method,
          time: attempt.time, amount: attempt.amount, currency: (attempt.domain === "test" ? "Test " : "") + attempt.currency,
          decimals: 2, fee: null, status: attempt.status });
      }
      for (const link of [...stellar, ...evm]) {
        const stellarNetwork = link.stellarNetwork || network;
        const test = !link.paymentProvider && stellarNetwork === "testnet";
        const entry: Entry = { id: link.id, time: link.paidAt || link.createdAt, status: link.status,
          currency: (test ? "Test " : "") + link.destinationToken.symbol, method: link.networkName || "Stellar",
          amount: String(link.amount), fee: link.paymentProvider ? null : "0", decimals: link.destinationToken.decimals };
        if (link.status !== "paid" && !link.paymentProvider) {
          const job = (await tx.get(db.collection(stellarNetwork === "public" ? "cctpPublic" : "cctpTestnet").doc(link.id))).data();
          if (job) {
            if (job.created) entry.time = new Date(job.created).toISOString();
            if (job.state === "review") entry.status = "review";
            else if (job.state === "reverted") entry.status = "failed";
            else if (job.pending) entry.status = "pending";
          }
        }
        entries.push(entry);
      }
      const report = dailyReport(day, entries, closed);
      if (action === "close") {
        report.closedAt = new Date().toISOString();
        tx.create(reports.doc(day), report);
        history.push(day);
        history.sort().reverse();
      }
      return { report, history };
    });
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return fail("Unable to reconcile sales. Refresh before trying again.", 503);
  }
}
