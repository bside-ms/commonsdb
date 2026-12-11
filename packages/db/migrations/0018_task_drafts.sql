ALTER TABLE "task" ADD COLUMN "published_at" timestamp with time zone DEFAULT now();--> statement-breakpoint
UPDATE "task" SET "published_at" = "created_at";
