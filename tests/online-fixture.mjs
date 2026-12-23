import assert from "node:assert/strict";
import { checkout, confirm } from "../src/db/checkout.ts";
import { JobStore } from "../src/db/payment-jobs.ts";
import {
  initialize,
  verifyCharge,
  verifyBase,
  transferData,
} from "../src/db/online-payments.ts";
import { USDC, hook } from "../src/lib/cctp/protocol.ts";
import {
  authenticatedEvent,
  validSignature,
} from "../src/lib/invoice-registry/paystack.ts";
import { createHmac } from "node:crypto";
import { dayOf } from "../src/lib/merchant/report.ts";

export async function onlineFixture(t, pool, run) {
  process.env.PAYSTACK_SECRET_KEY = "sk_test_mock";
  process.env.BETTER_AUTH_URL = "https://example.test";
  process.env.CCTP_ENABLED = "true";
  process.env.ZYRA_TESTNET_REGISTRY_SECRET = "test";
  process.env.ZYRA_TESTNET_REGISTRY_HMAC = "ab".repeat(32);
  process.env.DATABASE_URL = "postgres://localhost:1/unused";
  const refs = [];
  for (const [method, network, amountMinor] of [
    ["mobile_money", undefined, "300"],
    ["card", undefined, "300"],
    ["crypto", "base", "1000000"],
    ["crypto", "stellar", "10000000"],
  ]) {
    const view = await run({
      action: "invoice",
      method,
      network,
      amountMinor,
      items: [],
      title: network ?? method,
    });
    const row = view.invoices.find((i) => i.title === (network ?? method));
    assert.equal(row.checkoutPath, "/checkout/" + row.reference);
    assert.equal((await checkout(row.reference, true, pool)).available, false);
    refs.push(row.reference);
  }
  return async () => {
    const original = globalThis.fetch;
    const [momo, card, base, stellar] = refs;
    const body = '{"event":"charge.success"}';
    const sig = createHmac("sha512", process.env.PAYSTACK_SECRET_KEY)
      .update(body)
      .digest("hex");
    assert(validSignature(body, sig));
    assert(!validSignature(body + " ", sig));
    process.env.PAYSTACK_WEBHOOK_SECRET = "whsec_test";
    const stamp = 1700000000;
    const modern = createHmac("sha512", process.env.PAYSTACK_WEBHOOK_SECRET)
      .update(stamp + "." + body)
      .digest("hex");
    const headers = new Headers({
      "paystack-signature": "t=" + stamp + ",v1=whk_mock:" + modern,
    });
    assert(authenticatedEvent(body, headers, stamp * 1000));
    assert(!authenticatedEvent(body, headers, stamp * 1000 + 301000));
    assert(!authenticatedEvent(body + " ", headers, stamp * 1000));
    delete process.env.PAYSTACK_WEBHOOK_SECRET;
    let expected,
      channel,
      amount,
      domain,
      id,
      starts = 0;
    try {
      globalThis.fetch = async (url, opts) => {
        if (url.endsWith("/initialize")) {
          starts++;
          const p = JSON.parse(opts.body);
          assert.equal(p.reference, expected);
          assert.equal(p.amount, 300);
          assert.equal(p.callback_url, undefined);
          assert.deepEqual(p.channels, [channel]);
          return Response.json({
            status: true,
            data: {
              reference: expected,
              access_code: "mock",
              authorization_url: "https://checkout.paystack.com/mock",
            },
          });
        }
        assert(url.endsWith("/verify/" + expected));
        return Response.json({
          status: true,
          data: {
            reference: expected,
            amount,
            channel,
            domain,
            fees: 15,
            id,
            status: "success",
            currency: "GHS",
          },
        });
      };
      for (const ref of [momo, card]) {
        expected = ref.replace("_", "-");
        channel = ref === momo ? "mobile_money" : "card";
        for (let i = 0; i < 2; i++)
          assert.equal(
            await initialize(ref, "payer@example.test", pool),
            "mock",
          );
        if (ref === momo) {
          // A session opened before popup support stored the hosted URL only.
          await pool.query(
            "update zyra.payment_jobs set payload=$1 where queue='onlineReceipts' and key=$2",
            [{ url: "https://checkout.paystack.com/oldcode" }, ref],
          );
          assert.equal(
            await initialize(ref, "payer@example.test", pool),
            "oldcode",
          );
        }
        amount = 301;
        domain = "test";
        id = 100;
        await assert.rejects(verifyCharge(ref, pool), /mismatch/);
        amount = 300;
        domain = "live";
        await assert.rejects(verifyCharge(ref, pool), /mismatch/);
        domain = "test";
        if (ref === card) {
          await assert.rejects(verifyCharge(ref, pool), /unique/);
          id++;
        }
        assert.deepEqual(
          await Promise.all([verifyCharge(ref, pool), verifyCharge(ref, pool)]),
          [true, true],
        );
      }
      assert.equal(starts, 2);
    } finally {
      globalThis.fetch = original;
    }
    const order = await checkout(base, true, pool);
    const hash = "0x" + "ab".repeat(32),
      from = "0x" + "b1".repeat(20);
    const blockHash = "0x" + "cd".repeat(32);
    let input = "0x00",
      final = false;
    const rpc = async (method, params) =>
      ({
        eth_getTransactionByHash: {
          hash,
          to: USDC,
          chainId: "0x14a34",
          input,
          blockHash,
          from,
        },
        eth_getTransactionReceipt: {
          transactionHash: hash,
          status: "0x1",
          blockNumber: "0x10",
          blockHash,
          logs: [
            {
              address: USDC,
              topics: [
                "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
                ...[from, order.receiver].map(
                  (v) => "0x" + v.slice(2).padStart(64, "0"),
                ),
              ],
              data: "0xf4240",
            },
          ],
        },
        eth_getBlockByNumber: {
          number: final ? "0x12" : "0x09",
          hash: blockHash,
        },
      })[method];
    await assert.rejects(verifyBase(base, hash, pool, rpc), /mismatch/);
    input = transferData(base, order.receiver, order.amount);
    assert.equal(await verifyBase(base, hash, pool, rpc), false);
    assert.equal((await checkout(base, true, pool)).available, false);
    final = true;
    assert.equal(await verifyBase(base, hash, pool, rpc), true);
    const stl = await checkout(stellar, true, pool);
    assert(hook(stl.receiver, stellar).length > 56);
    const store = new JobStore(pool),
      ref = store.collection("cctpTestnet").doc(stellar);
    const mint = "fa".repeat(32);
    const job = {
      id: stellar,
      amount: stl.amount,
      receiver: stl.receiver,
      pending: true,
      hash: "0x" + "12".repeat(32),
    };
    await store.runTransaction(async (tx) =>
      tx.set(ref, { ...job, state: "attesting" }),
    );
    assert.equal((await store.ready(ref.queue))[0].id, stellar);
    await assert.rejects(
      store.runTransaction((tx) =>
        confirm(tx.db, stellar, "cctp:test", mint, 0, job),
      ),
      /Mint mismatch/,
    );
    await store.runTransaction(async (tx) =>
      tx.update(ref, { state: "minting", mint }),
    );
    await assert.rejects(
      store.runTransaction((tx) =>
        confirm(tx.db, stellar, "cctp:test", mint, 0, job),
      ),
      /Inconsistent settlement/,
    );
    assert.equal((await checkout(stellar, false, pool)).paid, false);
    await store.runTransaction(async (tx) => {
      await confirm(tx.db, stellar, "cctp:test", mint, 0, job);
      tx.update(ref, { state: "settled", pending: false });
    });
    assert.equal((await checkout(stellar, false, pool)).paid, true);
    assert.equal((await store.ready(ref.queue)).length, 0);
    assert.equal(
      (await pool.query("select count(*) from zyra.journals")).rows[0].count,
      "5",
    );
    assert.equal(
      (
        await pool.query(
          "select count(*) from zyra.payment_jobs where queue='zyraTestnetInvoiceRegistry' and payload ? 'payment'",
        )
      ).rows[0].count,
      "4",
    );
    const { report } = await run({ action: "close", day: dayOf(Date.now()) });
    assert.equal(report.rows.length, 5);
    assert.equal(report.totals.find((t) => t.currency === "GHS").net, "7.7");
    assert.equal(report.totals.length, 3);
  };
}
