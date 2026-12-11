CREATE TABLE "paychecks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"amount_cents" integer NOT NULL,
	"source" text NOT NULL,
	"is_posted" boolean DEFAULT false NOT NULL,
	CONSTRAINT "paychecks_nonnegative_amount" CHECK ("paychecks"."amount_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "paychecks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "paychecks" ADD CONSTRAINT "paychecks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "paychecks_scheduled_owner_date" ON "paychecks" USING btree ("user_id","date") WHERE "paychecks"."source" = 'scheduled';--> statement-breakpoint
REVOKE ALL ON TABLE public.paychecks FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE TRIGGER capture_financial_record AFTER INSERT OR UPDATE OR DELETE ON public.paychecks
FOR EACH ROW EXECUTE FUNCTION finance_private.capture_financial_record();
