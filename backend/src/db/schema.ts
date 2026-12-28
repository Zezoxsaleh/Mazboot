import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';

/**
 * Money is always integer minor units (piastres; 100 = 1 EGP).
 * Order line items snapshot name/price at checkout; totals are computed
 * server-side, never trusted from the client.
 */

export const roleEnum = pgEnum('role', ['CUSTOMER', 'OWNER', 'RIDER', 'ADMIN']);
export const accountStatusEnum = pgEnum('account_status', [
  'ACTIVE',
  'PENDING_APPROVAL',
  'SUSPENDED',
]);
export const restaurantStatusEnum = pgEnum('restaurant_status', [
  'PENDING',
  'APPROVED',
  'SUSPENDED',
]);
export const orderStatusEnum = pgEnum('order_status', [
  'PLACED',
  'CONFIRMED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'ON_THE_WAY',
  'DELIVERED',
  'CANCELLED',
]);
export const paymentMethodEnum = pgEnum('payment_method', ['CARD', 'WALLET', 'CASH', 'FAWRY']);
export const paymentStatusEnum = pgEnum('payment_status', [
  'PENDING',
  'PAID',
  'FAILED',
  'REFUNDED',
  'CASH_ON_DELIVERY',
]);
export const deliveryStatusEnum = pgEnum('delivery_status', [
  'UNASSIGNED',
  'OFFERED',
  'ASSIGNED',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED',
]);
export const deliveryModeEnum = pgEnum('delivery_mode', ['PLATFORM', 'OWN', 'HYBRID']);
export const riderFleetEnum = pgEnum('rider_fleet', ['PLATFORM', 'RESTAURANT']);
export const dispatchOfferStatusEnum = pgEnum('dispatch_offer_status', [
  'OFFERED',
  'ACCEPTED',
  'REJECTED',
  'EXPIRED',
]);
export const promoTypeEnum = pgEnum('promo_type', ['PERCENT', 'FIXED', 'FREE_DELIVERY']);
export const ratingTargetEnum = pgEnum('rating_target', ['RESTAURANT', 'RIDER', 'FOOD']);

export type Role = (typeof roleEnum.enumValues)[number];
export type OrderStatus = (typeof orderStatusEnum.enumValues)[number];

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
};

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    role: roleEnum('role').default('CUSTOMER').notNull(),
    status: accountStatusEnum('status').default('ACTIVE').notNull(),
    ...timestamps,
  },
  (t) => [index('users_role_status_idx').on(t.role, t.status)],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    familyId: uuid('family_id').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    replacedBy: text('replaced_by'),
    userAgent: text('user_agent'),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('refresh_tokens_user_family_idx').on(t.userId, t.familyId)],
);

export const restaurants = pgTable(
  'restaurants',
  {
    // Text PK so seeded demo ids (rest_1…) match the frontend; new rows get a UUID.
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text('name').notNull(),
    cuisine: text('cuisine').notNull(),
    description: text('description').default('').notNull(),
    area: text('area').default('').notNull(),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    imageUrl: text('image_url'),
    logoUrl: text('logo_url'),
    coverColor: text('cover_color'),
    badge: text('badge'),
    isOpen: boolean('is_open').default(true).notNull(),
    status: restaurantStatusEnum('status').default('APPROVED').notNull(),
    minOrderMinor: integer('min_order_minor').default(0).notNull(),
    deliveryFeeMinor: integer('delivery_fee_minor').default(0).notNull(),
    deliveryMode: deliveryModeEnum('delivery_mode').default('HYBRID').notNull(),
    deliveryTimeMin: integer('delivery_time_min').default(20).notNull(),
    deliveryTimeMax: integer('delivery_time_max').default(35).notNull(),
    ratingAverage: doublePrecision('rating_average').default(0).notNull(),
    ratingCount: integer('rating_count').default(0).notNull(),
    ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('restaurants_status_open_idx').on(t.status, t.isOpen),
    index('restaurants_owner_idx').on(t.ownerId),
  ],
);

export const menuItems = pgTable(
  'menu_items',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').default('').notNull(),
    category: text('category').default('Mains').notNull(),
    priceMinor: integer('price_minor').notNull(),
    imageUrl: text('image_url'),
    isAvailable: boolean('is_available').default(true).notNull(),
    ratingAverage: doublePrecision('rating_average').default(0).notNull(),
    ratingCount: integer('rating_count').default(0).notNull(),
    discountPercent: integer('discount_percent').default(0).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    ...timestamps,
  },
  (t) => [
    index('menu_items_restaurant_category_idx').on(t.restaurantId, t.category),
    check('menu_items_price_nonnegative', sql`${t.priceMinor} >= 0`),
  ],
);

export const offers = pgTable(
  'offers',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').default('').notNull(),
    imageUrl: text('image_url'),
    originalPriceMinor: integer('original_price_minor').notNull(),
    priceMinor: integer('price_minor').notNull(),
    includedItems: jsonb('included_items').default([]).notNull(),
    options: jsonb('options').default({}).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index('offers_restaurant_active_idx').on(t.restaurantId, t.isActive)],
);

export const promoCodes = pgTable('promo_codes', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(),
  type: promoTypeEnum('type').notNull(),
  // PERCENT: 10 = 10%. FIXED: minor units. FREE_DELIVERY: ignored.
  value: integer('value').default(0).notNull(),
  minOrderMinor: integer('min_order_minor').default(0).notNull(),
  maxDiscountMinor: integer('max_discount_minor'),
  usageLimit: integer('usage_limit'),
  perUserLimit: integer('per_user_limit').default(1).notNull(),
  usedCount: integer('used_count').default(0).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderNumber: text('order_number').notNull().unique(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => users.id),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    status: orderStatusEnum('status').default('PLACED').notNull(),
    paymentMethod: paymentMethodEnum('payment_method').notNull(),
    subtotalMinor: integer('subtotal_minor').notNull(),
    discountMinor: integer('discount_minor').default(0).notNull(),
    deliveryFeeMinor: integer('delivery_fee_minor').default(0).notNull(),
    totalMinor: integer('total_minor').notNull(),
    address: text('address').notNull(),
    phone: text('phone').notNull(),
    notes: text('notes'),
    idempotencyKey: text('idempotency_key').unique(),
    placedAt: timestamp('placed_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('orders_customer_placed_idx').on(t.customerId, t.placedAt),
    index('orders_restaurant_status_idx').on(t.restaurantId, t.status),
    index('orders_status_placed_idx').on(t.status, t.placedAt),
    check('orders_total_nonnegative', sql`${t.totalMinor} >= 0`),
  ],
);

export const promoRedemptions = pgTable(
  'promo_redemptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    promoCodeId: uuid('promo_code_id')
      .notNull()
      .references(() => promoCodes.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    orderId: uuid('order_id')
      .notNull()
      .unique()
      .references(() => orders.id),
    discountMinor: integer('discount_minor').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('promo_redemptions_promo_user_idx').on(t.promoCodeId, t.userId)],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    menuItemId: text('menu_item_id').references(() => menuItems.id, { onDelete: 'set null' }),
    offerId: text('offer_id').references(() => offers.id, { onDelete: 'set null' }),
    nameSnapshot: text('name_snapshot').notNull(),
    unitPriceMinor: integer('unit_price_minor').notNull(),
    quantity: integer('quantity').notNull(),
    options: jsonb('options').default({}).notNull(),
    selectedAddons: jsonb('selected_addons').$type<{ group: string; option: string; priceDelta: number }[]>().default([]).notNull(),
  },
  (t) => [
    index('order_items_order_idx').on(t.orderId),
    check('order_items_quantity_positive', sql`${t.quantity} > 0`),
  ],
);

export const orderStatusHistory = pgTable(
  'order_status_history',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    fromStatus: orderStatusEnum('from_status'),
    toStatus: orderStatusEnum('to_status').notNull(),
    actorId: uuid('actor_id'),
    actorRole: roleEnum('actor_role'),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('order_status_history_order_idx').on(t.orderId, t.createdAt)],
);

export const payments = pgTable('payments', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderId: uuid('order_id')
    .notNull()
    .unique()
    .references(() => orders.id),
  method: paymentMethodEnum('method').notNull(),
  status: paymentStatusEnum('status').default('PENDING').notNull(),
  amountMinor: integer('amount_minor').notNull(),
  provider: text('provider'),
  providerIntentId: text('provider_intent_id').unique(),
  providerTransactionId: text('provider_transaction_id'),
  failureReason: text('failure_reason'),
  ...timestamps,
});

export const deliveries = pgTable(
  'deliveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .unique()
      .references(() => orders.id),
    riderId: uuid('rider_id').references(() => users.id, { onDelete: 'set null' }),
    offeredRiderId: uuid('offered_rider_id').references(() => users.id, { onDelete: 'set null' }),
    offerExpiresAt: timestamp('offer_expires_at', { withTimezone: true }),
    dispatchAttempts: integer('dispatch_attempts').default(0).notNull(),
    status: deliveryStatusEnum('status').default('UNASSIGNED').notNull(),
    pickupAddress: text('pickup_address'),
    dropoffAddress: text('dropoff_address'),
    estimatedAt: timestamp('estimated_at', { withTimezone: true }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    pickedUpAt: timestamp('picked_up_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('deliveries_status_created_idx').on(t.status, t.createdAt),
    index('deliveries_rider_status_idx').on(t.riderId, t.status),
  ],
);

export const riderProfiles = pgTable(
  'rider_profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    fleetType: riderFleetEnum('fleet_type').default('PLATFORM').notNull(),
    restaurantId: text('restaurant_id').references(() => restaurants.id, {
      onDelete: 'set null',
    }),
    isAvailable: boolean('is_available').default(false).notNull(),
    maxActiveOrders: integer('max_active_orders').default(2).notNull(),
    lastLatitude: doublePrecision('last_latitude'),
    lastLongitude: doublePrecision('last_longitude'),
    lastLocationAt: timestamp('last_location_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('rider_profiles_available_idx').on(t.isAvailable, t.fleetType),
    index('rider_profiles_restaurant_idx').on(t.restaurantId),
    check('rider_profiles_max_active_range', sql`${t.maxActiveOrders} BETWEEN 1 AND 10`),
  ],
);

export const dispatchOffers = pgTable(
  'dispatch_offers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    riderId: uuid('rider_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: dispatchOfferStatusEnum('status').default('OFFERED').notNull(),
    distanceKm: doublePrecision('distance_km'),
    score: doublePrecision('score'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('dispatch_offers_order_status_idx').on(t.orderId, t.status),
    index('dispatch_offers_rider_status_idx').on(t.riderId, t.status),
  ],
);

export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    rating: integer('rating').notNull(),
    comment: text('comment').default('').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('reviews_restaurant_created_idx').on(t.restaurantId, t.createdAt),
    unique('reviews_user_restaurant_unique').on(t.userId, t.restaurantId),
    check('reviews_rating_range', sql`${t.rating} BETWEEN 1 AND 5`),
  ],
);

export const menuItemRatings = pgTable(
  'menu_item_ratings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    menuItemId: text('menu_item_id')
      .notNull()
      .references(() => menuItems.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    rating: integer('rating').notNull(),
    comment: text('comment').default('').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('menu_item_ratings_user_item_unique').on(t.userId, t.menuItemId),
    index('menu_item_ratings_item_created_idx').on(t.menuItemId, t.createdAt),
    check('menu_item_ratings_rating_range', sql`${t.rating} BETWEEN 1 AND 5`),
  ],
);

export const ratings = pgTable(
  'ratings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    target: ratingTargetEnum('target').notNull(),
    score: integer('score').notNull(),
    comment: text('comment').default('').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique('ratings_order_target_unique').on(t.orderId, t.target),
    index('ratings_user_idx').on(t.userId),
    check('ratings_score_range', sql`${t.score} BETWEEN 1 AND 5`),
  ],
);

export const favourites = pgTable(
  'favourites',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.restaurantId] })],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body').default('').notNull(),
    data: jsonb('data').default({}).notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('notifications_user_read_created_idx').on(t.userId, t.readAt, t.createdAt)],
);

// Relations (for query API)
export const usersRelations = relations(users, ({ many }) => ({
  refreshTokens: many(refreshTokens),
  orders: many(orders),
  restaurants: many(restaurants),
}));

export const restaurantsRelations = relations(restaurants, ({ one, many }) => ({
  owner: one(users, { fields: [restaurants.ownerId], references: [users.id] }),
  menuItems: many(menuItems),
  offers: many(offers),
  reviews: many(reviews),
}));

export const menuItemsRelations = relations(menuItems, ({ one }) => ({
  restaurant: one(restaurants, { fields: [menuItems.restaurantId], references: [restaurants.id] }),
}));

export const offersRelations = relations(offers, ({ one }) => ({
  restaurant: one(restaurants, { fields: [offers.restaurantId], references: [restaurants.id] }),
}));

export const reviewsRelations = relations(reviews, ({ one }) => ({
  restaurant: one(restaurants, { fields: [reviews.restaurantId], references: [restaurants.id] }),
  user: one(users, { fields: [reviews.userId], references: [users.id] }),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  customer: one(users, { fields: [orders.customerId], references: [users.id] }),
  restaurant: one(restaurants, { fields: [orders.restaurantId], references: [restaurants.id] }),
  items: many(orderItems),
  statusHistory: many(orderStatusHistory),
}));

export type User = typeof users.$inferSelect;
export type Restaurant = typeof restaurants.$inferSelect;
export type MenuItem = typeof menuItems.$inferSelect;
export type Offer = typeof offers.$inferSelect;

export const addonGroups = pgTable('addon_groups', {
  id: uuid('id').defaultRandom().primaryKey(),
  restaurantId: text('restaurant_id').notNull().references(() => restaurants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  isRequired: boolean('is_required').notNull().default(false),
  minSelect: integer('min_select').notNull().default(0),
  maxSelect: integer('max_select').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const addonOptions = pgTable('addon_options', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id').notNull().references(() => addonGroups.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  priceDeltaMinor: integer('price_delta_minor').notNull().default(0),
  isAvailable: boolean('is_available').notNull().default(true),
});

export const menuItemAddonGroups = pgTable('menu_item_addon_groups', {
  menuItemId: text('menu_item_id').notNull().references(() => menuItems.id, { onDelete: 'cascade' }),
  groupId: uuid('group_id').notNull().references(() => addonGroups.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.menuItemId, t.groupId] })]);

export const subscriptionStatusEnum = pgEnum('subscription_status', ['ACTIVE', 'EXPIRED', 'CANCELLED']);

export const subscriptionPlans = pgTable('subscription_plans', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  priceMinor: integer('price_minor').notNull().default(0),
  periodDays: integer('period_days').notNull().default(30),
  maxMenuItems: integer('max_menu_items'), // null = unlimited
  maxRestaurantRiders: integer('max_restaurant_riders'), // null = unlimited
  promoted: boolean('promoted').notNull().default(false),
  description: text('description').default('').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const restaurantSubscriptions = pgTable(
  'restaurant_subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    restaurantId: text('restaurant_id').notNull().references(() => restaurants.id, { onDelete: 'cascade' }),
    planId: text('plan_id').notNull().references(() => subscriptionPlans.id),
    status: subscriptionStatusEnum('status').notNull().default('ACTIVE'),
    priceMinor: integer('price_minor').notNull().default(0),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('restaurant_subscriptions_restaurant_idx').on(t.restaurantId, t.status)],
);
