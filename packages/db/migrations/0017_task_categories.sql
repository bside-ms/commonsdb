-- Tasks and series get n:m categories. Existing ones keep their single
-- category as the first (and only) entry before the old columns go.
CREATE TABLE "task_category" (
	"task_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "task_category_task_id_category_id_pk" PRIMARY KEY("task_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "task_series_category" (
	"series_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "task_series_category_series_id_category_id_pk" PRIMARY KEY("series_id","category_id")
);
--> statement-breakpoint
ALTER TABLE "task" DROP CONSTRAINT "task_category_id_category_id_fk";
--> statement-breakpoint
ALTER TABLE "task_series" DROP CONSTRAINT "task_series_category_id_category_id_fk";
--> statement-breakpoint
DROP INDEX "task_category_idx";--> statement-breakpoint
DROP INDEX "task_series_category_idx";--> statement-breakpoint
ALTER TABLE "task_category" ADD CONSTRAINT "task_category_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_category" ADD CONSTRAINT "task_category_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_series_category" ADD CONSTRAINT "task_series_category_series_id_task_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."task_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_series_category" ADD CONSTRAINT "task_series_category_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_category_category_idx" ON "task_category" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "task_series_category_category_idx" ON "task_series_category" USING btree ("category_id");--> statement-breakpoint
INSERT INTO "task_category" ("task_id", "category_id", "position") SELECT "id", "category_id", 0 FROM "task";--> statement-breakpoint
INSERT INTO "task_series_category" ("series_id", "category_id", "position") SELECT "id", "category_id", 0 FROM "task_series";--> statement-breakpoint
ALTER TABLE "task" DROP COLUMN "category_id";--> statement-breakpoint
ALTER TABLE "task_series" DROP COLUMN "category_id";