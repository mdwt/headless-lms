ALTER TABLE "comment_flags" DROP CONSTRAINT "comment_flags_org_id_comment_id_org_user_id_unique";--> statement-breakpoint
ALTER TABLE "message_flags" DROP CONSTRAINT "message_flags_org_id_message_id_org_user_id_unique";--> statement-breakpoint
ALTER TABLE "post_flags" DROP CONSTRAINT "post_flags_org_id_post_id_org_user_id_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "comment_flags_open_reporter_uq" ON "comment_flags" USING btree ("org_id","comment_id","org_user_id") WHERE "comment_flags"."resolved_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "message_flags_open_reporter_uq" ON "message_flags" USING btree ("org_id","message_id","org_user_id") WHERE "message_flags"."resolved_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "post_flags_open_reporter_uq" ON "post_flags" USING btree ("org_id","post_id","org_user_id") WHERE "post_flags"."resolved_at" is null;