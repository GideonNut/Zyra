CREATE SCHEMA "zyra";
--> statement-breakpoint
CREATE TYPE "zyra"."account_kind" AS ENUM('asset', 'liability', 'equity', 'income', 'expense');--> statement-breakpoint
CREATE TYPE "zyra"."environment" AS ENUM('test', 'live');--> statement-breakpoint
CREATE TYPE "zyra"."payment_method" AS ENUM('cash', 'manual_mobile_money', 'mobile_money', 'card', 'crypto');--> statement-breakpoint
CREATE TYPE "zyra"."payment_state" AS ENUM('pending', 'confirmed', 'failed', 'review', 'expired', 'cancelled');--> statement-breakpoint
CREATE TABLE "zyra"."ledger_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"code" text NOT NULL,
	"kind" "zyra"."account_kind" NOT NULL,
	CONSTRAINT "ledger_accounts_book_id_asset_code_unique" UNIQUE("book_id","asset","code"),
	CONSTRAINT "ledger_accounts_book_id_asset_id_unique" UNIQUE("book_id","asset","id")
);
--> statement-breakpoint
CREATE TABLE "zyra"."business_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"address" text NOT NULL,
	"type" text NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "address_kind" CHECK (type in ('physical','blockchain'))
);
--> statement-breakpoint
CREATE TABLE "zyra"."assets" (
	"book_id" uuid NOT NULL,
	"code" text NOT NULL,
	"decimals" integer NOT NULL,
	"network" text NOT NULL,
	"token" text NOT NULL,
	CONSTRAINT "assets_book_id_code_pk" PRIMARY KEY("book_id","code"),
	CONSTRAINT "assets_book_id_network_token_unique" UNIQUE("book_id","network","token"),
	CONSTRAINT "asset_precision" CHECK ("zyra"."assets"."decimals" between 0 and 77)
);
--> statement-breakpoint
CREATE TABLE "zyra"."audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"subject" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zyra"."beneficiaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"rail" text NOT NULL,
	"token_ref" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "beneficiaries_book_id_id_unique" UNIQUE("book_id","id")
);
--> statement-breakpoint
CREATE TABLE "zyra"."books" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"environment" "zyra"."environment" NOT NULL,
	CONSTRAINT "books_business_id_environment_unique" UNIQUE("business_id","environment")
);
--> statement-breakpoint
CREATE TABLE "zyra"."businesses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"registration_id" text,
	"name" text NOT NULL,
	"category" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"owner_id" uuid NOT NULL,
	"owner_verified_at" timestamp with time zone NOT NULL,
	"branding" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "businesses_slug_unique" UNIQUE("slug"),
	CONSTRAINT "businesses_registration_id_unique" UNIQUE("registration_id")
);
--> statement-breakpoint
CREATE TABLE "zyra"."closed_payments" (
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"day" date NOT NULL,
	"payment_id" uuid PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zyra"."daily_closures" (
	"book_id" uuid NOT NULL,
	"day" date NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "daily_closures_book_id_day_pk" PRIMARY KEY("book_id","day")
);
--> statement-breakpoint
CREATE TABLE "zyra"."contact_interests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contact" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zyra"."provider_events" (
	"provider" text NOT NULL,
	"event_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"digest" text NOT NULL,
	"processed_at" timestamp with time zone,
	"subject" text NOT NULL,
	CONSTRAINT "provider_events_provider_event_key_pk" PRIMARY KEY("provider","event_key")
);
--> statement-breakpoint
CREATE TABLE "zyra"."identities" (
	"provider" text NOT NULL,
	"subject" text NOT NULL,
	"merchant_id" uuid NOT NULL,
	"verified_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "identities_provider_subject_pk" PRIMARY KEY("provider","subject")
);
--> statement-breakpoint
CREATE TABLE "zyra"."import_map" (
	"source_path" text PRIMARY KEY NOT NULL,
	"target_table" text NOT NULL,
	"target_key" text NOT NULL,
	"source_digest" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zyra"."invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"reference" text NOT NULL,
	"title" text NOT NULL,
	"method" "zyra"."payment_method" NOT NULL,
	"description" text,
	"customer" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"amount" numeric NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "invoices_book_id_reference_unique" UNIQUE("book_id","reference"),
	CONSTRAINT "invoices_book_id_asset_id_unique" UNIQUE("book_id","asset","id"),
	CONSTRAINT "invoices_amount" CHECK ("zyra"."invoices"."amount" >= 1 and "zyra"."invoices"."amount" < 1e78 and "zyra"."invoices"."amount" = trunc("zyra"."invoices"."amount"))
);
--> statement-breakpoint
CREATE TABLE "zyra"."journals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"event_key" text NOT NULL,
	"description" text NOT NULL,
	"payment_id" uuid,
	"payout_id" uuid,
	"reversal_of" uuid,
	"line_count" integer NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journals_book_id_event_key_unique" UNIQUE("book_id","event_key"),
	CONSTRAINT "journals_book_id_asset_id_unique" UNIQUE("book_id","asset","id"),
	CONSTRAINT "journals_payment_id_unique" UNIQUE("payment_id"),
	CONSTRAINT "journals_reversal_of_unique" UNIQUE("reversal_of"),
	CONSTRAINT "journal_shape" CHECK (line_count >= 2 and num_nonnulls(payment_id, payout_id, reversal_of) <= 1 and reversal_of is distinct from id and btrim(event_key) <> '')
);
--> statement-breakpoint
CREATE TABLE "zyra"."worker_leases" (
	"name" text PRIMARY KEY NOT NULL,
	"holder" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"cursor" text
);
--> statement-breakpoint
CREATE TABLE "zyra"."invoice_items" (
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"product_id" uuid,
	"name" text NOT NULL,
	"quantity" numeric NOT NULL,
	"line_total" numeric NOT NULL,
	CONSTRAINT "invoice_items_invoice_id_position_pk" PRIMARY KEY("invoice_id","position"),
	CONSTRAINT "lines_linetotal" CHECK ("zyra"."invoice_items"."line_total" >= 0 and "zyra"."invoice_items"."line_total" < 1e78 and "zyra"."invoice_items"."line_total" = trunc("zyra"."invoice_items"."line_total")),
	CONSTRAINT "item_quantity" CHECK ("zyra"."invoice_items"."quantity" > 0 and "zyra"."invoice_items"."quantity" < 1e30)
);
--> statement-breakpoint
CREATE TABLE "zyra"."payment_links" (
	"id" text PRIMARY KEY NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"receiver" text NOT NULL,
	"base_amount" numeric NOT NULL,
	"memo" text,
	"checkout_path" text,
	"fee_amount" numeric,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disabled_at" timestamp with time zone,
	CONSTRAINT "links_base" CHECK ("zyra"."payment_links"."base_amount" >= 0 and "zyra"."payment_links"."base_amount" < 1e78 and "zyra"."payment_links"."base_amount" = trunc("zyra"."payment_links"."base_amount")),
	CONSTRAINT "links_fee" CHECK ("zyra"."payment_links"."fee_amount" >= 0 and "zyra"."payment_links"."fee_amount" < 1e78 and "zyra"."payment_links"."fee_amount" = trunc("zyra"."payment_links"."fee_amount"))
);
--> statement-breakpoint
CREATE TABLE "zyra"."merchants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"contact_email" text,
	"phone" text
);
--> statement-breakpoint
CREATE TABLE "zyra"."payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_reference" text NOT NULL,
	"checkout_payload_ref" text,
	"provider_tx" text,
	"amount" numeric NOT NULL,
	"fee" numeric,
	"state" "zyra"."payment_state" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "payments_provider_provider_reference_unique" UNIQUE("provider","provider_reference"),
	CONSTRAINT "payments_book_id_asset_id_unique" UNIQUE("book_id","asset","id"),
	CONSTRAINT "payments_amount" CHECK ("zyra"."payments"."amount" >= 1 and "zyra"."payments"."amount" < 1e78 and "zyra"."payments"."amount" = trunc("zyra"."payments"."amount")),
	CONSTRAINT "payments_fee" CHECK ("zyra"."payments"."fee" >= 0 and "zyra"."payments"."fee" < 1e78 and "zyra"."payments"."fee" = trunc("zyra"."payments"."fee")),
	CONSTRAINT "confirmation_time" CHECK ((state = 'confirmed') = (confirmed_at is not null)),
	CONSTRAINT "fee_limit" CHECK (fee <= amount)
);
--> statement-breakpoint
CREATE TABLE "zyra"."payouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"beneficiary_id" uuid NOT NULL,
	"amount" numeric NOT NULL,
	"state" text NOT NULL,
	"request_key" text NOT NULL,
	"approval_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payouts_book_id_request_key_unique" UNIQUE("book_id","request_key"),
	CONSTRAINT "payouts_book_id_asset_id_unique" UNIQUE("book_id","asset","id"),
	CONSTRAINT "payouts_amount" CHECK ("zyra"."payouts"."amount" >= 1 and "zyra"."payouts"."amount" < 1e78 and "zyra"."payouts"."amount" = trunc("zyra"."payouts"."amount"))
);
--> statement-breakpoint
CREATE TABLE "zyra"."postings" (
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"journal_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"delta" numeric NOT NULL,
	CONSTRAINT "postings_journal_id_account_id_pk" PRIMARY KEY("journal_id","account_id"),
	CONSTRAINT "signed_units" CHECK (delta <> 0 and abs(delta) < 1e78 and delta = trunc(delta))
);
--> statement-breakpoint
CREATE TABLE "zyra"."products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"sku" text,
	"name" text NOT NULL,
	"price" numeric NOT NULL,
	"cost" numeric,
	"half_price" numeric,
	"quarter_price" numeric,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "products_book_id_sku_unique" UNIQUE("book_id","sku"),
	CONSTRAINT "products_book_id_asset_id_unique" UNIQUE("book_id","asset","id"),
	CONSTRAINT "products_price" CHECK ("zyra"."products"."price" >= 0 and "zyra"."products"."price" < 1e78 and "zyra"."products"."price" = trunc("zyra"."products"."price")),
	CONSTRAINT "products_cost" CHECK ("zyra"."products"."cost" >= 0 and "zyra"."products"."cost" < 1e78 and "zyra"."products"."cost" = trunc("zyra"."products"."cost")),
	CONSTRAINT "products_halfprice" CHECK ("zyra"."products"."half_price" >= 0 and "zyra"."products"."half_price" < 1e78 and "zyra"."products"."half_price" = trunc("zyra"."products"."half_price")),
	CONSTRAINT "products_quarterprice" CHECK ("zyra"."products"."quarter_price" >= 0 and "zyra"."products"."quarter_price" < 1e78 and "zyra"."products"."quarter_price" = trunc("zyra"."products"."quarter_price"))
);
--> statement-breakpoint
CREATE TABLE "zyra"."invoice_registry" (
	"id" text PRIMARY KEY NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"contract" text NOT NULL,
	"state" text NOT NULL,
	"registration_tx" text,
	"paid_tx" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"retry_at" timestamp with time zone,
	"terms" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zyra"."platform_settings" (
	"name" text PRIMARY KEY NOT NULL,
	"value" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zyra"."settlements" (
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"payment_id" uuid PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"source_chain" text NOT NULL,
	"payer" text,
	"receiver" text NOT NULL,
	"burn_hash" text,
	"mint_hash" text,
	"cursor" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"pending" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "settlements_source_chain_burn_hash_unique" UNIQUE("source_chain","burn_hash"),
	CONSTRAINT "settlements_mint_hash_unique" UNIQUE("mint_hash")
);
--> statement-breakpoint
CREATE TABLE "zyra"."staff" (
	"business_id" uuid NOT NULL,
	"merchant_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disabled_at" timestamp with time zone,
	CONSTRAINT "staff_business_id_merchant_id_pk" PRIMARY KEY("business_id","merchant_id"),
	CONSTRAINT "staff_roles" CHECK ("zyra"."staff"."role" in ('cashier','manager','viewer'))
);
--> statement-breakpoint
CREATE TABLE "zyra"."stellar_receipts" (
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"registry_id" text NOT NULL,
	"reference_hash" text NOT NULL,
	"payment_reference" text,
	"merchant" text NOT NULL,
	"payer" text NOT NULL,
	"amount" numeric NOT NULL,
	"state" text NOT NULL,
	"tx_hash" text,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "stellar_receipts_book_id_registry_id_pk" PRIMARY KEY("book_id","registry_id"),
	CONSTRAINT "receipt_amount" CHECK ("zyra"."stellar_receipts"."amount" >= 1 and "zyra"."stellar_receipts"."amount" < 1e78 and "zyra"."stellar_receipts"."amount" = trunc("zyra"."stellar_receipts"."amount"))
);
--> statement-breakpoint
CREATE TABLE "zyra"."stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity" numeric NOT NULL,
	"reason" text NOT NULL,
	"event_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_book_id_event_key_unique" UNIQUE("book_id","event_key"),
	CONSTRAINT "stock_quantity" CHECK (abs("zyra"."stock_movements"."quantity") < 1e30 and "zyra"."stock_movements"."quantity" <> 0)
);
--> statement-breakpoint
CREATE TABLE "zyra"."kyc_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"environment" "zyra"."environment" NOT NULL,
	"workflow" text NOT NULL,
	"didit_session" text NOT NULL,
	"decision" text NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"event_key" text NOT NULL,
	CONSTRAINT "kyc_events_event_key_unique" UNIQUE("event_key")
);
--> statement-breakpoint
CREATE TABLE "zyra"."wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"network" text NOT NULL,
	"address" text NOT NULL,
	"provider" text NOT NULL,
	"provider_id" text,
	"custody_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "wallets_book_id_network_address_unique" UNIQUE("book_id","network","address"),
	CONSTRAINT "wallets_book_id_id_unique" UNIQUE("book_id","id")
);
--> statement-breakpoint
ALTER TABLE "zyra"."ledger_accounts" ADD CONSTRAINT "ledger_accounts_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."ledger_accounts" ADD CONSTRAINT "ledger_accounts_book_id_asset_assets_book_id_code_fk" FOREIGN KEY ("book_id","asset") REFERENCES "zyra"."assets"("book_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."business_addresses" ADD CONSTRAINT "business_addresses_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "zyra"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."assets" ADD CONSTRAINT "assets_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."audit_events" ADD CONSTRAINT "audit_events_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "zyra"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."beneficiaries" ADD CONSTRAINT "beneficiaries_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."books" ADD CONSTRAINT "books_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "zyra"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."businesses" ADD CONSTRAINT "businesses_owner_id_merchants_id_fk" FOREIGN KEY ("owner_id") REFERENCES "zyra"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."closed_payments" ADD CONSTRAINT "closed_payments_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."closed_payments" ADD CONSTRAINT "closed_payments_book_id_day_daily_closures_book_id_day_fk" FOREIGN KEY ("book_id","day") REFERENCES "zyra"."daily_closures"("book_id","day") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."closed_payments" ADD CONSTRAINT "closed_payments_book_id_asset_payment_id_payments_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","payment_id") REFERENCES "zyra"."payments"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."daily_closures" ADD CONSTRAINT "daily_closures_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."identities" ADD CONSTRAINT "identities_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "zyra"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD CONSTRAINT "invoices_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD CONSTRAINT "invoices_book_id_asset_assets_book_id_code_fk" FOREIGN KEY ("book_id","asset") REFERENCES "zyra"."assets"("book_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."journals" ADD CONSTRAINT "journals_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."journals" ADD CONSTRAINT "journals_book_id_asset_assets_book_id_code_fk" FOREIGN KEY ("book_id","asset") REFERENCES "zyra"."assets"("book_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."journals" ADD CONSTRAINT "journals_book_id_asset_payment_id_payments_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","payment_id") REFERENCES "zyra"."payments"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."journals" ADD CONSTRAINT "journals_book_id_asset_payout_id_payouts_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","payout_id") REFERENCES "zyra"."payouts"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."journals" ADD CONSTRAINT "journals_book_id_asset_reversal_of_journals_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","reversal_of") REFERENCES "zyra"."journals"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."invoice_items" ADD CONSTRAINT "invoice_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."invoice_items" ADD CONSTRAINT "invoice_items_book_id_asset_invoice_id_invoices_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","invoice_id") REFERENCES "zyra"."invoices"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."invoice_items" ADD CONSTRAINT "invoice_items_book_id_asset_product_id_products_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","product_id") REFERENCES "zyra"."products"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."payment_links" ADD CONSTRAINT "payment_links_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."payment_links" ADD CONSTRAINT "payment_links_book_id_asset_invoice_id_invoices_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","invoice_id") REFERENCES "zyra"."invoices"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."payments" ADD CONSTRAINT "payments_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."payments" ADD CONSTRAINT "payments_book_id_asset_invoice_id_invoices_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","invoice_id") REFERENCES "zyra"."invoices"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."payouts" ADD CONSTRAINT "payouts_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."payouts" ADD CONSTRAINT "payouts_book_id_asset_assets_book_id_code_fk" FOREIGN KEY ("book_id","asset") REFERENCES "zyra"."assets"("book_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."payouts" ADD CONSTRAINT "payouts_book_id_beneficiary_id_beneficiaries_book_id_id_fk" FOREIGN KEY ("book_id","beneficiary_id") REFERENCES "zyra"."beneficiaries"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."postings" ADD CONSTRAINT "postings_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."postings" ADD CONSTRAINT "postings_book_id_asset_journal_id_journals_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","journal_id") REFERENCES "zyra"."journals"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."postings" ADD CONSTRAINT "postings_book_id_asset_account_id_ledger_accounts_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","account_id") REFERENCES "zyra"."ledger_accounts"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."products" ADD CONSTRAINT "products_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."products" ADD CONSTRAINT "products_book_id_asset_assets_book_id_code_fk" FOREIGN KEY ("book_id","asset") REFERENCES "zyra"."assets"("book_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."invoice_registry" ADD CONSTRAINT "invoice_registry_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."invoice_registry" ADD CONSTRAINT "invoice_registry_book_id_asset_invoice_id_invoices_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","invoice_id") REFERENCES "zyra"."invoices"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."settlements" ADD CONSTRAINT "settlements_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."settlements" ADD CONSTRAINT "settlements_book_id_asset_payment_id_payments_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","payment_id") REFERENCES "zyra"."payments"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."staff" ADD CONSTRAINT "staff_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "zyra"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."staff" ADD CONSTRAINT "staff_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "zyra"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stellar_receipts" ADD CONSTRAINT "stellar_receipts_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stellar_receipts" ADD CONSTRAINT "stellar_receipts_book_id_asset_assets_book_id_code_fk" FOREIGN KEY ("book_id","asset") REFERENCES "zyra"."assets"("book_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stock_movements" ADD CONSTRAINT "stock_movements_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stock_movements" ADD CONSTRAINT "stock_movements_book_id_asset_product_id_products_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","product_id") REFERENCES "zyra"."products"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."kyc_events" ADD CONSTRAINT "kyc_events_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "zyra"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."wallets" ADD CONSTRAINT "wallets_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_primary_address" ON "zyra"."business_addresses" USING btree ("business_id","type") WHERE is_primary;--> statement-breakpoint
CREATE INDEX "business_owner" ON "zyra"."businesses" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "merchant_identities" ON "zyra"."identities" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "sales_by_date" ON "zyra"."invoices" USING btree ("book_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "one_confirmed_payment" ON "zyra"."payments" USING btree ("invoice_id") WHERE state = 'confirmed';--> statement-breakpoint
CREATE INDEX "payment_history" ON "zyra"."payments" USING btree ("book_id","created_at");--> statement-breakpoint
CREATE INDEX "account_history" ON "zyra"."postings" USING btree ("account_id","journal_id");--> statement-breakpoint
CREATE INDEX "pending_jobs" ON "zyra"."settlements" USING btree ("pending","created_at");--> statement-breakpoint
CREATE INDEX "kyc_history" ON "zyra"."kyc_events" USING btree ("merchant_id","environment","workflow","observed_at");