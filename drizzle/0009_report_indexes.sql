CREATE INDEX "closed_day_members" ON "zyra"."closed_payments" USING btree ("book_id","day");--> statement-breakpoint
CREATE INDEX "import_destination" ON "zyra"."import_map" USING btree ("target_table","target_key");--> statement-breakpoint
CREATE INDEX "confirmed_by_book_time" ON "zyra"."payments" USING btree ("book_id","confirmed_at") WHERE state = 'confirmed';