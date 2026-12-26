ALTER TABLE "orders" DROP CONSTRAINT "orders_confirmation_id_order_confirmations_id_fk";
--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_confirmation_id_order_confirmations_id_fk" FOREIGN KEY ("confirmation_id") REFERENCES "public"."order_confirmations"("id") ON DELETE cascade ON UPDATE no action;