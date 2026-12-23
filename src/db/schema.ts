// Phase 2 local schema. No runtime imports or live database configuration.
import { sql, type SQLWrapper } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const z = pgSchema("zyra");
const id = () => uuid("id").defaultRandom().primaryKey();
const time = (name: string) => timestamp(name, { withTimezone: true });
const created = () => time("created_at").defaultNow().notNull();
const label = (name: string) => text(name).notNull();
const metadata = (name: string) =>
  jsonb(name).$type<Record<string, unknown>>().notNull().default({});
// PostgreSQL numeric without a typmod avoids rounding fractional input before validation.
// Pass decimal strings through Drizzle, never JS floating point amounts.
const validUnits = (name: string, value: SQLWrapper, min = 0) =>
  check(
    name,
    sql`${value} >= ${sql.raw(String(min))} and ${value} < 1e78 and ${value} = trunc(${value})`,
  );
const units = (name: string) => numeric(name);
export const environment = z.enum("environment", ["test", "live"]);
export const method = z.enum("payment_method", [
  "cash",
  "manual_mobile_money",
  "mobile_money",
  "card",
  "crypto",
]);
export const paymentState = z.enum("payment_state", [
  "pending",
  "confirmed",
  "failed",
  "review",
  "expired",
  "cancelled",
]);

// Permanent identities survive changes in login provider or wallet.
export const merchants = z.table("merchants", {
  id: id(),
  createdAt: created(),
  contactEmail: text("contact_email"),
  phone: text("phone"),
});
export const identities = z.table(
  "identities",
  {
    provider: label("provider"),
    subject: label("subject"),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    verifiedAt: time("verified_at").notNull(),
    revokedAt: time("revoked_at"),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.subject] }),
    index("merchant_identities").on(t.merchantId),
  ],
);

export const businesses = z.table(
  "businesses",
  {
    id: id(),
    // A null slug is private, never a public company URL.
    slug: text("slug").unique(),
    personal: boolean("personal").default(false).notNull(),
    registrationId: text("registration_id").unique(),
    name: label("name"),
    category: text("category"),
    createdAt: created(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => merchants.id),
    ownerVerifiedAt: time("owner_verified_at").notNull(),
    branding: metadata("branding"),
    settings: metadata("settings"),
  },
  (t) => [
    index("business_owner").on(t.ownerId),
    uniqueIndex("one_personal_scope")
      .on(t.ownerId)
      .where(sql`personal`),
    check(
      "business_kind",
      sql`(personal and slug is null and registration_id is null) or
      (not personal and slug is not null and btrim(slug)<>'')`,
    ),
  ],
);
const business = () =>
  uuid("business_id")
    .notNull()
    .references(() => businesses.id);
// Payment activation is optional. Registration alone never collects tax details.
export const businessProfiles = z.table(
  "business_profiles",
  {
    businessId: business().primaryKey(),
    kind: label("kind"),
    encryptedDetails: label("encrypted_details"),
    tinSuffix: label("tin_suffix"),
    createdAt: created(),
  },
  (t) => [
    check("profile_kind", sql`${t.kind} in ('individual','registered')`),
    check("profile_suffix", sql`${t.tinSuffix} ~ '^[A-Z0-9]{4}$'`),
    check(
      "profile_envelope",
      sql`${t.encryptedDetails} ~ '^v1:[A-Za-z0-9_-]{40,}$'`,
    ),
  ],
);

// Crossmint smart accounts are staging-only. Never use them as classic G-addresses.
export const stagingWallets = z.table(
  "staging_wallets",
  {
    businessId: business(),
    chain: label("chain"),
    address: label("address").unique(),
    createdAt: created(),
  },
  (t) => [
    primaryKey({ columns: [t.businessId, t.chain] }),
    check(
      "staging_wallet_format",
      sql`(${t.chain}='evm' and ${t.address} ~ '^0x[0-9a-f]{40}$') or
    (${t.chain}='stellar' and ${t.address} ~ '^C[A-Z2-7]{55}$')`,
    ),
  ],
);

// Platform identities are independent of merchant memberships.
export const roles = z.table(
  "roles",
  {
    code: label("code").primaryKey(),
    scope: label("scope"),
  },
  () => [check("role_scope", sql`scope in ('platform','business')`)],
);
export const permissions = z.table("permissions", {
  code: label("code").primaryKey(),
});
export const rolePermissions = z.table(
  "role_permissions",
  {
    role: label("role").references(() => roles.code),
    permission: label("permission").references(() => permissions.code),
  },
  (t) => [primaryKey({ columns: [t.role, t.permission] })],
);
const staffRole = () => label("role").references(() => roles.code);
const businessRole = (name: string) =>
  check(name, sql`role in ('staff','admin','viewer','inventory')`);
export const admins = z.table(
  "admin_users",
  {
    id: id(),
    subject: label("auth_subject").unique(),
    role: staffRole(),
    disabledAt: time("disabled_at"),
    createdAt: created(),
  },
  () => [
    check("platform_role", sql`role in ('superadmin','compliance','finance')`),
  ],
);
export const invitations = z.table(
  "staff_invitations",
  {
    id: id(),
    businessId: business(),
    email: label("email"),
    role: staffRole(),
    tokenDigest: label("token_digest").unique(),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => merchants.id),
    expiresAt: time("expires_at").notNull(),
    acceptedAt: time("accepted_at"),
    revokedAt: time("revoked_at"),
    createdAt: created(),
  },
  () => [
    businessRole("invited_role"),
    check(
      "invite_window",
      sql`expires_at > created_at and num_nonnulls(accepted_at,revoked_at)<=1 and (accepted_at is null or accepted_at between created_at and expires_at)`,
    ),
  ],
);
export const restrictions = z.table(
  "merchant_restrictions",
  {
    id: id(),
    businessId: business(),
    scope: label("scope"),
    reason: label("reason"),
    adminId: uuid("admin_id")
      .notNull()
      .references(() => admins.id),
    createdAt: created(),
    liftedAt: time("lifted_at"),
    liftedBy: uuid("lifted_by").references(() => admins.id),
  },
  (t) => [
    check(
      "restriction_scope",
      sql`scope in ('payments','withdrawals','all') and btrim(reason)<>'' and (lifted_at is null)=(lifted_by is null)`,
    ),
    uniqueIndex("active_restriction")
      .on(t.businessId, t.scope)
      .where(sql`lifted_at is null`),
  ],
);

export const staff = z.table(
  "staff",
  {
    businessId: business(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    role: staffRole(),
    createdAt: created(),
    disabledAt: time("disabled_at"),
    suspended: boolean("suspended").notNull().default(false),
  },
  (t) => [
    check("suspension_disables_access", sql`not suspended or disabled_at is not null`),
    primaryKey({ columns: [t.businessId, t.merchantId] }),
    businessRole("staff_roles"),
  ],
);
// A session can yield several decisions, but belongs to one verified principal.
export const kycSessions = z.table(
  "kyc_sessions",
  {
    session: label("didit_session").primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    environment: environment("environment").notNull(),
    workflow: label("workflow"),
    createdAt: created(),
  },
  (t) => [
    unique("kyc_owner_scope").on(
      t.session,
      t.merchantId,
      t.environment,
      t.workflow,
    ),
    check(
      "kyc_session_fields",
      sql`btrim(didit_session)<>'' and btrim(workflow)<>''`,
    ),
  ],
);

export const verifications = z.table(
  "kyc_events",
  {
    id: id(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    environment: environment("environment").notNull(),
    workflow: label("workflow"),
    session: label("didit_session"),
    decision: label("decision"),
    observedAt: time("observed_at").notNull().defaultNow(),
    eventKey: label("event_key").unique(),
  },
  (t) => [
    foreignKey({
      name: "kyc_event_session",
      columns: [t.session, t.merchantId, t.environment, t.workflow],
      foreignColumns: [
        kycSessions.session,
        kycSessions.merchantId,
        kycSessions.environment,
        kycSessions.workflow,
      ],
    }),
    index("kyc_history").on(
      t.merchantId,
      t.environment,
      t.workflow,
      t.observedAt,
    ),
  ],
);

// A book represents one business and one environment. All financial FKs retain book scope.
export const books = z.table(
  "books",
  {
    id: id(),
    businessId: business(),
    environment: environment("environment").notNull(),
  },
  (t) => [unique().on(t.businessId, t.environment)],
);
const book = () =>
  uuid("book_id")
    .notNull()
    .references(() => books.id);
export const assets = z.table(
  "assets",
  {
    bookId: book(),
    code: label("code"),
    decimals: integer("decimals").notNull(),
    network: label("network"),
    token: label("token"),
  },
  (t) => [
    primaryKey({ columns: [t.bookId, t.code] }),
    unique().on(t.bookId, t.network, t.token),
    check("asset_precision", sql`${t.decimals} between 0 and 77`),
  ],
);
const denomination = () => ({ bookId: book(), asset: label("asset") });
type Scope = { bookId: AnyPgColumn; asset: AnyPgColumn };
const currency = (t: Scope) =>
  foreignKey({
    columns: [t.bookId, t.asset],
    foreignColumns: [assets.bookId, assets.code],
  });

export const wallets = z.table(
  "wallets",
  {
    id: id(),
    bookId: book(),
    network: label("network"),
    address: label("address"),
    provider: label("provider"),
    providerId: text("provider_id"),
    custodyRef: text("custody_ref"),
    createdAt: created(),
    retiredAt: time("retired_at"),
  },
  (t) => [
    unique().on(t.bookId, t.network, t.address),
    unique().on(t.bookId, t.id),
  ],
);

const scoped = (
  bookId: AnyPgColumn,
  ref: AnyPgColumn,
  parent: { bookId: AnyPgColumn; id: AnyPgColumn },
) =>
  foreignKey({
    columns: [bookId, ref],
    foreignColumns: [parent.bookId, parent.id],
  });
const inAsset = (
  t: Scope,
  ref: AnyPgColumn,
  parent: Scope & { id: AnyPgColumn },
) =>
  foreignKey({
    columns: [t.bookId, t.asset, ref],
    foreignColumns: [parent.bookId, parent.asset, parent.id],
  });
const named = () => ({
  id: id(),
  bookId: book(),
  name: label("name"),
  createdAt: created(),
  archivedAt: time("archived_at"),
});
export const branches = z.table(
  "branches",
  { ...named(), address: text("address") },
  (t) => [unique().on(t.bookId, t.id), unique().on(t.bookId, t.name)],
);
export const locations = z.table(
  "inventory_locations",
  {
    ...named(),
    branchId: uuid("branch_id").notNull(),
    warehouse: boolean("warehouse").notNull().default(false),
  },
  (t) => [
    scoped(t.bookId, t.branchId, branches),
    unique().on(t.bookId, t.id),
    unique().on(t.branchId, t.name),
  ],
);
export const categories = z.table("product_categories", named(), (t) => [
  unique().on(t.bookId, t.id),
  unique().on(t.bookId, t.name),
]);
export const suppliers = z.table(
  "suppliers",
  { ...named(), phone: text("phone"), email: text("email") },
  (t) => [unique().on(t.bookId, t.id)],
);
export const customers = z.table(
  "customers",
  {
    ...named(),
    phone: text("phone"),
    email: text("email"),
    notes: text("notes"),
  },
  (t) => [
    unique().on(t.bookId, t.id),
    index("customer_phone").on(t.bookId, t.phone),
  ],
);
export const shifts = z.table(
  "cashier_shifts",
  {
    id: id(),
    ...denomination(),
    locationId: uuid("location_id").notNull(),
    cashierId: uuid("cashier_id")
      .notNull()
      .references(() => merchants.id),
    opening: units("opening_cash").notNull(),
    closing: units("closing_cash"),
    openedAt: time("opened_at").defaultNow().notNull(),
    closedAt: time("closed_at"),
  },
  (t) => [
    currency(t),
    scoped(t.bookId, t.locationId, locations),
    unique().on(t.bookId, t.asset, t.locationId, t.id),
    uniqueIndex("one_open_shift")
      .on(t.bookId, t.cashierId, t.asset)
      .where(sql`closed_at is null`),
    validUnits("opening", t.opening),
    validUnits("closing", t.closing),
    check(
      "close_shift",
      sql`(closed_at is null)=(closing_cash is null) and closed_at>=opened_at`,
    ),
  ],
);
export const expenses = z.table(
  "expenses",
  {
    id: id(),
    ...denomination(),
    branchId: uuid("branch_id").notNull(),
    category: label("category"),
    amount: units("amount").notNull(),
    receipt: text("receipt_ref"),
    eventKey: label("event_key"),
    createdAt: created(),
  },
  (t) => [
    currency(t),
    scoped(t.bookId, t.branchId, branches),
    validUnits("expense_amount", t.amount, 1),
    unique().on(t.bookId, t.eventKey),
  ],
);

export const products = z.table(
  "products",
  {
    id: id(),
    ...denomination(),
    sku: text("sku"),
    barcode: text("barcode"),
    categoryId: uuid("category_id"),
    unit: label("unit").default("piece"),
    minimum: numeric("minimum_stock").default("0").notNull(),
    name: label("name"),
    price: units("price").notNull(),
    cost: units("cost"),
    halfPrice: units("half_price"),
    quarterPrice: units("quarter_price"),
    details: metadata("details"),
    archivedAt: time("archived_at"),
  },
  (t) => [
    validUnits("products_price", t.price),
    validUnits("products_cost", t.cost),
    validUnits("products_halfprice", t.halfPrice),
    validUnits("products_quarterprice", t.quarterPrice),
    currency(t),
    unique().on(t.bookId, t.sku),
    unique().on(t.bookId, t.barcode),
    scoped(t.bookId, t.categoryId, categories),
    check("stock_minimum", sql`minimum_stock>=0 and minimum_stock<1e30`),
    unique().on(t.bookId, t.asset, t.id),
  ],
);
// Each variant has its own product row (stock, SKU, barcode and prices).
export const variants = z.table(
  "product_variants",
  {
    ...denomination(),
    product: uuid("product_id").primaryKey(),
    parent: uuid("parent_id").notNull(),
    attributes: metadata("attributes"),
  },
  (t) => [
    inAsset(t, t.product, products),
    inAsset(t, t.parent, products),
    check("distinct_variant", sql`product_id<>parent_id`),
    unique().on(t.parent, t.attributes),
  ],
);
export const purchaseOrders = z.table(
  "purchase_orders",
  {
    id: id(),
    ...denomination(),
    supplierId: uuid("supplier_id").notNull(),
    locationId: uuid("location_id").notNull(),
    reference: label("reference"),
    state: label("state").default("draft"),
    createdAt: created(),
  },
  (t) => [
    currency(t),
    scoped(t.bookId, t.locationId, locations),
    scoped(t.bookId, t.supplierId, suppliers),
    unique().on(t.bookId, t.reference),
    unique().on(t.bookId, t.asset, t.id),
    check(
      "purchase_state",
      sql`state in ('draft','ordered','received','cancelled')`,
    ),
  ],
);
export const purchaseItems = z.table(
  "purchase_items",
  {
    ...denomination(),
    orderId: uuid("order_id").notNull(),
    product: uuid("product_id").notNull(),
    quantity: numeric("quantity").notNull(),
    unitCost: units("unit_cost").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.orderId, t.product] }),
    inAsset(t, t.orderId, purchaseOrders),
    inAsset(t, t.product, products),
    validUnits("purchase_cost", t.unitCost),
    check("purchase_qty", sql`quantity>0 and quantity<1e30`),
  ],
);
const movementFields = () => ({
  id: id(),
  ...denomination(),
  product: uuid("product_id").notNull(),
  locationId: uuid("location_id").notNull(),
  quantity: numeric("quantity").notNull(),
  eventKey: label("event_key"),
  createdAt: created(),
});
export const transfers = z.table(
  "stock_transfers",
  {
    ...movementFields(),
    actor: uuid("actor_id")
      .notNull()
      .references(() => merchants.id),
    destination: uuid("destination_id").notNull(),
  },
  (t) => [
    inAsset(t, t.product, products),
    scoped(t.bookId, t.locationId, locations),
    scoped(t.bookId, t.destination, locations),
    unique().on(t.bookId, t.eventKey),
    check(
      "transfer_qty",
      sql`location_id<>destination_id and quantity>0 and quantity<1e30`,
    ),
  ],
);
export const adjustments = z.table(
  "stock_adjustments",
  {
    ...movementFields(),
    reason: label("reason"),
    actor: uuid("actor_id")
      .notNull()
      .references(() => merchants.id),
  },
  (t) => [
    inAsset(t, t.product, products),
    scoped(t.bookId, t.locationId, locations),
    unique().on(t.bookId, t.eventKey),
    check(
      "adjustment_reason",
      sql`btrim(reason)<>'' and abs(quantity)<1e30 and quantity<>0`,
    ),
  ],
);

export const stock = z.table(
  "stock_movements",
  {
    ...movementFields(),
    reason: label("reason"),
    eventKey: label("event_key"),
    createdAt: created(),
  },
  (t) => [
    foreignKey({
      columns: [t.bookId, t.asset, t.product],
      foreignColumns: [products.bookId, products.asset, products.id],
    }),
    unique().on(t.bookId, t.eventKey),
    scoped(t.bookId, t.locationId, locations),
    index("stock_by_location").on(t.bookId, t.locationId, t.product),
    check(
      "stock_quantity",
      sql`abs(${t.quantity}) < 1e30 and ${t.quantity} <> 0`,
    ),
  ],
);

export const invoices = z.table(
  "invoices",
  {
    id: id(),
    ...denomination(),
    reference: label("reference"),
    title: label("title"),
    method: method("method").notNull(),
    description: text("description"),
    customerId: uuid("customer_id"),
    locationId: uuid("location_id"),
    shiftId: uuid("shift_id"),
    stage: label("stage").default("issued"),
    allowPartial: boolean("allow_partial").notNull().default(false),
    dueDate: date("due_date"),
    terms: text("terms"),
    discount: units("discount").default("0").notNull(),
    tax: units("tax").default("0").notNull(),
    quoteRef: text("quote_ref"),
    customer: metadata("customer"),
    amount: units("amount").notNull(),
    createdAt: created(),
    cancelledAt: time("cancelled_at"),
  },
  (t) => [
    scoped(t.bookId, t.customerId, customers),
    scoped(t.bookId, t.locationId, locations),
    foreignKey({
      columns: [t.bookId, t.asset, t.locationId, t.shiftId],
      foreignColumns: [
        shifts.bookId,
        shifts.asset,
        shifts.locationId,
        shifts.id,
      ],
    }),
    check(
      "invoice_stage",
      sql`stage in ('draft','quotation','issued') and (shift_id is null or location_id is not null)`,
    ),
    validUnits("invoice_discount", t.discount),
    validUnits("invoice_tax", t.tax),
    index("customer_history").on(t.bookId, t.customerId, t.createdAt),
    validUnits("invoices_amount", t.amount, 1),
    currency(t),
    unique().on(t.bookId, t.reference),
    unique().on(t.bookId, t.asset, t.id),
    index("checkout_reference").on(t.reference),
    index("sales_by_date").on(t.bookId, t.createdAt),
  ],
);
const invoice = () => uuid("invoice_id").notNull();
const invoiceFK = (t: Scope & { invoiceId: AnyPgColumn }) =>
  foreignKey({
    columns: [t.bookId, t.asset, t.invoiceId],
    foreignColumns: [invoices.bookId, invoices.asset, invoices.id],
  });
export const lines = z.table(
  "invoice_items",
  {
    ...denomination(),
    invoiceId: invoice(),
    position: integer("position").notNull(),
    product: uuid("product_id"),
    name: label("name"),
    quantity: numeric("quantity").notNull(),
    unitCost: units("unit_cost"),
    unitPrice: units("unit_price"),
    lineTotal: units("line_total").notNull(),
  },
  (t) => [
    validUnits("item_cost", t.unitCost),
    validUnits("item_price", t.unitPrice),
    validUnits("lines_linetotal", t.lineTotal),
    primaryKey({ columns: [t.invoiceId, t.position] }),
    invoiceFK(t),
    foreignKey({
      columns: [t.bookId, t.asset, t.product],
      foreignColumns: [products.bookId, products.asset, products.id],
    }),
    check("item_quantity", sql`${t.quantity} > 0 and ${t.quantity} < 1e30`),
  ],
);
export const links = z.table(
  "payment_links",
  {
    id: label("id").primaryKey(),
    ...denomination(),
    invoiceId: invoice(),
    provider: label("provider"),
    receiver: label("receiver"),
    base: units("base_amount").notNull(),
    memo: text("memo"),
    checkoutPath: text("checkout_path"),
    fee: units("fee_amount"),
    createdAt: created(),
    disabledAt: time("disabled_at"),
  },
  (t) => [
    unique("link_invoice").on(t.id, t.invoiceId, t.provider),
    unique("link_recipient").on(t.id, t.receiver),
    validUnits("links_base", t.base),
    validUnits("links_fee", t.fee),
    invoiceFK(t),
  ],
);
export const payments = z.table(
  "payments",
  {
    id: id(),
    ...denomination(),
    invoiceId: invoice(),
    provider: label("provider"),
    reference: label("provider_reference"),
    tender: method("tender"),
    cashTendered: units("cash_tendered"),
    checkoutRef: text("checkout_payload_ref"),
    providerTx: text("provider_tx"),
    linkId: text("link_id"),
    amount: units("amount").notNull(),
    fee: units("fee"),
    state: paymentState("state").default("pending").notNull(),
    createdAt: created(),
    confirmedAt: time("confirmed_at"),
  },
  (t) => [
    validUnits("payments_amount", t.amount, 1),
    validUnits("payments_fee", t.fee),
    invoiceFK(t),
    unique().on(t.provider, t.reference),
    // Provider includes the environment and account. On-chain event IDs
    // include the operation/log index when a transaction has multiple payments.
    unique("provider_transaction").on(t.provider, t.providerTx),
    check(
      "payment_references",
      sql`btrim(provider)<>'' and btrim(provider_reference)<>'' and (provider_tx is null or btrim(provider_tx)<>'')`,
    ),
    unique("payment_link_scope").on(t.id, t.linkId),
    foreignKey({
      name: "payment_invoice_link",
      columns: [t.linkId, t.invoiceId, t.provider],
      foreignColumns: [links.id, links.invoiceId, links.provider],
    }),
    unique().on(t.bookId, t.asset, t.id),
    index("invoice_payments").on(t.invoiceId, t.state),
    check(
      "cash_change",
      sql`cash_tendered is null or (tender='cash' and tender is not null and cash_tendered>=amount)`,
    ),
    validUnits("cash_tendered", t.cashTendered),
    check(
      "confirmation_time",
      sql`(state = 'confirmed') = (confirmed_at is not null)`,
    ),
    check("fee_limit", sql`fee <= amount`),
    index("confirmed_by_book_time")
      .on(t.bookId, t.confirmedAt)
      .where(sql`state = 'confirmed'`),
    index("payment_history").on(t.bookId, t.createdAt),
  ],
);
export const settlements = z.table(
  "settlements",
  {
    ...denomination(),
    paymentId: uuid("payment_id").primaryKey(),
    state: label("state"),
    linkId: label("link_id"),
    fromChain: label("source_chain"),
    payer: text("payer"),
    receiver: label("receiver"),
    burn: text("burn_hash"),
    mint: text("mint_hash"),
    cursor: metadata("cursor"),
    pending: boolean("pending").notNull(),
    createdAt: created(),
    settledAt: time("settled_at"),
  },
  (t) => [
    foreignKey({
      columns: [t.bookId, t.asset, t.paymentId],
      foreignColumns: [payments.bookId, payments.asset, payments.id],
    }),
    foreignKey({
      name: "settlement_payment_link",
      columns: [t.paymentId, t.linkId],
      foreignColumns: [payments.id, payments.linkId],
    }),
    foreignKey({
      name: "settlement_destination",
      columns: [t.linkId, t.receiver],
      foreignColumns: [links.id, links.receiver],
    }),
    check(
      "mint_evidence",
      sql`(state='settled')=(settled_at is not null) and
    (state<>'settled' or (not pending and nullif(btrim(burn_hash),'') is not null and nullif(btrim(mint_hash),'') is not null))`,
    ),
    unique().on(t.fromChain, t.burn),
    unique().on(t.mint),
    index("pending_jobs").on(t.pending, t.createdAt),
  ],
);
export const registry = z.table(
  "invoice_registry",
  {
    id: label("id").primaryKey(),
    ...denomination(),
    invoiceId: invoice(),
    contract: label("contract"),
    state: label("state"),
    registrationTx: text("registration_tx"),
    paidTx: text("paid_tx"),
    attempts: integer("attempts").notNull().default(0),
    retryAt: time("retry_at"),
    terms: metadata("terms"),
  },
  (t) => [invoiceFK(t)],
);

export const closures = z.table(
  "daily_closures",
  {
    bookId: book(),
    day: date("day").notNull(),
    closedAt: time("closed_at").notNull(),
    paymentCount: integer("payment_count").notNull(),
    snapshot: metadata("snapshot"),
  },
  (t) => [
    primaryKey({ columns: [t.bookId, t.day] }),
    check("closure_count", sql`payment_count>=0`),
  ],
);
export const closedPayments = z.table(
  "closed_payments",
  {
    ...denomination(),
    day: date("day").notNull(),
    paymentId: uuid("payment_id").primaryKey(),
  },
  (t) => [
    index("closed_day_members").on(t.bookId, t.day),
    foreignKey({
      columns: [t.bookId, t.day],
      foreignColumns: [closures.bookId, closures.day],
    }),
    foreignKey({
      columns: [t.bookId, t.asset, t.paymentId],
      foreignColumns: [payments.bookId, payments.asset, payments.id],
    }),
  ],
);
export const events = z.table(
  "provider_events",
  {
    provider: label("provider"),
    eventKey: label("event_key"),
    receivedAt: created(),
    digest: label("digest"),
    processedAt: time("processed_at"),
    subject: label("subject"),
  },
  (t) => [primaryKey({ columns: [t.provider, t.eventKey] })],
);
export const leases = z.table("worker_leases", {
  name: label("name").primaryKey(),
  holder: label("holder"),
  expiresAt: time("expires_at").notNull(),
  cursor: text("cursor"),
});
export const audit = z.table("audit_events", {
  id: id(),
  businessId: business(),
  actor: label("actor"),
  action: label("action"),
  subject: label("subject"),
  createdAt: created(),
}, (t) => [
  index("invoice_authorship").on(t.businessId, t.actor).where(sql`action='sandbox.invoice'`),
]);
export const imports = z.table(
  "import_map",
  {
    path: label("source_path").primaryKey(),
    targetTable: label("target_table"),
    targetKey: label("target_key"),
    digest: label("source_digest"),
    importedAt: created(),
  },
  (t) => [index("import_destination").on(t.targetTable, t.targetKey)],
);
export const beneficiaries = z.table(
  "beneficiaries",
  {
    id: id(),
    bookId: book(),
    rail: label("rail"),
    tokenRef: label("token_ref"),
    createdAt: created(),
  },
  (t) => [unique().on(t.bookId, t.id)],
);
export const requestState = z.enum("request_state", [
  "requested",
  "processing",
  "succeeded",
  "failed",
  "cancelled",
]);

export const refunds = z.table(
  "refunds",
  {
    id: id(),
    ...denomination(),
    paymentId: uuid("payment_id").notNull(),
    amount: units("amount").notNull(),
    state: requestState("state").default("requested").notNull(),
    requestKey: label("request_key"),
    providerRef: text("provider_ref"),
    createdAt: created(),
  },
  (t) => [
    validUnits("refund_amount", t.amount, 1),
    unique().on(t.bookId, t.requestKey),
    unique().on(t.bookId, t.providerRef),
    unique().on(t.bookId, t.asset, t.id),
    check(
      "refund_keys",
      sql`btrim(request_key) <> '' and (state <> 'succeeded' or nullif(btrim(provider_ref),'') is not null)`,
    ),
    index("refund_history").on(t.paymentId),
    foreignKey({
      columns: [t.bookId, t.asset, t.paymentId],
      foreignColumns: [payments.bookId, payments.asset, payments.id],
    }),
  ],
);

export const payouts = z.table(
  "payouts",
  {
    id: id(),
    ...denomination(),
    beneficiary: uuid("beneficiary_id").notNull(),
    amount: units("amount").notNull(),
    state: requestState("state").default("requested").notNull(),
    providerRef: text("provider_ref"),
    requestKey: label("request_key"),
    approvalRef: text("approval_ref"),
    createdAt: created(),
  },
  (t) => [
    validUnits("payouts_amount", t.amount, 1),
    unique().on(t.bookId, t.providerRef),
    check(
      "payout_keys",
      sql`btrim(request_key) <> '' and
      (state not in ('processing','succeeded') or nullif(btrim(approval_ref),'') is not null) and
      (state <> 'succeeded' or nullif(btrim(provider_ref),'') is not null)`,
    ),
    currency(t),
    unique().on(t.bookId, t.requestKey),
    unique().on(t.bookId, t.asset, t.id),
    foreignKey({
      columns: [t.bookId, t.beneficiary],
      foreignColumns: [beneficiaries.bookId, beneficiaries.id],
    }),
  ],
);

// Append-only. See the second migration for deferred validation and the balance view.
export const accountKind = z.enum("account_kind", [
  "asset",
  "liability",
  "equity",
  "income",
  "expense",
]);
export const bucket = z.enum("balance_bucket", [
  "pending",
  "available",
  "reserved",
]);
export const accounts = z.table(
  "ledger_accounts",
  {
    id: id(),
    ...denomination(),
    code: label("code"),
    kind: accountKind("kind").notNull(),
    bucket: bucket("bucket"),
  },
  (t) => [
    currency(t),
    unique().on(t.bookId, t.asset, t.code),
    unique().on(t.bookId, t.asset, t.bucket),
    check("bucket_asset", sql`bucket is null or kind = 'asset'`),
    unique().on(t.bookId, t.asset, t.id),
  ],
);
export const journals = z.table(
  "journals",
  {
    id: id(),
    ...denomination(),
    eventKey: label("event_key"),
    description: label("description"),
    paymentId: uuid("payment_id"),
    payoutId: uuid("payout_id"),
    refundId: uuid("refund_id"),
    reversalOf: uuid("reversal_of"),
    lineCount: integer("line_count").notNull(),
    recordedAt: time("recorded_at").defaultNow().notNull(),
  },
  (t) => [
    currency(t),
    unique().on(t.bookId, t.eventKey),
    unique().on(t.bookId, t.asset, t.id),
    unique().on(t.paymentId),
    unique().on(t.reversalOf),
    unique().on(t.refundId),
    unique().on(t.payoutId),
    foreignKey({
      columns: [t.bookId, t.asset, t.refundId],
      foreignColumns: [refunds.bookId, refunds.asset, refunds.id],
    }),
    foreignKey({
      columns: [t.bookId, t.asset, t.paymentId],
      foreignColumns: [payments.bookId, payments.asset, payments.id],
    }),
    foreignKey({
      columns: [t.bookId, t.asset, t.payoutId],
      foreignColumns: [payouts.bookId, payouts.asset, payouts.id],
    }),
    foreignKey({
      columns: [t.bookId, t.asset, t.reversalOf],
      foreignColumns: [t.bookId, t.asset, t.id],
    }),
    check(
      "journal_shape",
      sql`line_count >= 2 and num_nonnulls(payment_id, payout_id, refund_id, reversal_of) <= 1 and reversal_of is distinct from id and btrim(event_key) <> ''`,
    ),
  ],
);
export const postings = z.table(
  "postings",
  {
    ...denomination(),
    journalId: uuid("journal_id").notNull(),
    accountId: uuid("account_id").notNull(),
    // Debit positive, credit negative. A single net posting per account in a journal.
    delta: units("delta").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.journalId, t.accountId] }),
    foreignKey({
      columns: [t.bookId, t.asset, t.journalId],
      foreignColumns: [journals.bookId, journals.asset, journals.id],
    }),
    foreignKey({
      columns: [t.bookId, t.asset, t.accountId],
      foreignColumns: [accounts.bookId, accounts.asset, accounts.id],
    }),
    index("account_history").on(t.accountId, t.journalId),
    check(
      "signed_units",
      sql`delta <> 0 and abs(delta) < 1e78 and delta = trunc(delta)`,
    ),
  ],
);

// Routing history is distinct from proof of ownership or custody.
export const addresses = z.table(
  "business_addresses",
  {
    id: id(),
    businessId: business(),
    address: label("address"),
    type: label("type"),
    primary: boolean("is_primary").notNull().default(false),
    createdAt: created(),
  },
  (t) => [
    check("address_kind", sql`type in ('physical','blockchain')`),
    uniqueIndex("one_primary_address")
      .on(t.businessId, t.type)
      .where(sql`is_primary`),
  ],
);

export const stellarReceipts = z.table(
  "stellar_receipts",
  {
    ...denomination(),
    reference: label("registry_id"),
    referenceHash: label("reference_hash"),
    paymentReference: text("payment_reference"),
    merchant: label("merchant"),
    payer: label("payer"),
    amount: units("amount").notNull(),
    state: label("state"),
    tx: text("tx_hash"),
    occurredAt: time("occurred_at").notNull(),
  },
  (t) => [
    currency(t),
    primaryKey({ columns: [t.bookId, t.reference] }),
    validUnits("receipt_amount", t.amount, 1),
  ],
);

export const settings = z.table("platform_settings", {
  name: label("name").primaryKey(),
  value: metadata("value"),
});
export const contacts = z.table("contact_interests", {
  id: id(),
  contact: metadata("contact"),
  createdAt: created(),
});

// One signed statement line, optionally matched to one posting in the same book.
export const reconciliation = z.table(
  "reconciliation_items",
  {
    id: id(),
    ...denomination(),
    provider: label("provider"),
    reference: label("statement_line_ref"),
    delta: units("delta").notNull(),
    journalId: uuid("journal_id"),
    accountId: uuid("account_id"),
    occurredAt: time("occurred_at").notNull(),
    createdAt: created(),
  },
  (t) => [
    currency(t),
    unique().on(t.provider, t.reference),
    unique().on(t.journalId, t.accountId),
    check(
      "statement_units",
      sql`delta <> 0 and abs(delta) < 1e78 and delta = trunc(delta)`,
    ),
    check("statement_match", sql`(journal_id is null) = (account_id is null)`),
    foreignKey({
      columns: [t.bookId, t.asset, t.journalId],
      foreignColumns: [journals.bookId, journals.asset, journals.id],
    }),
    foreignKey({
      columns: [t.journalId, t.accountId],
      foreignColumns: [postings.journalId, postings.accountId],
    }),
  ],
);

// A single fulfilment per invoice, even with multiple tenders. A credit sale
// may be fulfilled before collection. Subsequent payments do not consume stock.
export const sales = z.table(
  "sales",
  {
    id: id(),
    ...denomination(),
    invoiceId: invoice().unique(),
    credit: boolean("credit").notNull().default(false),
    createdAt: created(),
  },
  (t) => [
    invoiceFK(t),
    unique().on(t.bookId, t.asset, t.id),
    index("sales_created").on(t.bookId, t.createdAt),
  ],
);
export const returns = z.table(
  "sale_returns",
  {
    id: id(),
    ...denomination(),
    invoiceId: invoice().references(() => sales.invoiceId),
    position: integer("position").notNull(),
    quantity: numeric("quantity").notNull(),
    reason: label("reason"),
    restock: boolean("restock").notNull(),
    eventKey: label("event_key"),
    creditNote: label("credit_note"),
    amount: units("amount").notNull(),
    createdAt: created(),
  },
  (t) => [
    invoiceFK(t),
    foreignKey({
      columns: [t.invoiceId, t.position],
      foreignColumns: [lines.invoiceId, lines.position],
    }),
    unique().on(t.bookId, t.eventKey),
    unique().on(t.bookId, t.creditNote),
    validUnits("credit_amount", t.amount),
    check(
      "return_qty",
      sql`quantity>0 and quantity<1e30 and btrim(reason)<>''`,
    ),
  ],
);
export const reminders = z.table(
  "invoice_reminders",
  {
    id: id(),
    ...denomination(),
    invoiceId: invoice(),
    channel: label("channel"),
    scheduledAt: time("scheduled_at").notNull(),
    sentAt: time("sent_at"),
  },
  (t) => [
    invoiceFK(t),
    unique().on(t.invoiceId, t.channel, t.scheduledAt),
    check("reminder_channel", sql`channel in ('email','whatsapp','sms')`),
  ],
);
export const recurring = z.table(
  "recurring_invoices",
  {
    id: id(),
    ...denomination(),
    invoiceId: invoice().unique(),
    cadence: label("cadence"),
    nextDate: date("next_date").notNull(),
    endsOn: date("ends_on"),
    paused: boolean("paused").default(false).notNull(),
  },
  (t) => [
    invoiceFK(t),
    check(
      "recurring_window",
      sql`cadence in ('weekly','monthly','yearly') and ends_on>=next_date`,
    ),
  ],
);

// Opaque browser tokens stay outside the database. Bind the session to both
// the verified identity and the merchant it resolved to at sign-in.
export const merchantSessions = z.table(
  "merchant_sessions",
  {
    id: id(),
    tokenDigest: label("token_digest").unique(),
    provider: label("provider"),
    subject: label("subject"),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id),
    createdAt: created(),
    expiresAt: time("expires_at").notNull(),
    revokedAt: time("revoked_at"),
  },
  (t) => [
    foreignKey({
      columns: [t.provider, t.subject],
      foreignColumns: [identities.provider, identities.subject],
    }),
    index("merchant_sessions_actor").on(t.merchantId, t.businessId),
    index("merchant_sessions_expiry").on(t.expiresAt),
    check("session_expiry", sql`${t.expiresAt} > ${t.createdAt}`),
    check("session_digest", sql`${t.tokenDigest} ~ '^[a-f0-9]{64}$'`),
  ],
);

// Review projections never participate in ownership, authorization or ledger queries.
export const migrationReview = z.table(
  "migration_review",
  {
    sourcePath: label("source_path").primaryKey(),
    reason: label("reason"),
    readAt: time("read_at").notNull(),
    projection: jsonb("projection").notNull(),
    digest: label("digest"),
  },
  (t) => [check("review_digest", sql`length(${t.digest})=64`)],
);
export const reservedHandles = z.table("reserved_handles", {
  slug: label("slug").primaryKey(),
});

// Durable work only. Balances and confirmed receipts live in the ledger.
export const paymentJobs = z.table(
  "payment_jobs",
  {
    queue: label("queue"),
    key: label("key"),
    version: integer("version").notNull().default(1),
    payload: metadata("payload"),
    due: time("due"),
  },
  (t) => [
    primaryKey({ columns: [t.queue, t.key] }),
    index("payment_jobs_ready").on(t.queue, t.due, t.key),
    index("payment_jobs_cursor")
      .on(t.queue, t.key)
      .where(sql`due is not null`),
  ],
);
