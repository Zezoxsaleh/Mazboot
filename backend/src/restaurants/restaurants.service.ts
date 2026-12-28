import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq } from 'drizzle-orm';
import { toEgp } from '../common/money';
import { DB, type Db } from '../db/db.module';
import { menuItemRatings, menuItems, offers, restaurants, reviews, users } from '../db/schema';

type RestaurantRow = typeof restaurants.$inferSelect;
type MenuItemRow = typeof menuItems.$inferSelect;
type OfferRow = typeof offers.$inferSelect;

/**
 * Response shape intentionally matches the frontend mock data
 * (src/data/restaurants.js) so src/api/restaurants.js works unchanged:
 * EGP numbers, deliveryTime {min,max}, embedded items.
 */
export function toRestaurantDto(r: RestaurantRow, items: MenuItemRow[], offerRows: OfferRow[]) {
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
    coverColor: r.coverColor,
    isOpen: r.isOpen,
    badge: r.badge,
    description: r.description,
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      price: toEgp(item.priceMinor),
      category: item.category,
      image: item.imageUrl,
      desc: item.description,
      rating: item.ratingAverage,
      ratingCount: item.ratingCount,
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
    return rows.map((r) =>
      toRestaurantDto(
        r,
        items.filter((i) => ids.includes(i.restaurantId) && i.restaurantId === r.id),
        offerRows.filter((o) => o.restaurantId === r.id),
      ),
    );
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
