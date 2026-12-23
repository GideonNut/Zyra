CREATE TABLE "zyra"."stock_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"product_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" numeric NOT NULL,
	"event_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text NOT NULL,
	"actor_id" uuid NOT NULL,
	CONSTRAINT "stock_adjustments_book_id_event_key_unique" UNIQUE("book_id","event_key"),
	CONSTRAINT "adjustment_reason" CHECK (btrim(reason)<>'' and abs(quantity)<1e30 and quantity<>0)
);
--> statement-breakpoint
CREATE TABLE "zyra"."admin_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_subject" text NOT NULL,
	"role" text NOT NULL,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_users_auth_subject_unique" UNIQUE("auth_subject"),
	CONSTRAINT "platform_role" CHECK (role in ('superadmin','compliance','finance'))
);
--> statement-breakpoint
CREATE TABLE "zyra"."branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"address" text,
	CONSTRAINT "branches_book_id_id_unique" UNIQUE("book_id","id"),
	CONSTRAINT "branches_book_id_name_unique" UNIQUE("book_id","name")
);
--> statement-breakpoint
CREATE TABLE "zyra"."product_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "product_categories_book_id_id_unique" UNIQUE("book_id","id"),
	CONSTRAINT "product_categories_book_id_name_unique" UNIQUE("book_id","name")
);
--> statement-breakpoint
CREATE TABLE "zyra"."customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"phone" text,
	"email" text,
	"notes" text,
	CONSTRAINT "customers_book_id_id_unique" UNIQUE("book_id","id")
);
--> statement-breakpoint
CREATE TABLE "zyra"."expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"branch_id" uuid NOT NULL,
	"category" text NOT NULL,
	"amount" numeric NOT NULL,
	"receipt_ref" text,
	"event_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expenses_book_id_event_key_unique" UNIQUE("book_id","event_key"),
	CONSTRAINT "expense_amount" CHECK ("zyra"."expenses"."amount" >= 1 and "zyra"."expenses"."amount" < 1e78 and "zyra"."expenses"."amount" = trunc("zyra"."expenses"."amount"))
);
--> statement-breakpoint
CREATE TABLE "zyra"."staff_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"token_digest" text NOT NULL,
	"invited_by" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_invitations_token_digest_unique" UNIQUE("token_digest"),
	CONSTRAINT "invited_role" CHECK (role in ('cashier','manager','viewer','inventory')),
	CONSTRAINT "invite_window" CHECK (expires_at > created_at and num_nonnulls(accepted_at,revoked_at)<=1 and (accepted_at is null or accepted_at between created_at and expires_at))
);
--> statement-breakpoint
CREATE TABLE "zyra"."inventory_locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"branch_id" uuid NOT NULL,
	"warehouse" boolean DEFAULT false NOT NULL,
	CONSTRAINT "inventory_locations_book_id_id_unique" UNIQUE("book_id","id"),
	CONSTRAINT "inventory_locations_branch_id_name_unique" UNIQUE("branch_id","name")
);
--> statement-breakpoint
CREATE TABLE "zyra"."permissions" (
	"code" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zyra"."purchase_items" (
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"order_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity" numeric NOT NULL,
	"unit_cost" numeric NOT NULL,
	CONSTRAINT "purchase_items_order_id_product_id_pk" PRIMARY KEY("order_id","product_id"),
	CONSTRAINT "purchase_cost" CHECK ("zyra"."purchase_items"."unit_cost" >= 0 and "zyra"."purchase_items"."unit_cost" < 1e78 and "zyra"."purchase_items"."unit_cost" = trunc("zyra"."purchase_items"."unit_cost")),
	CONSTRAINT "purchase_qty" CHECK (quantity>0 and quantity<1e30)
);
--> statement-breakpoint
CREATE TABLE "zyra"."purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_orders_book_id_reference_unique" UNIQUE("book_id","reference"),
	CONSTRAINT "purchase_orders_book_id_asset_id_unique" UNIQUE("book_id","asset","id"),
	CONSTRAINT "purchase_state" CHECK (state in ('draft','ordered','received','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "zyra"."recurring_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"cadence" text NOT NULL,
	"next_date" date NOT NULL,
	"ends_on" date,
	"paused" boolean DEFAULT false NOT NULL,
	CONSTRAINT "recurring_invoices_invoice_id_unique" UNIQUE("invoice_id"),
	CONSTRAINT "recurring_window" CHECK (cadence in ('weekly','monthly','yearly') and ends_on>=next_date)
);
--> statement-breakpoint
CREATE TABLE "zyra"."invoice_reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "invoice_reminders_invoice_id_channel_scheduled_at_unique" UNIQUE("invoice_id","channel","scheduled_at"),
	CONSTRAINT "reminder_channel" CHECK (channel in ('email','whatsapp','sms'))
);
--> statement-breakpoint
CREATE TABLE "zyra"."merchant_restrictions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"reason" text NOT NULL,
	"admin_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lifted_at" timestamp with time zone,
	"lifted_by" uuid,
	CONSTRAINT "restriction_scope" CHECK (scope in ('payments','withdrawals','all') and btrim(reason)<>'' and (lifted_at is null)=(lifted_by is null))
);
--> statement-breakpoint
CREATE TABLE "zyra"."sale_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"quantity" numeric NOT NULL,
	"reason" text NOT NULL,
	"restock" boolean NOT NULL,
	"event_key" text NOT NULL,
	"credit_note" text NOT NULL,
	"amount" numeric NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_returns_book_id_event_key_unique" UNIQUE("book_id","event_key"),
	CONSTRAINT "sale_returns_book_id_credit_note_unique" UNIQUE("book_id","credit_note"),
	CONSTRAINT "credit_amount" CHECK ("zyra"."sale_returns"."amount" >= 0 and "zyra"."sale_returns"."amount" < 1e78 and "zyra"."sale_returns"."amount" = trunc("zyra"."sale_returns"."amount")),
	CONSTRAINT "return_qty" CHECK (quantity>0 and quantity<1e30 and btrim(reason)<>'')
);
--> statement-breakpoint
CREATE TABLE "zyra"."role_permissions" (
	"role" text NOT NULL,
	"permission" text NOT NULL,
	CONSTRAINT "role_permissions_role_permission_pk" PRIMARY KEY("role","permission")
);
--> statement-breakpoint
CREATE TABLE "zyra"."roles" (
	"code" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	CONSTRAINT "role_scope" CHECK (scope in ('platform','business'))
);
--> statement-breakpoint
CREATE TABLE "zyra"."sales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"credit" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_invoice_id_unique" UNIQUE("invoice_id"),
	CONSTRAINT "sales_book_id_asset_id_unique" UNIQUE("book_id","asset","id")
);
--> statement-breakpoint
CREATE TABLE "zyra"."cashier_shifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"location_id" uuid NOT NULL,
	"cashier_id" uuid NOT NULL,
	"opening_cash" numeric NOT NULL,
	"closing_cash" numeric,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "cashier_shifts_book_id_asset_location_id_id_unique" UNIQUE("book_id","asset","location_id","id"),
	CONSTRAINT "opening" CHECK ("zyra"."cashier_shifts"."opening_cash" >= 0 and "zyra"."cashier_shifts"."opening_cash" < 1e78 and "zyra"."cashier_shifts"."opening_cash" = trunc("zyra"."cashier_shifts"."opening_cash")),
	CONSTRAINT "closing" CHECK ("zyra"."cashier_shifts"."closing_cash" >= 0 and "zyra"."cashier_shifts"."closing_cash" < 1e78 and "zyra"."cashier_shifts"."closing_cash" = trunc("zyra"."cashier_shifts"."closing_cash")),
	CONSTRAINT "close_shift" CHECK ((closed_at is null)=(closing_cash is null) and closed_at>=opened_at)
);
--> statement-breakpoint
CREATE TABLE "zyra"."suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"phone" text,
	"email" text,
	CONSTRAINT "suppliers_book_id_id_unique" UNIQUE("book_id","id")
);
--> statement-breakpoint
CREATE TABLE "zyra"."stock_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"product_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" numeric NOT NULL,
	"event_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"destination_id" uuid NOT NULL,
	CONSTRAINT "stock_transfers_book_id_event_key_unique" UNIQUE("book_id","event_key"),
	CONSTRAINT "transfer_qty" CHECK (location_id<>destination_id and quantity>0 and quantity<1e30)
);
--> statement-breakpoint
CREATE TABLE "zyra"."product_variants" (
	"book_id" uuid NOT NULL,
	"asset" text NOT NULL,
	"product_id" uuid PRIMARY KEY NOT NULL,
	"parent_id" uuid NOT NULL,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "product_variants_parent_id_attributes_unique" UNIQUE("parent_id","attributes"),
	CONSTRAINT "distinct_variant" CHECK (product_id<>parent_id)
);
--> statement-breakpoint
ALTER TABLE "zyra"."staff" DROP CONSTRAINT "staff_roles";--> statement-breakpoint
DROP INDEX "zyra"."one_confirmed_payment";--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD COLUMN "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD COLUMN "shift_id" uuid;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD COLUMN "stage" text DEFAULT 'issued' NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD COLUMN "allow_partial" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD COLUMN "due_date" date;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD COLUMN "terms" text;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD COLUMN "discount" numeric DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD COLUMN "tax" numeric DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD COLUMN "quote_ref" text;--> statement-breakpoint
ALTER TABLE "zyra"."invoice_items" ADD COLUMN "unit_cost" numeric;--> statement-breakpoint
ALTER TABLE "zyra"."invoice_items" ADD COLUMN "unit_price" numeric;--> statement-breakpoint
ALTER TABLE "zyra"."payments" ADD COLUMN "tender" "zyra"."payment_method";--> statement-breakpoint
ALTER TABLE "zyra"."payments" ADD COLUMN "cash_tendered" numeric;--> statement-breakpoint
ALTER TABLE "zyra"."products" ADD COLUMN "barcode" text;--> statement-breakpoint
ALTER TABLE "zyra"."products" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "zyra"."products" ADD COLUMN "unit" text DEFAULT 'piece' NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."products" ADD COLUMN "minimum_stock" numeric DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."stock_movements" ADD COLUMN "location_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "zyra"."stock_adjustments" ADD CONSTRAINT "stock_adjustments_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stock_adjustments" ADD CONSTRAINT "stock_adjustments_actor_id_merchants_id_fk" FOREIGN KEY ("actor_id") REFERENCES "zyra"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stock_adjustments" ADD CONSTRAINT "stock_adjustments_book_id_asset_product_id_products_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","product_id") REFERENCES "zyra"."products"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stock_adjustments" ADD CONSTRAINT "stock_adjustments_book_id_location_id_inventory_locations_book_id_id_fk" FOREIGN KEY ("book_id","location_id") REFERENCES "zyra"."inventory_locations"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."admin_users" ADD CONSTRAINT "admin_users_role_roles_code_fk" FOREIGN KEY ("role") REFERENCES "zyra"."roles"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."branches" ADD CONSTRAINT "branches_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."product_categories" ADD CONSTRAINT "product_categories_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."customers" ADD CONSTRAINT "customers_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."expenses" ADD CONSTRAINT "expenses_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."expenses" ADD CONSTRAINT "expenses_book_id_asset_assets_book_id_code_fk" FOREIGN KEY ("book_id","asset") REFERENCES "zyra"."assets"("book_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."expenses" ADD CONSTRAINT "expenses_book_id_branch_id_branches_book_id_id_fk" FOREIGN KEY ("book_id","branch_id") REFERENCES "zyra"."branches"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."staff_invitations" ADD CONSTRAINT "staff_invitations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "zyra"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."staff_invitations" ADD CONSTRAINT "staff_invitations_role_roles_code_fk" FOREIGN KEY ("role") REFERENCES "zyra"."roles"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."staff_invitations" ADD CONSTRAINT "staff_invitations_invited_by_merchants_id_fk" FOREIGN KEY ("invited_by") REFERENCES "zyra"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."inventory_locations" ADD CONSTRAINT "inventory_locations_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."inventory_locations" ADD CONSTRAINT "inventory_locations_book_id_branch_id_branches_book_id_id_fk" FOREIGN KEY ("book_id","branch_id") REFERENCES "zyra"."branches"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."purchase_items" ADD CONSTRAINT "purchase_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."purchase_items" ADD CONSTRAINT "purchase_items_book_id_asset_order_id_purchase_orders_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","order_id") REFERENCES "zyra"."purchase_orders"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."purchase_items" ADD CONSTRAINT "purchase_items_book_id_asset_product_id_products_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","product_id") REFERENCES "zyra"."products"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."purchase_orders" ADD CONSTRAINT "purchase_orders_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."purchase_orders" ADD CONSTRAINT "purchase_orders_book_id_asset_assets_book_id_code_fk" FOREIGN KEY ("book_id","asset") REFERENCES "zyra"."assets"("book_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."purchase_orders" ADD CONSTRAINT "purchase_orders_book_id_location_id_inventory_locations_book_id_id_fk" FOREIGN KEY ("book_id","location_id") REFERENCES "zyra"."inventory_locations"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."purchase_orders" ADD CONSTRAINT "purchase_orders_book_id_supplier_id_suppliers_book_id_id_fk" FOREIGN KEY ("book_id","supplier_id") REFERENCES "zyra"."suppliers"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."recurring_invoices" ADD CONSTRAINT "recurring_invoices_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."recurring_invoices" ADD CONSTRAINT "recurring_invoices_book_id_asset_invoice_id_invoices_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","invoice_id") REFERENCES "zyra"."invoices"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."invoice_reminders" ADD CONSTRAINT "invoice_reminders_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."invoice_reminders" ADD CONSTRAINT "invoice_reminders_book_id_asset_invoice_id_invoices_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","invoice_id") REFERENCES "zyra"."invoices"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."merchant_restrictions" ADD CONSTRAINT "merchant_restrictions_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "zyra"."businesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."merchant_restrictions" ADD CONSTRAINT "merchant_restrictions_admin_id_admin_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "zyra"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."merchant_restrictions" ADD CONSTRAINT "merchant_restrictions_lifted_by_admin_users_id_fk" FOREIGN KEY ("lifted_by") REFERENCES "zyra"."admin_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."sale_returns" ADD CONSTRAINT "sale_returns_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."sale_returns" ADD CONSTRAINT "sale_returns_invoice_id_sales_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "zyra"."sales"("invoice_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."sale_returns" ADD CONSTRAINT "sale_returns_book_id_asset_invoice_id_invoices_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","invoice_id") REFERENCES "zyra"."invoices"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."sale_returns" ADD CONSTRAINT "sale_returns_invoice_id_position_invoice_items_invoice_id_position_fk" FOREIGN KEY ("invoice_id","position") REFERENCES "zyra"."invoice_items"("invoice_id","position") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."role_permissions" ADD CONSTRAINT "role_permissions_role_roles_code_fk" FOREIGN KEY ("role") REFERENCES "zyra"."roles"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."role_permissions" ADD CONSTRAINT "role_permissions_permission_permissions_code_fk" FOREIGN KEY ("permission") REFERENCES "zyra"."permissions"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."sales" ADD CONSTRAINT "sales_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."sales" ADD CONSTRAINT "sales_book_id_asset_invoice_id_invoices_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","invoice_id") REFERENCES "zyra"."invoices"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."cashier_shifts" ADD CONSTRAINT "cashier_shifts_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."cashier_shifts" ADD CONSTRAINT "cashier_shifts_cashier_id_merchants_id_fk" FOREIGN KEY ("cashier_id") REFERENCES "zyra"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."cashier_shifts" ADD CONSTRAINT "cashier_shifts_book_id_asset_assets_book_id_code_fk" FOREIGN KEY ("book_id","asset") REFERENCES "zyra"."assets"("book_id","code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."cashier_shifts" ADD CONSTRAINT "cashier_shifts_book_id_location_id_inventory_locations_book_id_id_fk" FOREIGN KEY ("book_id","location_id") REFERENCES "zyra"."inventory_locations"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."suppliers" ADD CONSTRAINT "suppliers_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stock_transfers" ADD CONSTRAINT "stock_transfers_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stock_transfers" ADD CONSTRAINT "stock_transfers_book_id_asset_product_id_products_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","product_id") REFERENCES "zyra"."products"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stock_transfers" ADD CONSTRAINT "stock_transfers_book_id_location_id_inventory_locations_book_id_id_fk" FOREIGN KEY ("book_id","location_id") REFERENCES "zyra"."inventory_locations"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stock_transfers" ADD CONSTRAINT "stock_transfers_book_id_destination_id_inventory_locations_book_id_id_fk" FOREIGN KEY ("book_id","destination_id") REFERENCES "zyra"."inventory_locations"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."product_variants" ADD CONSTRAINT "product_variants_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "zyra"."books"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."product_variants" ADD CONSTRAINT "product_variants_book_id_asset_product_id_products_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","product_id") REFERENCES "zyra"."products"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."product_variants" ADD CONSTRAINT "product_variants_book_id_asset_parent_id_products_book_id_asset_id_fk" FOREIGN KEY ("book_id","asset","parent_id") REFERENCES "zyra"."products"("book_id","asset","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_phone" ON "zyra"."customers" USING btree ("book_id","phone");--> statement-breakpoint
CREATE UNIQUE INDEX "active_restriction" ON "zyra"."merchant_restrictions" USING btree ("business_id","scope") WHERE lifted_at is null;--> statement-breakpoint
CREATE INDEX "sales_created" ON "zyra"."sales" USING btree ("book_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "one_open_shift" ON "zyra"."cashier_shifts" USING btree ("book_id","cashier_id","asset") WHERE closed_at is null;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD CONSTRAINT "invoices_book_id_customer_id_customers_book_id_id_fk" FOREIGN KEY ("book_id","customer_id") REFERENCES "zyra"."customers"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD CONSTRAINT "invoices_book_id_location_id_inventory_locations_book_id_id_fk" FOREIGN KEY ("book_id","location_id") REFERENCES "zyra"."inventory_locations"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD CONSTRAINT "invoices_book_id_asset_location_id_shift_id_cashier_shifts_book_id_asset_location_id_id_fk" FOREIGN KEY ("book_id","asset","location_id","shift_id") REFERENCES "zyra"."cashier_shifts"("book_id","asset","location_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."products" ADD CONSTRAINT "products_book_id_category_id_product_categories_book_id_id_fk" FOREIGN KEY ("book_id","category_id") REFERENCES "zyra"."product_categories"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
INSERT INTO zyra.roles VALUES ('owner','business'),('cashier','business'),('manager','business'),
 ('viewer','business'),('inventory','business'),('superadmin','platform'),('compliance','platform'),('finance','platform');
--> statement-breakpoint
ALTER TABLE "zyra"."staff" ADD CONSTRAINT "staff_role_roles_code_fk" FOREIGN KEY ("role") REFERENCES "zyra"."roles"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zyra"."stock_movements" ADD CONSTRAINT "stock_movements_book_id_location_id_inventory_locations_book_id_id_fk" FOREIGN KEY ("book_id","location_id") REFERENCES "zyra"."inventory_locations"("book_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_history" ON "zyra"."invoices" USING btree ("book_id","customer_id","created_at");--> statement-breakpoint
CREATE INDEX "invoice_payments" ON "zyra"."payments" USING btree ("invoice_id","state");--> statement-breakpoint
CREATE INDEX "stock_by_location" ON "zyra"."stock_movements" USING btree ("book_id","location_id","product_id");--> statement-breakpoint
ALTER TABLE "zyra"."products" ADD CONSTRAINT "products_book_id_barcode_unique" UNIQUE("book_id","barcode");--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD CONSTRAINT "invoice_stage" CHECK (stage in ('draft','quotation','issued') and (shift_id is null or location_id is not null));--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD CONSTRAINT "invoice_discount" CHECK ("zyra"."invoices"."discount" >= 0 and "zyra"."invoices"."discount" < 1e78 and "zyra"."invoices"."discount" = trunc("zyra"."invoices"."discount"));--> statement-breakpoint
ALTER TABLE "zyra"."invoices" ADD CONSTRAINT "invoice_tax" CHECK ("zyra"."invoices"."tax" >= 0 and "zyra"."invoices"."tax" < 1e78 and "zyra"."invoices"."tax" = trunc("zyra"."invoices"."tax"));--> statement-breakpoint
ALTER TABLE "zyra"."invoice_items" ADD CONSTRAINT "item_cost" CHECK ("zyra"."invoice_items"."unit_cost" >= 0 and "zyra"."invoice_items"."unit_cost" < 1e78 and "zyra"."invoice_items"."unit_cost" = trunc("zyra"."invoice_items"."unit_cost"));--> statement-breakpoint
ALTER TABLE "zyra"."invoice_items" ADD CONSTRAINT "item_price" CHECK ("zyra"."invoice_items"."unit_price" >= 0 and "zyra"."invoice_items"."unit_price" < 1e78 and "zyra"."invoice_items"."unit_price" = trunc("zyra"."invoice_items"."unit_price"));--> statement-breakpoint
ALTER TABLE "zyra"."payments" ADD CONSTRAINT "cash_change" CHECK (cash_tendered is null or (tender='cash' and tender is not null and cash_tendered>=amount));--> statement-breakpoint
ALTER TABLE "zyra"."payments" ADD CONSTRAINT "cash_tendered" CHECK ("zyra"."payments"."cash_tendered" >= 0 and "zyra"."payments"."cash_tendered" < 1e78 and "zyra"."payments"."cash_tendered" = trunc("zyra"."payments"."cash_tendered"));--> statement-breakpoint
ALTER TABLE "zyra"."products" ADD CONSTRAINT "stock_minimum" CHECK (minimum_stock>=0 and minimum_stock<1e30);--> statement-breakpoint
ALTER TABLE "zyra"."staff" ADD CONSTRAINT "staff_roles" CHECK (role in ('cashier','manager','viewer','inventory'));