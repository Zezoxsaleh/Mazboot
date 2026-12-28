import 'dotenv/config';
import { hash } from '@node-rs/argon2';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';
import seedData from './seed-data.json';

const toMinor = (egp: number) => Math.round(egp * 100);

interface SeedItem {
  id: string;
  name: string;
  price: number;
  category: string;
  image: string;
  desc: string;
}
interface SeedRestaurant {
  id: string;
  name: string;
  cuisine: string;
  area: string;
  lat: number;
  lng: number;
  rating: number;
  deliveryTime: { min: number; max: number };
  minOrder: number;
  image: string;
  coverColor: string;
  isOpen: boolean;
  badge?: string;
  description: string;
  items: SeedItem[];
}
interface SeedOffer {
  id: string;
  name: string;
  description: string;
  image: string;
  originalPrice: number;
  discountedPrice: number;
  items: string[];
  options: object;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema });

  const data = seedData as unknown as {
    restaurants: SeedRestaurant[];
    offers: Record<string, SeedOffer[]>;
    promoCodes: { code: string; type: string; value: number; minOrder: number; expiresAt: string }[];
  };

  // Demo users, one per role. Password is for local development only.
  const demoUsers = [
    { email: 'admin@mazboot.local', fullName: 'Demo Admin', role: 'ADMIN' as const },
    { email: 'owner@mazboot.local', fullName: 'Demo Owner', role: 'OWNER' as const },
    { email: 'rider@mazboot.local', fullName: 'Demo Rider', role: 'RIDER' as const },
    { email: 'customer@mazboot.local', fullName: 'Demo Customer', role: 'CUSTOMER' as const },
  ];
  const userIds: Record<string, string> = {};
  for (const demo of demoUsers) {
    const [user] = await db
      .insert(schema.users)
      .values({ ...demo, passwordHash: await hash('password123'), status: 'ACTIVE' })
      .onConflictDoUpdate({
        target: schema.users.email,
        set: { fullName: demo.fullName, role: demo.role, status: 'ACTIVE' },
      })
      .returning();
    userIds[demo.role] = user.id;
  }

  await db
    .insert(schema.riderProfiles)
    .values({
      userId: userIds.RIDER,
      fleetType: 'PLATFORM',
      isAvailable: true,
      maxActiveOrders: 2,
      lastLatitude: 30.062,
      lastLongitude: 31.22,
      lastLocationAt: new Date(),
    })
    .onConflictDoUpdate({
      target: schema.riderProfiles.userId,
      set: { isAvailable: true, lastLatitude: 30.062, lastLongitude: 31.22 },
    });

  for (const r of data.restaurants) {
    await db
      .insert(schema.restaurants)
      .values({
        id: r.id,
        name: r.name,
        cuisine: r.cuisine,
        description: r.description,
        area: r.area,
        latitude: r.lat,
        longitude: r.lng,
        imageUrl: r.image,
        coverColor: r.coverColor,
        badge: r.badge ?? null,
        isOpen: r.isOpen,
        minOrderMinor: toMinor(r.minOrder),
        deliveryFeeMinor: toMinor(20),
        deliveryTimeMin: r.deliveryTime.min,
        deliveryTimeMax: r.deliveryTime.max,
        ratingAverage: r.rating,
        ownerId: r.id === 'rest_1' ? userIds.OWNER : null,
      })
      .onConflictDoNothing();

    for (const [index, item] of r.items.entries()) {
      await db
        .insert(schema.menuItems)
        .values({
          id: item.id,
          restaurantId: r.id,
          name: item.name,
          description: item.desc,
          category: item.category,
          priceMinor: toMinor(item.price),
          imageUrl: item.image,
          sortOrder: index,
        })
        .onConflictDoNothing();
    }

    for (const offer of data.offers[r.id] ?? []) {
      await db
        .insert(schema.offers)
        .values({
          id: offer.id,
          restaurantId: r.id,
          name: offer.name,
          description: offer.description,
          imageUrl: offer.image,
          originalPriceMinor: toMinor(offer.originalPrice),
          priceMinor: toMinor(offer.discountedPrice),
          includedItems: offer.items,
          options: offer.options,
        })
        .onConflictDoNothing();
    }
  }

  const promoTypes = {
    percent: 'PERCENT',
    fixed: 'FIXED',
    delivery: 'FREE_DELIVERY',
  } as const;
  for (const promo of data.promoCodes) {
    await db
      .insert(schema.promoCodes)
      .values({
        code: promo.code,
        type: promoTypes[promo.type as keyof typeof promoTypes],
        value: promo.type === 'fixed' ? toMinor(promo.value) : promo.value,
        minOrderMinor: toMinor(promo.minOrder),
        expiresAt: new Date(promo.expiresAt),
      })
      .onConflictDoNothing();
  }

  // Phase 3 demo: add-on groups on Cairo Grill House koshary + a discount.
  const { eq } = await import('drizzle-orm');
  const existingGroups = await db
    .select()
    .from(schema.addonGroups)
    .where(eq(schema.addonGroups.restaurantId, 'rest_1'));
  if (existingGroups.length === 0) {
  const [extras] = await db
    .insert(schema.addonGroups)
    .values({ restaurantId: 'rest_1', name: 'Extras', isRequired: false, minSelect: 0, maxSelect: 3 })
    .returning();
  const [drink] = await db
    .insert(schema.addonGroups)
    .values({ restaurantId: 'rest_1', name: 'Drink', isRequired: false, minSelect: 0, maxSelect: 1 })
    .returning();
  await db.insert(schema.addonOptions).values([
    { groupId: extras.id, name: 'Extra onion', priceDeltaMinor: toMinor(5) },
    { groupId: extras.id, name: 'Extra tomato sauce', priceDeltaMinor: toMinor(7) },
    { groupId: extras.id, name: 'Extra lentils', priceDeltaMinor: toMinor(10) },
    { groupId: drink.id, name: 'Pepsi', priceDeltaMinor: toMinor(15) },
    { groupId: drink.id, name: 'Cola', priceDeltaMinor: toMinor(15) },
    { groupId: drink.id, name: 'No drink', priceDeltaMinor: 0 },
  ]);
  await db.insert(schema.menuItemAddonGroups).values([
    { menuItemId: 'item_101', groupId: extras.id },
    { menuItemId: 'item_101', groupId: drink.id },
  ]).onConflictDoNothing();
  }
  await db
    .update(schema.menuItems)
    .set({ discountPercent: 20 })
    .where(eq(schema.menuItems.id, 'item_104'));

  await db.insert(schema.subscriptionPlans).values([
    { id: 'free', name: 'Free', priceMinor: 0, periodDays: 30, maxMenuItems: 20, maxRestaurantRiders: 2, promoted: false, sortOrder: 1, description: 'Start selling: up to 20 menu items and 2 of your own riders.' },
    { id: 'pro', name: 'Pro', priceMinor: toMinor(299), periodDays: 30, maxMenuItems: 100, maxRestaurantRiders: 10, promoted: true, sortOrder: 2, description: 'Promoted placement on the home page, up to 100 items and 10 riders.' },
    { id: 'premium', name: 'Premium', priceMinor: toMinor(599), periodDays: 30, maxMenuItems: null, maxRestaurantRiders: null, promoted: true, sortOrder: 3, description: 'Top promoted placement, unlimited menu items and riders.' },
  ]).onConflictDoNothing();

  await pool.end();
  console.log('Seed complete: 4 demo users, 4 restaurants, 24 menu items, 12 offers, 3 promo codes.');
  console.log('Demo login (all roles, local only): password123');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
