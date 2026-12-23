import { z } from "zod";
import { connection, target } from "./rehearsal";

const sku = z.string().trim().min(1).max(64);
const minor = z.string().regex(/^[1-9]\d{0,13}$/);
const rate = z.number().int().min(0).max(10000);
const quantity = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,6})?$/)
  .refine((v) => Number(v) > 0);
const title = z.string().trim().min(1).max(160);
export const command = z.discriminatedUnion("action", [
  z
    .strictObject({
      action: z.literal("product"),
      sku,
      name: title,
      category: z.string().trim().max(60).optional(),
      parentSku: sku.optional(),
      variant: z.string().trim().min(1).max(60).optional(),
      opening: z
        .string()
        .regex(/^\d{1,12}$/)
        .optional(),
      minimum: z
        .string()
        .regex(/^\d{1,12}$/)
        .optional(),
      priceMinor: minor,
      costMinor: z.union([z.literal("0"), minor]).optional(),
    })
    .refine(
      (p) => !!p.parentSku === !!p.variant && !(p.parentSku && p.category),
    ),
  z.strictObject({
    action: z.literal("adjust"),
    sku,
    delta: z
      .string()
      .regex(/^-?\d{1,12}(\.\d{1,6})?$/)
      .refine((v) => Number(v) !== 0),
    reason: title,
  }).refine(({delta,reason}) => !delta.startsWith("-") || reason.toLowerCase() !== "restock"),
  z
    .strictObject({
      action: z.literal("invoice"),
      title,
      dueDate: z.iso.date().optional(),
      method: z.enum([
        "cash",
        "manual_mobile_money",
        "mobile_money",
        "card",
        "crypto",
      ]),
      network: z.enum(["stellar", "base"]).optional(),
      amountMinor: minor,
      discountMinor: minor.optional(),
      discountBps: rate.optional(),
      taxBps: rate.optional(),
      allowPartial: z.boolean().optional(),
      items: z.array(z.strictObject({ sku, quantity })).max(100),
    })
    .refine(
      (i) =>
        !(i.discountMinor && i.discountBps !== undefined) &&
        (!i.allowPartial ||
          ["cash", "manual_mobile_money"].includes(i.method)) &&
        (i.method !== "crypto" ||
          !(i.discountMinor || i.discountBps || i.taxBps)),
    )
    .refine((i) =>
      i.method === "crypto"
        ? !!i.network &&
          !i.items.length &&
          (i.network !== "stellar" || i.amountMinor.endsWith("0"))
        : !i.network,
    ),
  z.strictObject({
    action: z.literal("record"),
    invoiceId: z.uuid(),
    amountMinor: minor.optional(),
    expectedMinor: minor.optional(),
  }),
  z.strictObject({ action: z.literal("close"), day: z.iso.date() }),
]);
export const requestBody = z.strictObject({
  slug: z.string().regex(/^[a-z0-9-]{1,64}$/),
  key: z.uuidv4(),
  command,
});
export function writesEnabled() {
  return (
    process.env.NODE_ENV === "development" &&
    !process.env.VERCEL &&
    process.env.ZYRA_REHEARSAL_WRITES === "1"
  );
}

// Installed by migration 0010. Do not perform DDL from a request.
export async function writeCommand(
  owner: string,
  input: z.infer<typeof requestBody>,
) {
  if (!writesEnabled()) throw Error("Sandbox disabled");
  const data = requestBody.parse(input);
  const sql = connection(process.env.ZYRA_REHEARSAL_DATABASE_URL ?? "");
  const results = await sql.transaction(
    [
      sql`select 1/((current_setting('neon.branch_id')=${target} and current_database()='neondb')::int)`,
      sql`select zyra.merchant_write(${owner},${data.slug},${data.key}::uuid,${JSON.stringify(data.command)}::jsonb) as result`,
      sql`set constraints all immediate`,
    ],
    { isolationLevel: "ReadCommitted" },
  );
  return results[1][0].result;
}
