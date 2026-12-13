ALTER TABLE "download_assets" ADD CONSTRAINT "download_assets_org_id_download_id_seq_unique" UNIQUE("org_id","download_id","seq");--> statement-breakpoint
ALTER TABLE "event_assets" ADD CONSTRAINT "event_assets_org_id_event_id_seq_unique" UNIQUE("org_id","event_id","seq");--> statement-breakpoint
ALTER TABLE "modules" ADD CONSTRAINT "modules_org_id_course_id_seq_unique" UNIQUE("org_id","course_id","seq");--> statement-breakpoint
ALTER TABLE "space_links" ADD CONSTRAINT "space_links_org_id_space_id_seq_unique" UNIQUE("org_id","space_id","seq");--> statement-breakpoint
ALTER TABLE "space_topics" ADD CONSTRAINT "space_topics_org_id_space_id_seq_unique" UNIQUE("org_id","space_id","seq");--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_org_id_community_id_seq_unique" UNIQUE("org_id","community_id","seq");