CREATE TYPE "zyra"."balance_bucket" AS ENUM('pending', 'available', 'reserved');--> statement-breakpoint
CREATE TYPE "zyra"."request_state" AS ENUM('requested', 'processing', 'succeeded', 'failed', 'cancelled');--> statement-breakpoint
CREATE TABLE "zyra"."reconciliation_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"provider" text NOT NULL,
	"statement_line_ref" text NOT NULL,
	"delta" numeric NOT NULL,
	"journal_id" uuid,
	"account_id" uuid,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reconciliation_items_provider_statement_line_ref_unique" UNIQUE("provider","statement_line_ref"),
	CONSTRAINT "reconciliation_items_journal_id_account_id_unique" UNIQUE("journal_id","account_id"),
	CONSTRAINT "statement_units" CHECK (delta <> 0 and abs(delta) < 1e78 and delta = trunc(delta)),
	CONSTRAINT "statement_match" CHECK ((journal_id is null) = (account_id is null))
);
--> statement-breakpoint
CREATE TABLE "zyra"."refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"payment_id" uuid NOT NULL,
	"amount" numeric NOT NULL,
	"state" "zyra"."request_state" DEFAULT 'requested' NOT NULL,
	"request_key" text NOT NULL,
	"provider_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_book_id_request_key_unique" UNIQUE("book_id","request_key"),
	CONSTRAINT "refunds_book_id_provider_ref_unique" UNIQUE("book_id","provider_ref"),
	CONSTRAINT "refunds_book_id_asset_id_unique" UNIQUE("book_id","asset","id"),
	CONSTRAINT "refund_amount" CHECK ("zyra"."refunds"."amount" >= 1 and "zyra"."refunds"."amount" < 1e78 and "zyra"."refunds"."amount" = trunc("zyra"."refunds"."amount")),
	CONSTRAINT "refund_keys" CHECK (btrim(request_key) <> '' and (state <> 'succeeded' or nullif(btrim(provider_ref),'') is not null))
);
--> statement-breakpoint
ALTER TABLE "zyra"."journals" DROP CONSTRAINT "journal_shape";--> statement-breakpoint
ALTER TABLE "zyra"."payouts" ALTER COLUMN "state" SET DATA TYPE "zyra"."request_state" USING "state"::"zyra"."request_state";--> statement-breakpoint
ALTER TABLE "zyra"."payouts" ALTER COLUMN "state" SET DEFAULT 'requested'::"zyra"."request_state";--> statement-breakpoint
ALTER TABLE "zyra"."ledger_accounts" ADD COLUMN "bucket" "zyra"."balance_bucket";--> statement-breakpoint
ALTER TABLE "zyra"."journals" ADD COLUMN "refund_id" uuid;--> statement-breakpoint
ALTER TABLE "zyra"."payouts" ADD COLUMN "provider_ref" text;--> statement-breakpoint
ALTER TABLE "zyra"."reconciliation_items" ADD CONSTRAINT "reconciliation_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."reconciliation_items" ADD CONSTRAINT "reconciliation_items_book_id_asset_assets_book_id_code_fk" FOREIGN KEY ("book_id","asset") REFERENCES "zyra"."assets"("book_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."reconciliation_items" ADD CONSTRAINT "reconciliation_items_book_id_asset_journal_id_journals_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","journal_id") REFERENCES "zyra"."journals"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."reconciliation_items" ADD CONSTRAINT "reconciliation_items_journal_id_account_id_postings_journal_id_account_id_fk" FOREIGN KEY ("journal_id","account_id") REFERENCES "zyra"."postings"("journal_id","account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."refunds" ADD CONSTRAINT "refunds_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."refunds" ADD CONSTRAINT "refunds_book_id_asset_payment_id_payments_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","payment_id") REFERENCES "zyra"."payments"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "refund_history" ON "zyra"."refunds" USING btree ("payment_id");--> statement-breakpoint
ALTER TABLE "zyra"."journals" ADD CONSTRAINT "journals_book_id_asset_refund_id_refunds_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","refund_id") REFERENCES "zyra"."refunds"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."ledger_accounts" ADD CONSTRAINT "ledger_accounts_book_id_asset_bucket_unique" UNIQUE("book_id","asset","bucket");--> statement-breakpoint
ALTER TABLE "zyra"."journals" ADD CONSTRAINT "journals_refund_id_unique" UNIQUE("refund_id");--> statement-breakpoint
ALTER TABLE "zyra"."journals" ADD CONSTRAINT "journals_payout_id_unique" UNIQUE("payout_id");--> statement-breakpoint
ALTER TABLE "zyra"."payouts" ADD CONSTRAINT "payouts_book_id_provider_ref_unique" UNIQUE("book_id","provider_ref");--> statement-breakpoint
ALTER TABLE "zyra"."ledger_accounts" ADD CONSTRAINT "bucket_asset" CHECK (bucket is null or kind = 'asset');--> statement-breakpoint
ALTER TABLE "zyra"."journals" ADD CONSTRAINT "journal_shape" CHECK (line_count >= 2 and num_nonnulls(payment_id, payout_id, refund_id, reversal_of) <= 1 and reversal_of is distinct from id and btrim(event_key) <> '');--> statement-breakpoint
ALTER TABLE "zyra"."payouts" ADD CONSTRAINT "payout_keys" CHECK (btrim(request_key) <> '' and
      (state not in ('processing','succeeded') or nullif(btrim(approval_ref),'') is not null) and
      (state <> 'succeeded' or nullif(btrim(provider_ref),'') is not null));