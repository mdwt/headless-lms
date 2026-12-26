DELETE FROM "message_attachments" "attached"
USING "messages" "message"
WHERE "message"."org_id" = "attached"."org_id"
	AND "message"."id" = "attached"."message_id"
	AND "message"."deleted_at" IS NOT NULL
	AND NOT EXISTS (
		SELECT 1 FROM "message_flags" "flag"
		WHERE "flag"."org_id" = "attached"."org_id"
			AND "flag"."message_id" = "attached"."message_id"
	);
