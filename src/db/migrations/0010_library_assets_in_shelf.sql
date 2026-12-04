-- OPEND-6234: library files move to Shelf. Versions record their Shelf location instead of referencing
-- an S3 blob, game assets are indexed in place, and each workspace gets one Shelf library project.
ALTER TABLE "asset_versions" DROP CONSTRAINT IF EXISTS "fk_asset_versions_blob";
--> statement-breakpoint
ALTER TABLE "asset_versions" ADD COLUMN "shelf_project_id" text;
--> statement-breakpoint
ALTER TABLE "asset_versions" ADD COLUMN "shelf_path" text;
--> statement-breakpoint
ALTER TABLE "asset_versions" ADD COLUMN "shelf_revision" text;
--> statement-breakpoint
ALTER TABLE "asset_versions" ADD COLUMN "shelf_etag" text;
--> statement-breakpoint
ALTER TABLE "asset_versions" ADD COLUMN "source_game_id" varchar(128);
--> statement-breakpoint
ALTER TABLE "asset_versions" ADD COLUMN "source_game_title" varchar(200);
--> statement-breakpoint
ALTER TABLE "asset_versions" DROP CONSTRAINT IF EXISTS "chk_asset_versions_source";
--> statement-breakpoint
ALTER TABLE "asset_versions" ADD CONSTRAINT "chk_asset_versions_source" CHECK ("asset_versions"."source" IN ('upload', 'generated', 'game'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_asset_versions_shelf" ON "asset_versions" USING btree ("workspace_id","shelf_project_id","shelf_path");
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "library_shelf_project_id" text;
