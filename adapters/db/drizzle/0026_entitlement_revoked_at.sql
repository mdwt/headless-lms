SET LOCAL lock_timeout = '10s';--> statement-breakpoint
ALTER TABLE "entitlements" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
UPDATE "entitlements" SET "revoked_at" = "updated_at" WHERE "status" = 'revoked';
