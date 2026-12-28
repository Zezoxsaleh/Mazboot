import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, avg, count, desc, eq, gt, gte, inArray, lt, sql, sum } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import type { AuthenticatedUser } from '../auth/auth.types';
import { toEgp, toMinor } from '../common/money';
import { DB, type Db } from '../db/db.module';
import {
  addonGroups,
  addonOptions,
  favourites,
  menuItemAddonGroups,
  menuItemRatings,
  menuItems,
  notifications,
  offers,
  orderItems,
  orders,
  ratings,
  restaurantSubscriptions,
  restaurants,
  riderProfiles,
  reviews,
  subscriptionPlans,
  users,
} from '../db/schema';
import {
  AddonGroupDto,
  AssignOwnerDto,
  CreateRestaurantDto,
  MenuItemDto,
  OfferDto,
  RatingDto,
  ReviewDto,
  UpdateRestaurantDto,
} from './dto';

@Injectable()
export class ManagementService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private assertActive(user: AuthenticatedUser) {
    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('Account is pending approval');
    }
  }

  private async ownedRestaurant(user: AuthenticatedUser, restaurantId: string) {
    this.assertActive(user);
    const [restaurant] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    if (!restaurant) throw new NotFoundException('Restaurant not found');
    if (user.role !== 'ADMIN' && restaurant.ownerId !== user.id) {
      throw new ForbiddenException('You do not own this restaurant');
    }
    return restaurant;
  }

  // ---------- owner: restaurant ----------

  async createRestaurant(user: AuthenticatedUser, dto: CreateRestaurantDto) {
    this.assertActive(user);
    const [restaurant] = await this.db
      .insert(restaurants)
      .values({
        name: dto.name,
        cuisine: dto.cuisine,
        description: dto.description,
        area: dto.area,
        latitude: dto.lat,
        longitude: dto.lng,
        imageUrl: dto.image,
        logoUrl: dto.logo,
        minOrderMinor: toMinor(dto.minOrder ?? 0),
        deliveryFeeMinor: toMinor(dto.deliveryFee ?? 25),
        deliveryMode: (dto.deliveryMode?.toUpperCase() as 'PLATFORM' | 'OWN' | 'HYBRID') ?? 'HYBRID',
        ownerId: user.id,
        status: 'PENDING', // admin approval required before it appears publicly
        isOpen: false,
      })
      .returning();
    return this.restaurantSummary(restaurant);
  }

  async myRestaurants(user: AuthenticatedUser) {
    const rows =
      user.role === 'ADMIN'
        ? await this.db.select().from(restaurants).orderBy(desc(restaurants.createdAt))
        : await this.db
            .select()
            .from(restaurants)
            .where(eq(restaurants.ownerId, user.id))
            .orderBy(desc(restaurants.createdAt));
    return rows.map((r) => this.restaurantSummary(r));
  }

  async updateRestaurant(user: AuthenticatedUser, id: string, dto: UpdateRestaurantDto) {
    await this.ownedRestaurant(user, id);
    const [updated] = await this.db
      .update(restaurants)
      .set({
        name: dto.name,
        description: dto.description,
        imageUrl: dto.image,
        logoUrl: dto.logo,
        area: dto.area,
        isOpen: dto.isOpen,
        minOrderMinor: dto.minOrder !== undefined ? toMinor(dto.minOrder) : undefined,
        deliveryFeeMinor: dto.deliveryFee !== undefined ? toMinor(dto.deliveryFee) : undefined,
        deliveryMode: dto.deliveryMode?.toUpperCase() as 'PLATFORM' | 'OWN' | 'HYBRID' | undefined,
        deliveryTimeMin: dto.deliveryTimeMin,
        deliveryTimeMax: dto.deliveryTimeMax,
      })
      .where(eq(restaurants.id, id))
      .returning();
    return this.restaurantSummary(updated);
  }

  private restaurantSummary(r: typeof restaurants.$inferSelect) {
    return {
      id: r.id,
      name: r.name,
      cuisine: r.cuisine,
      area: r.area,
      status: r.status.toLowerCase(),
      isOpen: r.isOpen,
      ownerId: r.ownerId,
      rating: r.ratingAverage,
      ratingCount: r.ratingCount,
      minOrder: toEgp(r.minOrderMinor),
      deliveryFee: r.deliveryMode === 'OWN' ? toEgp(r.deliveryFeeMinor) : 25,
      deliveryMode: r.deliveryMode.toLowerCase(),
      image: r.imageUrl,
      logo: r.logoUrl,
      description: r.description,
      deliveryTime: { min: r.deliveryTimeMin, max: r.deliveryTimeMax },
    };
  }

  // ---------- owner: menu + offers ----------

  async addMenuItem(user: AuthenticatedUser, restaurantId: string, dto: MenuItemDto) {
    await this.ownedRestaurant(user, restaurantId);
    const plan = await this.currentPlan(restaurantId);
    if (plan.maxMenuItems !== null) {
      const [row] = await this.db
        .select({ n: count() })
        .from(menuItems)
        .where(eq(menuItems.restaurantId, restaurantId));
      if (row.n >= plan.maxMenuItems) {
        throw new ForbiddenException(
          `Your ${plan.name} plan allows ${plan.maxMenuItems} menu items — upgrade to add more`,
        );
      }
    }
    const [item] = await this.db
      .insert(menuItems)
      .values({
        restaurantId,
        name: dto.name,
        description: dto.desc,
        category: dto.category,
        priceMinor: toMinor(dto.price),
        imageUrl: dto.image,
        discountPercent: dto.discountPercent ?? 0,
        isAvailable: dto.isAvailable ?? true,
      })
      .returning();
    await this.linkAddonGroups(restaurantId, item.id, dto.addonGroupIds);
    return this.menuItemDto(item);
  }

  async updateMenuItem(
    user: AuthenticatedUser,
    restaurantId: string,
    itemId: string,
    dto: MenuItemDto,
  ) {
    await this.ownedRestaurant(user, restaurantId);
    const [updated] = await this.db
      .update(menuItems)
      .set({
        name: dto.name,
        description: dto.desc,
        category: dto.category,
        priceMinor: toMinor(dto.price),
        imageUrl: dto.image,
        discountPercent: dto.discountPercent,
        isAvailable: dto.isAvailable,
      })
      .where(and(eq(menuItems.id, itemId), eq(menuItems.restaurantId, restaurantId)))
      .returning();
    if (!updated) throw new NotFoundException('Menu item not found');
    if (dto.addonGroupIds !== undefined) {
      await this.db
        .delete(menuItemAddonGroups)
        .where(eq(menuItemAddonGroups.menuItemId, itemId));
      await this.linkAddonGroups(restaurantId, itemId, dto.addonGroupIds);
    }
    return this.menuItemDto(updated);
  }

  async deleteMenuItem(user: AuthenticatedUser, restaurantId: string, itemId: string) {
    await this.ownedRestaurant(user, restaurantId);
    const deleted = await this.db
      .delete(menuItems)
      .where(and(eq(menuItems.id, itemId), eq(menuItems.restaurantId, restaurantId)))
      .returning();
    if (deleted.length === 0) throw new NotFoundException('Menu item not found');
    return { deleted: true };
  }

  private menuItemDto(item: typeof menuItems.$inferSelect) {
    return {
      id: item.id,
      name: item.name,
      price: toEgp(item.priceMinor),
      category: item.category,
      image: item.imageUrl,
      desc: item.description,
      isAvailable: item.isAvailable,
      discountPercent: item.discountPercent,
    };
  }

  private async linkAddonGroups(restaurantId: string, itemId: string, groupIds?: string[]) {
    if (!groupIds?.length) return;
    const groups = await this.db
      .select()
      .from(addonGroups)
      .where(and(inArray(addonGroups.id, groupIds), eq(addonGroups.restaurantId, restaurantId)));
    if (groups.length !== new Set(groupIds).size) {
      throw new BadRequestException('Add-on group does not belong to this restaurant');
    }
    await this.db
      .insert(menuItemAddonGroups)
      .values(groups.map((g) => ({ menuItemId: itemId, groupId: g.id })))
      .onConflictDoNothing();
  }

  async listAddonGroups(user: AuthenticatedUser, restaurantId: string) {
    await this.ownedRestaurant(user, restaurantId);
    const groups = await this.db
      .select()
      .from(addonGroups)
      .where(eq(addonGroups.restaurantId, restaurantId))
      .orderBy(addonGroups.createdAt);
    const options = groups.length
      ? await this.db
          .select()
          .from(addonOptions)
          .where(inArray(addonOptions.groupId, groups.map((g) => g.id)))
      : [];
    return groups.map((g) => ({
      id: g.id,
      name: g.name,
      isRequired: g.isRequired,
      minSelect: g.minSelect,
      maxSelect: g.maxSelect,
      options: options
        .filter((o) => o.groupId === g.id)
        .map((o) => ({ id: o.id, name: o.name, priceDelta: toEgp(o.priceDeltaMinor) })),
    }));
  }

  async createAddonGroup(user: AuthenticatedUser, restaurantId: string, dto: AddonGroupDto) {
    await this.ownedRestaurant(user, restaurantId);
    if (!dto.options?.length) throw new BadRequestException('Add at least one option');
    const maxSelect = dto.maxSelect ?? 1;
    const minSelect = dto.isRequired ? Math.max(1, dto.minSelect ?? 1) : (dto.minSelect ?? 0);
    if (minSelect > maxSelect) throw new BadRequestException('minSelect cannot exceed maxSelect');
    const [group] = await this.db
      .insert(addonGroups)
      .values({
        restaurantId,
        name: dto.name,
        isRequired: dto.isRequired ?? false,
        minSelect,
        maxSelect,
      })
      .returning();
    await this.db.insert(addonOptions).values(
      dto.options.map((o) => ({
        groupId: group.id,
        name: o.name,
        priceDeltaMinor: toMinor(o.priceDelta ?? 0),
      })),
    );
    const [created] = await this.listAddonGroups(user, restaurantId).then((all) =>
      all.filter((g) => g.id === group.id),
    );
    return created;
  }

  async deleteAddonGroup(user: AuthenticatedUser, restaurantId: string, groupId: string) {
    await this.ownedRestaurant(user, restaurantId);
    const deleted = await this.db
      .delete(addonGroups)
      .where(and(eq(addonGroups.id, groupId), eq(addonGroups.restaurantId, restaurantId)))
      .returning();
    if (deleted.length === 0) throw new NotFoundException('Add-on group not found');
    return { deleted: true };
  }

  /** Owner/admin image upload: base64 data URL, stored under backend/uploads. */
  async uploadImage(user: AuthenticatedUser, dataUrl: string) {
    this.assertActive(user);
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl ?? '');
    if (!match) throw new BadRequestException('Upload a PNG, JPG or WebP image');
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 2 * 1024 * 1024) {
      throw new BadRequestException('Image must be under 2MB');
    }
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const filename = `${randomUUID()}.${ext}`;
    const dir = join(process.cwd(), 'uploads');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, filename), buffer);
    return { url: `/uploads/${filename}` };
  }

  async addOffer(user: AuthenticatedUser, restaurantId: string, dto: OfferDto) {
    await this.ownedRestaurant(user, restaurantId);
    if (dto.discountedPrice > dto.originalPrice) {
      throw new BadRequestException('Discounted price cannot exceed original price');
    }
    const [offer] = await this.db
      .insert(offers)
      .values({
        restaurantId,
        name: dto.name,
        description: dto.description,
        imageUrl: dto.image,
        originalPriceMinor: toMinor(dto.originalPrice),
        priceMinor: toMinor(dto.discountedPrice),
        includedItems: dto.items ?? [],
        options: dto.options ?? {},
        isActive: dto.isActive ?? true,
      })
      .returning();
    return this.offerDto(offer);
  }

  async updateOffer(user: AuthenticatedUser, restaurantId: string, offerId: string, dto: OfferDto) {
    await this.ownedRestaurant(user, restaurantId);
    const [updated] = await this.db
      .update(offers)
      .set({
        name: dto.name,
        description: dto.description,
        imageUrl: dto.image,
        originalPriceMinor: toMinor(dto.originalPrice),
        priceMinor: toMinor(dto.discountedPrice),
        includedItems: dto.items ?? [],
        options: dto.options ?? {},
        isActive: dto.isActive,
      })
      .where(and(eq(offers.id, offerId), eq(offers.restaurantId, restaurantId)))
      .returning();
    if (!updated) throw new NotFoundException('Offer not found');
    return this.offerDto(updated);
  }

  async deleteOffer(user: AuthenticatedUser, restaurantId: string, offerId: string) {
    await this.ownedRestaurant(user, restaurantId);
    const deleted = await this.db
      .delete(offers)
      .where(and(eq(offers.id, offerId), eq(offers.restaurantId, restaurantId)))
      .returning();
    if (deleted.length === 0) throw new NotFoundException('Offer not found');
    return { deleted: true };
  }

  private offerDto(offer: typeof offers.$inferSelect) {
    return {
      id: offer.id,
      name: offer.name,
      description: offer.description,
      image: offer.imageUrl,
      originalPrice: toEgp(offer.originalPriceMinor),
      discountedPrice: toEgp(offer.priceMinor),
      items: offer.includedItems,
      options: offer.options,
      isActive: offer.isActive,
    };
  }

  // ---------- owner: monthly report (SQL aggregates, not client math) ----------

  // ---------- growth: subscriptions, riders, reports, insights ----------

  private planDto(plan: typeof subscriptionPlans.$inferSelect) {
    return {
      id: plan.id,
      name: plan.name,
      price: toEgp(plan.priceMinor),
      periodDays: plan.periodDays,
      maxMenuItems: plan.maxMenuItems,
      maxRestaurantRiders: plan.maxRestaurantRiders,
      promoted: plan.promoted,
      description: plan.description,
    };
  }

  async listPlans() {
    const rows = await this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.isActive, true))
      .orderBy(subscriptionPlans.sortOrder);
    return rows.map((p) => this.planDto(p));
  }

  /** Active subscription plan, or the Free plan when none/expired. */
  async currentPlan(restaurantId: string) {
    const [sub] = await this.db
      .select({ sub: restaurantSubscriptions, plan: subscriptionPlans })
      .from(restaurantSubscriptions)
      .innerJoin(subscriptionPlans, eq(restaurantSubscriptions.planId, subscriptionPlans.id))
      .where(
        and(
          eq(restaurantSubscriptions.restaurantId, restaurantId),
          eq(restaurantSubscriptions.status, 'ACTIVE'),
          gt(restaurantSubscriptions.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(restaurantSubscriptions.startsAt))
      .limit(1);
    if (sub) return sub.plan;
    const [free] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.id, 'free'))
      .limit(1);
    return free ?? {
      id: 'free', name: 'Free', priceMinor: 0, periodDays: 30,
      maxMenuItems: 20, maxRestaurantRiders: 2, promoted: false,
      description: '', isActive: true, sortOrder: 0,
    };
  }

  async subscription(user: AuthenticatedUser, restaurantId: string) {
    await this.ownedRestaurant(user, restaurantId);
    const [sub] = await this.db
      .select({ sub: restaurantSubscriptions, plan: subscriptionPlans })
      .from(restaurantSubscriptions)
      .innerJoin(subscriptionPlans, eq(restaurantSubscriptions.planId, subscriptionPlans.id))
      .where(eq(restaurantSubscriptions.restaurantId, restaurantId))
      .orderBy(desc(restaurantSubscriptions.startsAt))
      .limit(1);
    const plan = await this.currentPlan(restaurantId);
    return {
      plan: this.planDto(plan),
      subscription: sub
        ? {
            id: sub.sub.id,
            planId: sub.sub.planId,
            status:
              sub.sub.status === 'ACTIVE' && sub.sub.expiresAt <= new Date()
                ? 'expired'
                : sub.sub.status.toLowerCase(),
            price: toEgp(sub.sub.priceMinor),
            startsAt: sub.sub.startsAt.toISOString(),
            expiresAt: sub.sub.expiresAt.toISOString(),
          }
        : null,
    };
  }

  /**
   * Subscribe for one period. Billing collection (Paymob) is recorded as the
   * plan price; until merchant billing is live this activates immediately and
   * the amount is owed/recorded — it never pretends a charge happened.
   */
  async subscribe(user: AuthenticatedUser, restaurantId: string, planId: string) {
    await this.ownedRestaurant(user, restaurantId);
    const [plan] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(and(eq(subscriptionPlans.id, planId), eq(subscriptionPlans.isActive, true)))
      .limit(1);
    if (!plan) throw new NotFoundException('Plan not found');
    await this.db
      .update(restaurantSubscriptions)
      .set({ status: 'CANCELLED', cancelledAt: new Date() })
      .where(
        and(
          eq(restaurantSubscriptions.restaurantId, restaurantId),
          eq(restaurantSubscriptions.status, 'ACTIVE'),
        ),
      );
    const expiresAt = new Date(Date.now() + plan.periodDays * 24 * 3600 * 1000);
    const [sub] = await this.db
      .insert(restaurantSubscriptions)
      .values({
        restaurantId,
        planId: plan.id,
        status: 'ACTIVE',
        priceMinor: plan.priceMinor,
        expiresAt,
      })
      .returning();
    return {
      plan: this.planDto(plan),
      subscription: {
        id: sub.id,
        planId: plan.id,
        status: 'active',
        price: toEgp(sub.priceMinor),
        startsAt: sub.startsAt.toISOString(),
        expiresAt: sub.expiresAt.toISOString(),
      },
    };
  }

  async cancelSubscription(user: AuthenticatedUser, restaurantId: string) {
    await this.ownedRestaurant(user, restaurantId);
    await this.db
      .update(restaurantSubscriptions)
      .set({ status: 'CANCELLED', cancelledAt: new Date() })
      .where(
        and(
          eq(restaurantSubscriptions.restaurantId, restaurantId),
          eq(restaurantSubscriptions.status, 'ACTIVE'),
        ),
      );
    return this.subscription(user, restaurantId);
  }

  async listRestaurantRiders(user: AuthenticatedUser, restaurantId: string) {
    await this.ownedRestaurant(user, restaurantId);
    const rows = await this.db
      .select({ profile: riderProfiles, fullName: users.fullName, email: users.email })
      .from(riderProfiles)
      .innerJoin(users, eq(riderProfiles.userId, users.id))
      .where(
        and(eq(riderProfiles.fleetType, 'RESTAURANT'), eq(riderProfiles.restaurantId, restaurantId)),
      );
    const plan = await this.currentPlan(restaurantId);
    return {
      limit: plan.maxRestaurantRiders,
      riders: rows.map((r) => ({
        userId: r.profile.userId,
        name: r.fullName,
        email: r.email,
        isAvailable: r.profile.isAvailable,
      })),
    };
  }

  async assignRestaurantRider(user: AuthenticatedUser, restaurantId: string, email: string) {
    await this.ownedRestaurant(user, restaurantId);
    const [rider] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!rider || rider.role !== 'RIDER') throw new NotFoundException('Rider account not found');
    if (rider.status !== 'ACTIVE') throw new ForbiddenException('Rider account is not approved yet');
    const plan = await this.currentPlan(restaurantId);
    const existing = await this.listRestaurantRiders(user, restaurantId);
    const already = existing.riders.some((r) => r.userId === rider.id);
    if (!already && plan.maxRestaurantRiders !== null && existing.riders.length >= plan.maxRestaurantRiders) {
      throw new ForbiddenException(
        `Your ${plan.name} plan allows ${plan.maxRestaurantRiders} restaurant riders — upgrade to add more`,
      );
    }
    await this.db
      .insert(riderProfiles)
      .values({ userId: rider.id, fleetType: 'RESTAURANT', restaurantId })
      .onConflictDoUpdate({
        target: riderProfiles.userId,
        set: { fleetType: 'RESTAURANT', restaurantId },
      });
    return this.listRestaurantRiders(user, restaurantId);
  }

  async removeRestaurantRider(user: AuthenticatedUser, restaurantId: string, riderUserId: string) {
    await this.ownedRestaurant(user, restaurantId);
    await this.db
      .update(riderProfiles)
      .set({ fleetType: 'PLATFORM', restaurantId: null })
      .where(
        and(
          eq(riderProfiles.userId, riderUserId),
          eq(riderProfiles.fleetType, 'RESTAURANT'),
          eq(riderProfiles.restaurantId, restaurantId),
        ),
      );
    return this.listRestaurantRiders(user, restaurantId);
  }

  /** Sales summary for the last N days, from real orders only. */
  async salesSummary(user: AuthenticatedUser, restaurantId: string, days = 30) {
    await this.ownedRestaurant(user, restaurantId);
    const from = new Date(Date.now() - days * 24 * 3600 * 1000);
    const inPeriod = and(eq(orders.restaurantId, restaurantId), gte(orders.placedAt, from));
    const rows = await this.db.select().from(orders).where(inPeriod);
    const live = rows.filter((o) => o.status !== 'CANCELLED');
    const delivered = rows.filter((o) => o.status === 'DELIVERED');
    const cancelled = rows.filter((o) => o.status === 'CANCELLED');
    const revenueMinor = live.reduce((s, o) => s + o.totalMinor, 0);
    // Platform delivery cost the restaurant bears: 25 EGP per non-own-rider order.
    const restaurant = await this.ownedRestaurant(user, restaurantId);
    const platformOrders = restaurant.deliveryMode === 'OWN' ? 0 : live.length;
    const topItems = await this.db
      .select({
        name: orderItems.nameSnapshot,
        quantity: sum(orderItems.quantity),
        revenueMinor: sum(sql`${orderItems.unitPriceMinor} * ${orderItems.quantity}`),
      })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .where(and(inPeriod, sql`${orders.status} <> 'CANCELLED'`))
      .groupBy(orderItems.nameSnapshot)
      .orderBy(desc(sum(orderItems.quantity)))
      .limit(5);
    const byHour = new Array(24).fill(0) as number[];
    for (const o of live) byHour[o.placedAt.getHours()] += 1;
    const peakHour = byHour.indexOf(Math.max(...byHour));
    const customers = new Set(live.map((o) => o.customerId));
    return {
      days,
      totalOrders: rows.length,
      deliveredOrders: delivered.length,
      cancelledOrders: cancelled.length,
      cancellationRate: rows.length ? Math.round((cancelled.length / rows.length) * 100) : 0,
      revenue: toEgp(revenueMinor),
      averageOrder: live.length ? toEgp(Math.round(revenueMinor / live.length)) : 0,
      uniqueCustomers: customers.size,
      repeatCustomers: live.length - customers.size,
      platformDeliveryCost: platformOrders * 25,
      peakHour: live.length ? peakHour : null,
      peakHourOrders: live.length ? byHour[peakHour] : 0,
      topItems: topItems.map((t) => ({
        name: t.name,
        quantity: Number(t.quantity ?? 0),
        revenue: toEgp(Number(t.revenueMinor ?? 0)),
      })),
    };
  }

  /**
   * Data-based suggestions: transparent rules over the restaurant's real
   * sales/ratings, each carrying the evidence numbers behind it.
   */
  async insights(user: AuthenticatedUser, restaurantId: string) {
    const summary = await this.salesSummary(user, restaurantId, 30);
    const items = await this.db
      .select()
      .from(menuItems)
      .where(eq(menuItems.restaurantId, restaurantId));
    const suggestions: { title: string; detail: string; evidence: string }[] = [];

    if (summary.totalOrders === 0) {
      suggestions.push({
        title: 'No orders yet in the last 30 days',
        detail: 'Add a combo offer and a discount on a signature item, then consider a Pro subscription for promoted placement.',
        evidence: '0 orders in 30 days',
      });
    }
    if (summary.cancellationRate >= 15) {
      suggestions.push({
        title: 'Cancellations are high',
        detail: 'Check preparation times and item availability — customers cancel when orders stall.',
        evidence: `${summary.cancellationRate}% of orders cancelled (${summary.cancelledOrders}/${summary.totalOrders})`,
      });
    }
    if (summary.peakHour !== null && summary.peakHourOrders >= 3) {
      suggestions.push({
        title: `Peak demand around ${summary.peakHour}:00`,
        detail: 'Make sure your riders are available and the kitchen is staffed before this hour.',
        evidence: `${summary.peakHourOrders} orders placed in that hour over 30 days`,
      });
    }
    const top = summary.topItems[0];
    if (top) {
      suggestions.push({
        title: `"${top.name}" is your best seller`,
        detail: 'Feature it in a combo offer and protect its quality — it drives your revenue.',
        evidence: `${top.quantity} sold, ${top.revenue} EGP in 30 days`,
      });
    }
    const poorlyRated = items.filter((i) => i.ratingCount >= 3 && i.ratingAverage < 3.5);
    for (const item of poorlyRated.slice(0, 2)) {
      suggestions.push({
        title: `"${item.name}" ratings need attention`,
        detail: 'Verified buyers rate it low — review the recipe/portion or reprice it.',
        evidence: `${item.ratingAverage}★ from ${item.ratingCount} verified ratings`,
      });
    }
    const noDiscount = items.filter((i) => i.discountPercent === 0 && i.isAvailable);
    if (summary.totalOrders > 0 && noDiscount.length === items.length && items.length > 0) {
      suggestions.push({
        title: 'No item discounts running',
        detail: 'A 10–20% discount on one popular item usually lifts order volume; set it from the Menu tab.',
        evidence: `0 of ${items.length} items discounted`,
      });
    }
    if (summary.repeatCustomers > 0) {
      suggestions.push({
        title: 'You have repeat customers',
        detail: 'A site promo code for returning customers can turn repeats into a habit.',
        evidence: `${summary.repeatCustomers} repeat orders from ${summary.uniqueCustomers} customers`,
      });
    }
    const plan = await this.currentPlan(restaurantId);
    if (!plan.promoted && summary.totalOrders > 0) {
      suggestions.push({
        title: 'You are not promoted on the home page',
        detail: 'Pro/Premium plans place your restaurant first with a promoted badge.',
        evidence: `Current plan: ${plan.name}`,
      });
    }
    return { summary, suggestions };
  }

  async monthlyReport(user: AuthenticatedUser, restaurantId: string, year: number, month: number) {
    await this.ownedRestaurant(user, restaurantId);
    const from = new Date(Date.UTC(year, month - 1, 1));
    const to = new Date(Date.UTC(year, month, 1));
    const inPeriod = and(
      eq(orders.restaurantId, restaurantId),
      gte(orders.placedAt, from),
      lt(orders.placedAt, to),
      sql`${orders.status} <> 'CANCELLED'`,
    );

    const [totals] = await this.db
      .select({
        totalOrders: count(),
        revenueMinor: sum(orders.totalMinor),
        avgMinor: avg(orders.totalMinor),
      })
      .from(orders)
      .where(inPeriod);

    const categoryRows = await this.db
      .select({
        category: sql<string>`COALESCE(${menuItems.category}, 'Offers')`,
        itemCount: sum(orderItems.quantity),
        revenueMinor: sum(sql`${orderItems.unitPriceMinor} * ${orderItems.quantity}`),
      })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .leftJoin(menuItems, eq(orderItems.menuItemId, menuItems.id))
      .where(inPeriod)
      .groupBy(sql`COALESCE(${menuItems.category}, 'Offers')`);

    const categoryStats: Record<string, { count: number; revenue: number }> = {};
    for (const row of categoryRows) {
      categoryStats[row.category] = {
        count: Number(row.itemCount ?? 0),
        revenue: toEgp(Number(row.revenueMinor ?? 0)),
      };
    }

    const delivered = await this.db
      .select({ value: count() })
      .from(orders)
      .where(and(inPeriod, eq(orders.status, 'DELIVERED')));

    return {
      period: `${year}-${String(month).padStart(2, '0')}`,
      totalRevenue: toEgp(Number(totals.revenueMinor ?? 0)),
      totalOrders: totals.totalOrders,
      deliveredOrders: delivered[0].value,
      averageOrderValue: toEgp(Math.round(Number(totals.avgMinor ?? 0))),
      categoryStats,
    };
  }

  // ---------- admin ----------

  async listUsers(status?: string) {
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        phone: users.phone,
        role: users.role,
        status: users.status,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(status ? eq(users.status, status as never) : undefined)
      .orderBy(desc(users.createdAt))
      .limit(200);
    return rows;
  }

  async setUserStatus(userId: string, status: 'ACTIVE' | 'PENDING_APPROVAL' | 'SUSPENDED') {
    const [updated] = await this.db
      .update(users)
      .set({ status })
      .where(eq(users.id, userId))
      .returning({ id: users.id, email: users.email, role: users.role, status: users.status });
    if (!updated) throw new NotFoundException('User not found');
    await this.db.insert(notifications).values({
      userId,
      type: 'account.status',
      title: `Account ${status.toLowerCase().replace('_', ' ')}`,
    });
    return updated;
  }

  async restaurantsWithOwners() {
    const rows = await this.db
      .select({ restaurant: restaurants, ownerEmail: users.email, ownerName: users.fullName })
      .from(restaurants)
      .leftJoin(users, eq(restaurants.ownerId, users.id))
      .orderBy(desc(restaurants.createdAt));
    return rows.map(({ restaurant, ownerEmail, ownerName }) => ({
      ...this.restaurantSummary(restaurant),
      owner: restaurant.ownerId
        ? { id: restaurant.ownerId, email: ownerEmail, fullName: ownerName }
        : null,
    }));
  }

  async assignOwner(restaurantId: string, dto: AssignOwnerDto) {
    let ownerId = dto.ownerId;
    if (!ownerId && dto.email) {
      const [owner] = await this.db
        .select()
        .from(users)
        .where(eq(users.email, dto.email.trim().toLowerCase()))
        .limit(1);
      if (!owner) throw new NotFoundException('Owner account not found');
      ownerId = owner.id;
    }
    if (!ownerId) throw new BadRequestException('ownerId or email is required');
    const [owner] = await this.db.select().from(users).where(eq(users.id, ownerId)).limit(1);
    if (!owner || owner.role !== 'OWNER') {
      throw new BadRequestException('Assigned user must have the OWNER role');
    }
    const [updated] = await this.db
      .update(restaurants)
      .set({ ownerId })
      .where(eq(restaurants.id, restaurantId))
      .returning();
    if (!updated) throw new NotFoundException('Restaurant not found');
    return this.restaurantSummary(updated);
  }

  async removeOwner(restaurantId: string) {
    const [updated] = await this.db
      .update(restaurants)
      .set({ ownerId: null })
      .where(eq(restaurants.id, restaurantId))
      .returning();
    if (!updated) throw new NotFoundException('Restaurant not found');
    return this.restaurantSummary(updated);
  }

  async setRestaurantStatus(restaurantId: string, status: 'PENDING' | 'APPROVED' | 'SUSPENDED') {
    const [updated] = await this.db
      .update(restaurants)
      .set({ status })
      .where(eq(restaurants.id, restaurantId))
      .returning();
    if (!updated) throw new NotFoundException('Restaurant not found');
    if (updated.ownerId) {
      await this.db.insert(notifications).values({
        userId: updated.ownerId,
        type: 'restaurant.status',
        title: `${updated.name} ${status.toLowerCase()}`,
      });
    }
    return this.restaurantSummary(updated);
  }

  // ---------- reviews + ratings ----------

  /** Distinct menu items the customer actually received from a restaurant. */
  private async deliveredItemIds(userId: string, restaurantId: string): Promise<Set<string>> {
    const rows = await this.db
      .selectDistinct({ menuItemId: orderItems.menuItemId })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .where(
        and(
          eq(orders.customerId, userId),
          eq(orders.restaurantId, restaurantId),
          eq(orders.status, 'DELIVERED'),
        ),
      );
    return new Set(rows.map((r) => r.menuItemId).filter((id): id is string => Boolean(id)));
  }

  /**
   * Verified-rating eligibility for the menu page: which items this customer
   * may rate (delivered purchase, not yet rated), and whether they may rate
   * the restaurant (3+ distinct delivered items, once per user).
   */
  async ratingEligibility(user: AuthenticatedUser, restaurantId: string) {
    const [restaurant] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    if (!restaurant) throw new NotFoundException('Restaurant not found');
    const delivered = await this.deliveredItemIds(user.id, restaurantId);
    const myItemRatings = await this.db
      .select()
      .from(menuItemRatings)
      .where(
        and(eq(menuItemRatings.userId, user.id), eq(menuItemRatings.restaurantId, restaurantId)),
      );
    const ratedByItem = new Map(myItemRatings.map((r) => [r.menuItemId, r]));
    const [existingReview] = await this.db
      .select()
      .from(reviews)
      .where(and(eq(reviews.userId, user.id), eq(reviews.restaurantId, restaurantId)))
      .limit(1);
    const items = await this.db
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(eq(menuItems.restaurantId, restaurantId));
    return {
      restaurantId,
      distinctDeliveredItems: delivered.size,
      requiredDistinctItems: 3,
      canReviewRestaurant: delivered.size >= 3 && !existingReview,
      alreadyReviewedRestaurant: Boolean(existingReview),
      items: items.map((item) => ({
        menuItemId: item.id,
        verifiedPurchase: delivered.has(item.id),
        canRate: delivered.has(item.id) && !ratedByItem.has(item.id),
        myRating: ratedByItem.get(item.id)?.rating ?? null,
      })),
    };
  }

  /** Rate one menu item: verified delivered purchase only, once per user. */
  async addItemRating(user: AuthenticatedUser, menuItemId: string, dto: ReviewDto) {
    const [item] = await this.db
      .select()
      .from(menuItems)
      .where(eq(menuItems.id, menuItemId))
      .limit(1);
    if (!item) throw new NotFoundException('Menu item not found');
    const [purchase] = await this.db
      .select({ orderId: orders.id })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .where(
        and(
          eq(orders.customerId, user.id),
          eq(orders.status, 'DELIVERED'),
          eq(orderItems.menuItemId, menuItemId),
        ),
      )
      .limit(1);
    if (!purchase) {
      throw new ForbiddenException('Only verified buyers who received this item can rate it');
    }
    const [rating] = await this.db
      .insert(menuItemRatings)
      .values({
        menuItemId,
        restaurantId: item.restaurantId,
        userId: user.id,
        orderId: purchase.orderId,
        rating: dto.rating,
        comment: dto.comment,
      })
      .onConflictDoNothing()
      .returning();
    if (!rating) throw new ConflictException('You already rated this item');
    const [agg] = await this.db
      .select({ avgRating: avg(menuItemRatings.rating), total: count() })
      .from(menuItemRatings)
      .where(eq(menuItemRatings.menuItemId, menuItemId));
    const ratingAverage = Math.round(Number(agg.avgRating ?? dto.rating) * 10) / 10;
    await this.db
      .update(menuItems)
      .set({ ratingAverage, ratingCount: agg.total })
      .where(eq(menuItems.id, menuItemId));
    return {
      id: rating.id,
      menuItemId,
      rating: rating.rating,
      comment: rating.comment,
      verifiedPurchase: true,
      itemRatingAverage: ratingAverage,
      itemRatingCount: agg.total,
    };
  }

  async addReview(user: AuthenticatedUser, restaurantId: string, dto: ReviewDto) {
    const delivered = await this.deliveredItemIds(user.id, restaurantId);
    if (delivered.size < 3) {
      throw new ForbiddenException(
        `You can review this restaurant after trying 3 different items (you have tried ${delivered.size})`,
      );
    }
    const [existing] = await this.db
      .select()
      .from(reviews)
      .where(and(eq(reviews.userId, user.id), eq(reviews.restaurantId, restaurantId)))
      .limit(1);
    if (existing) throw new ConflictException('You already reviewed this restaurant');

    const [review] = await this.db
      .insert(reviews)
      .values({ userId: user.id, restaurantId, rating: dto.rating, comment: dto.comment })
      .returning();

    const [agg] = await this.db
      .select({ avgRating: avg(reviews.rating), total: count() })
      .from(reviews)
      .where(eq(reviews.restaurantId, restaurantId));
    await this.db
      .update(restaurants)
      .set({
        ratingAverage: Math.round(Number(agg.avgRating ?? dto.rating) * 10) / 10,
        ratingCount: agg.total,
      })
      .where(eq(restaurants.id, restaurantId));

    return { id: review.id, rating: review.rating, comment: review.comment, verifiedPurchase: true };
  }

  async addRating(user: AuthenticatedUser, dto: RatingDto) {
    const [order] = await this.db.select().from(orders).where(eq(orders.id, dto.orderId)).limit(1);
    if (!order || order.customerId !== user.id) throw new NotFoundException('Order not found');
    if (order.status !== 'DELIVERED') {
      throw new BadRequestException('Only delivered orders can be rated');
    }
    const [rating] = await this.db
      .insert(ratings)
      .values({
        orderId: order.id,
        userId: user.id,
        target: dto.target.toUpperCase() as 'RESTAURANT' | 'RIDER' | 'FOOD',
        score: dto.score,
        comment: dto.comment,
      })
      .onConflictDoNothing()
      .returning();
    if (!rating) throw new ConflictException('This order was already rated for that target');
    return { id: rating.id, target: dto.target, score: rating.score };
  }

  async myRatings(user: AuthenticatedUser) {
    const rows = await this.db
      .select()
      .from(ratings)
      .where(eq(ratings.userId, user.id))
      .orderBy(desc(ratings.createdAt));
    return rows.map((r) => ({
      id: r.id,
      orderId: r.orderId,
      target: r.target.toLowerCase(),
      score: r.score,
      comment: r.comment,
    }));
  }

  // ---------- favourites + notifications ----------

  async listFavourites(user: AuthenticatedUser) {
    const rows = await this.db
      .select({ restaurantId: favourites.restaurantId })
      .from(favourites)
      .where(eq(favourites.userId, user.id));
    return rows.map((r) => r.restaurantId);
  }

  async addFavourite(user: AuthenticatedUser, restaurantId: string) {
    const [restaurant] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    if (!restaurant) throw new NotFoundException('Restaurant not found');
    await this.db
      .insert(favourites)
      .values({ userId: user.id, restaurantId })
      .onConflictDoNothing();
    return this.listFavourites(user);
  }

  async removeFavourite(user: AuthenticatedUser, restaurantId: string) {
    await this.db
      .delete(favourites)
      .where(and(eq(favourites.userId, user.id), eq(favourites.restaurantId, restaurantId)));
    return this.listFavourites(user);
  }

  async listNotifications(user: AuthenticatedUser) {
    const rows = await this.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, user.id))
      .orderBy(desc(notifications.createdAt))
      .limit(50);
    return rows.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      data: n.data,
      read: n.readAt !== null,
      createdAt: n.createdAt.toISOString(),
    }));
  }

  async markNotificationRead(user: AuthenticatedUser, id: string) {
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.id, id), eq(notifications.userId, user.id)));
    return { read: true };
  }

  async markAllNotificationsRead(user: AuthenticatedUser) {
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(eq(notifications.userId, user.id));
    return { read: true };
  }
}
