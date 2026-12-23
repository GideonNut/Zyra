CREATE TABLE "zyra"."kyc_sessions" (
	"didit_session" text PRIMARY KEY NOT NULL,
	"merchant_id" uuid NOT NULL,
	"environment" "zyra"."environment" NOT NULL,
	"workflow" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kyc_owner_scope" UNIQUE("didit_session","merchant_id","environment","workflow"),
	CONSTRAINT "kyc_session_fields" CHECK (btrim(didit_session)<>'' and btrim(workflow)<>'')
);
--> statement-breakpoint
ALTER TABLE "zyra"."businesses" ALTER COLUMN "slug" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."businesses" ADD COLUMN "personal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."daily_closures" ADD COLUMN "payment_count" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."payments" ADD COLUMN "link_id" text;--> statement-breakpoint
ALTER TABLE "zyra"."settlements" ADD COLUMN "link_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."stock_transfers" ADD COLUMN "actor_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."payment_links" ADD CONSTRAINT "link_invoice" UNIQUE("id","invoice_id","provider");--> statement-breakpoint
ALTER TABLE "zyra"."payment_links" ADD CONSTRAINT "link_recipient" UNIQUE("id","receiver");--> statement-breakpoint
ALTER TABLE "zyra"."payments" ADD CONSTRAINT "provider_transaction" UNIQUE("provider","provider_tx");--> statement-breakpoint
ALTER TABLE "zyra"."payments" ADD CONSTRAINT "payment_link_scope" UNIQUE("id","link_id");--> statement-breakpoint
ALTER TABLE "zyra"."kyc_sessions" ADD CONSTRAINT "kyc_sessions_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "zyra"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."payments" ADD CONSTRAINT "payment_invoice_link" FOREIGN KEY ("link_id","invoice_id","provider") REFERENCES "zyra"."payment_links"("id","invoice_id","provider") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."settlements" ADD CONSTRAINT "settlement_payment_link" FOREIGN KEY ("payment_id","link_id") REFERENCES "zyra"."payments"("id","link_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."settlements" ADD CONSTRAINT "settlement_destination" FOREIGN KEY ("link_id","receiver") REFERENCES "zyra"."payment_links"("id","receiver") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stock_transfers" ADD CONSTRAINT "stock_transfers_actor_id_merchants_id_fk" FOREIGN KEY ("actor_id") REFERENCES "zyra"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."kyc_events" ADD CONSTRAINT "kyc_event_session" FOREIGN KEY ("didit_session","merchant_id","environment","workflow") REFERENCES "zyra"."kyc_sessions"("didit_session","merchant_id","environment","workflow") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_personal_scope" ON "zyra"."businesses" USING btree ("owner_id") WHERE personal;--> statement-breakpoint
ALTER TABLE "zyra"."businesses" ADD CONSTRAINT "business_kind" CHECK ((personal and slug is null and registration_id is null) or
      (not personal and slug is not null and btrim(slug)<>''));--> statement-breakpoint
ALTER TABLE "zyra"."daily_closures" ADD CONSTRAINT "closure_count" CHECK (payment_count>=0);--> statement-breakpoint
ALTER TABLE "zyra"."payments" ADD CONSTRAINT "payment_references" CHECK (btrim(provider)<>'' and btrim(provider_reference)<>'' and (provider_tx is null or btrim(provider_tx)<>''));--> statement-breakpoint
ALTER TABLE "zyra"."settlements" ADD CONSTRAINT "mint_evidence" CHECK ((state='settled')=(settled_at is not null) and
    (state<>'settled' or (not pending and nullif(btrim(burn_hash),'') is not null and nullif(btrim(mint_hash),'') is not null)));