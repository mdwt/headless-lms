CREATE INDEX "ba_account_user_id_idx" ON "ba_account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "ba_invitation_organization_id_idx" ON "ba_invitation" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ba_invitation_email_idx" ON "ba_invitation" USING btree ("email");--> statement-breakpoint
CREATE INDEX "ba_member_organization_id_idx" ON "ba_member" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ba_member_user_id_idx" ON "ba_member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "ba_session_user_id_idx" ON "ba_session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "ba_verification_identifier_idx" ON "ba_verification" USING btree ("identifier");