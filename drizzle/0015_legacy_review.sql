CREATE TABLE "zyra"."migration_review" (
	"source_path" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	"projection" jsonb NOT NULL,
	"digest" text NOT NULL,
	CONSTRAINT "review_digest" CHECK (length("zyra"."migration_review"."digest")=64)
);
--> statement-breakpoint
CREATE TABLE "zyra"."reserved_handles" (
	"slug" text PRIMARY KEY NOT NULL
);

--> statement-breakpoint
revoke all on zyra.migration_review, zyra.reserved_handles from public;
--> statement-breakpoint
create trigger immutable before update or delete or truncate on zyra.migration_review
  for each statement execute function zyra.reject_change();
