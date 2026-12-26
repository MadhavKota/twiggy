CREATE TYPE "public"."chat_role" AS ENUM('user', 'assistant', 'system');--> statement-breakpoint
CREATE TYPE "public"."diet" AS ENUM('veg', 'jain', 'eggetarian', 'nonveg');--> statement-breakpoint
CREATE TYPE "public"."dish_diet_type" AS ENUM('veg', 'egg', 'nonveg');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."spice_level" AS ENUM('mild', 'medium', 'spicy', 'extra_spicy');--> statement-breakpoint
CREATE TABLE "cart_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cart_id" uuid NOT NULL,
	"dish_id" text NOT NULL,
	"quantity" integer NOT NULL,
	"added_by_name" text DEFAULT 'Host' NOT NULL,
	CONSTRAINT "cart_items_quantity_positive" CHECK ("cart_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "carts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"restaurant_id" text,
	"share_token" uuid,
	"share_token_expires_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carts_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "carts_share_token_unique" UNIQUE("share_token")
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"role" "chat_role" NOT NULL,
	"content" text NOT NULL,
	"tool_traces" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dishes" (
	"id" text PRIMARY KEY NOT NULL,
	"restaurant_id" text NOT NULL,
	"name" text NOT NULL,
	"raw_description" text DEFAULT '' NOT NULL,
	"sanitized_description" text DEFAULT '' NOT NULL,
	"injection_detected" boolean DEFAULT false NOT NULL,
	"price" integer NOT NULL,
	"prep_time_mins" integer NOT NULL,
	"diet_type" "dish_diet_type" NOT NULL,
	"is_jain_friendly" boolean DEFAULT false NOT NULL,
	"spice_level" "spice_level" DEFAULT 'medium' NOT NULL,
	"allergens" text[] DEFAULT '{}'::text[] NOT NULL,
	"is_available" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_confirmations" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"cart_snapshot_hash" text NOT NULL,
	"delivery_instructions" text,
	"subtotal" integer NOT NULL,
	"gst_amount" integer NOT NULL,
	"total_amount" integer NOT NULL,
	"requires_high_value_ack" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"restaurant_id" text NOT NULL,
	"restaurant_name" text NOT NULL,
	"delivery_address" text NOT NULL,
	"confirmation_id" text NOT NULL,
	"items_snapshot" jsonb NOT NULL,
	"subtotal" integer NOT NULL,
	"gst_amount" integer NOT NULL,
	"total_amount" integer NOT NULL,
	"eta_mins" integer NOT NULL,
	"status" "order_status" DEFAULT 'PLACED' NOT NULL,
	"delivery_instructions" text,
	"cancellation_reason" text,
	"cancelled_at" timestamp with time zone,
	"placed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_confirmation_id_unique" UNIQUE("confirmation_id")
);
--> statement-breakpoint
CREATE TABLE "restaurants" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"city" text NOT NULL,
	"cuisines" text[] DEFAULT '{}'::text[] NOT NULL,
	"rating" numeric(3, 2) NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"open_hour" integer NOT NULL,
	"close_hour" integer NOT NULL,
	"is_open" boolean DEFAULT true NOT NULL,
	"raw_description" text DEFAULT '' NOT NULL,
	"sanitized_description" text DEFAULT '' NOT NULL,
	"injection_detected" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"name" text NOT NULL,
	"city" text NOT NULL,
	"address_text" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"diet" "diet" DEFAULT 'veg' NOT NULL,
	"allergens" text[] DEFAULT '{}'::text[] NOT NULL,
	"default_budget" integer DEFAULT 500 NOT NULL,
	"is_eval_user" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_confirmations" ADD CONSTRAINT "order_confirmations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_confirmation_id_order_confirmations_id_fk" FOREIGN KEY ("confirmation_id") REFERENCES "public"."order_confirmations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cart_items_cart_dish_author_uidx" ON "cart_items" USING btree ("cart_id","dish_id","added_by_name");--> statement-breakpoint
CREATE INDEX "chat_messages_user_conv_created_idx" ON "chat_messages" USING btree ("user_id","conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "dishes_restaurant_id_idx" ON "dishes" USING btree ("restaurant_id");--> statement-breakpoint
CREATE INDEX "dishes_diet_jain_price_idx" ON "dishes" USING btree ("diet_type","is_jain_friendly","price");--> statement-breakpoint
CREATE INDEX "order_confirmations_user_expires_idx" ON "order_confirmations" USING btree ("user_id","expires_at");--> statement-breakpoint
CREATE INDEX "orders_user_placed_idx" ON "orders" USING btree ("user_id","placed_at");--> statement-breakpoint
CREATE INDEX "restaurants_city_idx" ON "restaurants" USING btree ("city");--> statement-breakpoint
CREATE INDEX "users_city_idx" ON "users" USING btree ("city");