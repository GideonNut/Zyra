CREATE TABLE "zyra"."business_profiles" (
	"business_id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"encrypted_details" text NOT NULL,
	"tin_suffix" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profile_kind" CHECK ("zyra"."business_profiles"."kind" in ('individual','registered')),
	CONSTRAINT "profile_suffix" CHECK ("zyra"."business_profiles"."tin_suffix" ~ '^[A-Z0-9]{4}$'),
	CONSTRAINT "profile_envelope" CHECK ("zyra"."business_profiles"."encrypted_details" ~ '^v1:[A-Za-z0-9_-]{40,}$')
);
--> statement-breakpoint
ALTER TABLE "zyra"."business_profiles" ADD CONSTRAINT "business_profiles_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "zyra"."businesses"("id") ON DELETE no action ON UPDATE no action;