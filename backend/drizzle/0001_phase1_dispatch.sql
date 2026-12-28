ALTER TYPE "public"."order_status" ADD VALUE 'READY_FOR_PICKUP' BEFORE 'ON_THE_WAY';--> statement-breakpoint
ALTER TYPE "public"."delivery_status" ADD VALUE 'OFFERED' AFTER 'UNASSIGNED';--> statement-breakpoint
CREATE TYPE "public"."rider_fleet" AS ENUM('PLATFORM', 'RESTAURANT');--> statement-breakpoint
CREATE TYPE "public"."dispatch_offer_status" AS ENUM('OFFERED', 'ACCEPTED', 'REJECTED', 'EXPIRED');--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "offered_rider_id" uuid;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "offer_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "dispatch_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TABLE "rider_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"fleet_type" "rider_fleet" DEFAULT 'PLATFORM' NOT NULL,
	"restaurant_id" text,
	"is_available" boolean DEFAULT false NOT NULL,
	"max_active_orders" integer DEFAULT 2 NOT NULL,
	"last_latitude" double precision,
	"last_longitude" double precision,
	"last_location_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rider_profiles_max_active_range" CHECK ("rider_profiles"."max_active_orders" BETWEEN 1 AND 10)
);
--> statement-breakpoint
CREATE TABLE "dispatch_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"rider_id" uuid NOT NULL,
	"status" "dispatch_offer_status" DEFAULT 'OFFERED' NOT NULL,
	"distance_km" double precision,
	"score" double precision,
	"expires_at" timestamp with time zone NOT NULL,
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_offered_rider_id_users_id_fk" FOREIGN KEY ("offered_rider_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rider_profiles" ADD CONSTRAINT "rider_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rider_profiles" ADD CONSTRAINT "rider_profiles_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD CONSTRAINT "dispatch_offers_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD CONSTRAINT "dispatch_offers_rider_id_users_id_fk" FOREIGN KEY ("rider_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rider_profiles_available_idx" ON "rider_profiles" USING btree ("is_available","fleet_type");--> statement-breakpoint
CREATE INDEX "rider_profiles_restaurant_idx" ON "rider_profiles" USING btree ("restaurant_id");--> statement-breakpoint
CREATE INDEX "dispatch_offers_order_status_idx" ON "dispatch_offers" USING btree ("order_id","status");--> statement-breakpoint
CREATE INDEX "dispatch_offers_rider_status_idx" ON "dispatch_offers" USING btree ("rider_id","status");
--> statement-breakpoint
CREATE TYPE "public"."delivery_mode" AS ENUM('PLATFORM', 'OWN', 'HYBRID');--> statement-breakpoint
ALTER TABLE "restaurants" ADD COLUMN "delivery_mode" "delivery_mode" DEFAULT 'HYBRID' NOT NULL;
