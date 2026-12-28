import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import { toEgp } from '../common/money';
import { DB, type Db } from '../db/db.module';
import { addonGroups, addonOptions, menuItemAddonGroups, menuItemRatings, menuItems, offers, orderItems, orders, restaurantSubscriptions, restaurants, reviews, subscriptionPlans, users } from '../db/schema';

type RestaurantRow = typeof restaurants.$inferSelect;
type MenuItemRow = typeof menuItems.$inferSelect;
type OfferRow = typeof offers.$inferSelect;

/**
 * Response shape intentionally matches the frontend mock data
 * (src/data/restaurants.js) so src/api/restaurants.js works unchanged:
 * EGP numbers, deliveryTime {min,max}, embedded items.
 */
export type AddonGroupDto = {
  id: string; name: string; isRequired: boolean; minSelect: number; maxSelect: number;
  options: { id: string; name: string; priceDelta: number }[];
};

export function effectivePriceMinor(item: MenuItemRow) {
  return Math.round(item.priceMinor * (100 - (item.discountPercent ?? 0)) / 100);
}

export function toRestaurantDto(
  r: RestaurantRow,
  items: MenuItemRow[],
  offerRows: OfferRow[],
  addonsByItem: Map<string, AddonGroupDto[]> = new Map(),
  isPromoted = false,
) {
  return {
    id: r.id,
    name: r.name,
    cuisine: r.cuisine,
    area: r.area,
    lat: r.latitude,
    lng: r.longitude,
    rating: r.ratingAverage,
    ratingCount: r.ratingCount,
    deliveryTime: { min: r.deliveryTimeMin, max: r.deliveryTimeMax },
    minOrder: toEgp(r.minOrderMinor),
    deliveryFee: r.deliveryMode === 'OWN' ? toEgp(r.deliveryFeeMinor) : 25,
    deliveryMode: r.deliveryMode.toLowerCase(),
    image: r.imageUrl,
    logo: r.logoUrl,
    coverColor: r.coverColor,
    isOpen: r.isOpen,
    badge: r.badge,
    isPromoted,
    description: r.description,
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      price: toEgp(effectivePriceMinor(item)),
      originalPrice: item.discountPercent > 0 ? toEgp(item.priceMinor) : null,
      discountPercent: item.discountPercent,
      category: item.category,
      image: item.imageUrl,
      desc: item.description,
      rating: item.ratingAverage,
      ratingCount: item.ratingCount,
      addonGroups: addonsByItem.get(item.id) ?? [],
    })),
    offers: offerRows.map((offer) => ({
      id: offer.id,
      name: offer.name,
      description: offer.description,
      image: offer.imageUrl,
      originalPrice: toEgp(offer.originalPriceMinor),
      discountedPrice: toEgp(offer.priceMinor),
      items: offer.includedItems,
      options: offer.options,
    })),
  };
}

@Injectable()
export class RestaurantsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async withMenu(rows: RestaurantRow[]) {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [items, offerRows] = await Promise.all([
      this.db
        .select()
        .from(menuItems)
        .where(eq(menuItems.isAvailable, true))
        .orderBy(asc(menuItems.sortOrder), asc(menuItems.name)),
      this.db
        .select()
        .from(offers)
        .where(eq(offers.isActive, true))
        .orderBy(asc(offers.createdAt)),
    ]);
    const addonsByItem = await this.addonsForItems(items.map((i) => i.id));
    const promotedRows = await this.db
      .select({ restaurantId: restaurantSubscriptions.restaurantId })
      .from(restaurantSubscriptions)
      .innerJoin(subscriptionPlans, eq(restaurantSubscriptions.planId, subscriptionPlans.id))
      .where(
        and(
          eq(restaurantSubscriptions.status, 'ACTIVE'),
          gt(restaurantSubscriptions.expiresAt, new Date()),
          eq(subscriptionPlans.promoted, true),
          inArray(restaurantSubscriptions.restaurantId, ids),
        ),
      );
    const promoted = new Set(promotedRows.map((r) => r.restaurantId));
    return rows
      .map((r) =>
        toRestaurantDto(
          r,
          items.filter((i) => ids.includes(i.restaurantId) && i.restaurantId === r.id),
          offerRows.filter((o) => o.restaurantId === r.id),
          addonsByItem,
          promoted.has(r.id),
        ),
      )
      .sort((a, b) => Number(b.isPromoted) - Number(a.isPromoted));
  }

  async addonsForItems(itemIds: string[]) {
    const byItem = new Map<string, AddonGroupDto[]>();
    if (itemIds.length === 0) return byItem;
    const links = await this.db
      .select()
      .from(menuItemAddonGroups)
      .where(inArray(menuItemAddonGroups.menuItemId, itemIds));
    if (links.length === 0) return byItem;
    const groupIds = [...new Set(links.map((l) => l.groupId))];
    const [groups, options] = await Promise.all([
      this.db.select().from(addonGroups).where(inArray(addonGroups.id, groupIds)),
      this.db
        .select()
        .from(addonOptions)
        .where(and(inArray(addonOptions.groupId, groupIds), eq(addonOptions.isAvailable, true))),
    ]);
    const groupDto = new Map<string, AddonGroupDto>(
      groups.map((g) => [
        g.id,
        {
          id: g.id,
          name: g.name,
          isRequired: g.isRequired,
          minSelect: g.minSelect,
          maxSelect: g.maxSelect,
          options: options
            .filter((o) => o.groupId === g.id)
            .map((o) => ({ id: o.id, name: o.name, priceDelta: toEgp(o.priceDeltaMinor) })),
        },
      ]),
    );
    for (const link of links) {
      const dto = groupDto.get(link.groupId);
      if (!dto) continue;
      const list = byItem.get(link.menuItemId) ?? [];
      list.push(dto);
      byItem.set(link.menuItemId, list);
    }
    return byItem;
  }

  /** Real active offers from restaurants, for the home slideshow. */
  async activeOffers() {
    const rows = await this.db
      .select({ offer: offers, restaurant: restaurants })
      .from(offers)
      .innerJoin(restaurants, eq(offers.restaurantId, restaurants.id))
      .where(and(eq(offers.isActive, true), eq(restaurants.status, 'APPROVED')))
      .orderBy(desc(offers.createdAt))
      .limit(12);
    return rows.map(({ offer, restaurant }) => ({
      id: offer.id,
      title: offer.name,
      description: offer.description,
      image: offer.imageUrl ?? restaurant.imageUrl,
      restaurantId: restaurant.id,
      restaurant: restaurant.name,
      restaurantLogo: restaurant.logoUrl,
      originalPrice: toEgp(offer.originalPriceMinor),
      discountedPrice: toEgp(offer.priceMinor),
      items: offer.includedItems,
    }));
  }

  /** Most ordered items from real orders, with their restaurant. */
  async mostOrdered(limit = 8) {
    const rows = await this.db
      .select({
        menuItemId: orderItems.menuItemId,
        name: menuItems.name,
        image: menuItems.imageUrl,
        priceMinor: menuItems.priceMinor,
        discountPercent: menuItems.discountPercent,
        restaurantId: restaurants.id,
        restaurant: restaurants.name,
        restaurantLogo: restaurants.logoUrl,
        ordersCount: sql<number>`sum(${orderItems.quantity})::int`,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .innerJoin(menuItems, eq(orderItems.menuItemId, menuItems.id))
      .innerJoin(restaurants, eq(menuItems.restaurantId, restaurants.id))
      .where(ne(orders.status, 'CANCELLED'))
      .groupBy(
        orderItems.menuItemId,
        menuItems.name,
        menuItems.imageUrl,
        menuItems.priceMinor,
        menuItems.discountPercent,
        restaurants.id,
        restaurants.name,
        restaurants.logoUrl,
      )
      .orderBy(desc(sql`sum(${orderItems.quantity})`))
      .limit(limit);
    return rows.map((r) => ({
      id: r.menuItemId,
      name: r.name,
      image: r.image,
      price: toEgp(Math.round(r.priceMinor * (100 - r.discountPercent) / 100)),
      discountPercent: r.discountPercent,
      restaurantId: r.restaurantId,
      restaurant: r.restaurant,
      restaurantLogo: r.restaurantLogo,
      ordersCount: r.ordersCount,
    }));
  }

  async list() {
    const rows = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.status, 'APPROVED'))
      .orderBy(desc(restaurants.isOpen), desc(restaurants.ratingAverage));
    return this.withMenu(rows);
  }

  async byId(id: string) {
    const [row] = await this.db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.id, id), eq(restaurants.status, 'APPROVED')))
      .limit(1);
    if (!row) throw new NotFoundException('Restaurant not found');
    const [dto] = await this.withMenu([row]);
    return dto;
  }

  async itemRatings(menuItemId: string) {
    const rows = await this.db
      .select({ rating: menuItemRatings, fullName: users.fullName })
      .from(menuItemRatings)
      .innerJoin(users, eq(menuItemRatings.userId, users.id))
      .where(eq(menuItemRatings.menuItemId, menuItemId))
      .orderBy(desc(menuItemRatings.createdAt))
      .limit(50);
    return rows.map(({ rating, fullName }) => ({
      id: rating.id,
      user: fullName,
      rating: rating.rating,
      comment: rating.comment,
      verifiedPurchase: true,
      createdAt: rating.createdAt.toISOString(),
    }));
  }

  async reviews(restaurantId: string) {
    await this.byId(restaurantId);
    const rows = await this.db
      .select({ review: reviews, fullName: users.fullName })
      .from(reviews)
      .innerJoin(users, eq(reviews.userId, users.id))
      .where(eq(reviews.restaurantId, restaurantId))
      .orderBy(desc(reviews.createdAt))
      .limit(50);
    return rows.map(({ review, fullName }) => ({
      id: review.id,
      user: fullName,
      rating: review.rating,
      comment: review.comment,
      verifiedPurchase: true,
      createdAt: review.createdAt.toISOString(),
    }));
  }
}
