ALTER TABLE "orders" ADD COLUMN "delivery_email_status" text DEFAULT 'not_attempted' NOT NULL;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_email_attempted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_email_accepted_at" timestamp with time zone;
