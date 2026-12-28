import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { and, avg, count, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { AuthenticatedUser } from '../auth/auth.types';
import { DB, type Db } from '../db/db.module';
import {
  deliveries,
  dispatchOffers,
  ratings,
  notifications,
  orders,
  restaurants,
  riderProfiles,
  users,
} from '../db/schema';

const OFFER_SECONDS = Number(process.env.DISPATCH_OFFER_SECONDS ?? 60);

export function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/**
 * Auto-dispatch: when an order becomes READY_FOR_PICKUP the system offers it
 * to the best rider — restaurant-employed riders first, then platform riders —
 * ranked by distance to the restaurant and current load. An offer expires
 * after DISPATCH_OFFER_SECONDS (default 60) or on rejection, and the next
 * candidate is offered automatically. Riders who rejected/expired an order
 * are never re-offered it.
 */
@Injectable()
export class DispatchService {
  private readonly logger = new Logger(DispatchService.name);
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly events: EventEmitter2,
  ) {}

  async ensureProfile(userId: string) {
    const [profile] = await this.db
      .insert(riderProfiles)
      .values({ userId })
      .onConflictDoNothing()
      .returning();
    if (profile) return profile;
    const [existing] = await this.db
      .select()
      .from(riderProfiles)
      .where(eq(riderProfiles.userId, userId))
      .limit(1);
    return existing;
  }

  async getProfile(user: AuthenticatedUser) {
    const profile = await this.ensureProfile(user.id);
    return { ...this.profileDto(profile), ...(await this.riderGameStats(user.id)) };
  }

  async updateProfile(
    user: AuthenticatedUser,
    dto: { isAvailable?: boolean; maxActiveOrders?: number },
  ) {
    await this.ensureProfile(user.id);
    const [profile] = await this.db
      .update(riderProfiles)
      .set({
        isAvailable: dto.isAvailable,
        maxActiveOrders: dto.maxActiveOrders,
      })
      .where(eq(riderProfiles.userId, user.id))
      .returning();
    // Becoming available may unblock orders waiting for a rider.
    if (dto.isAvailable) await this.dispatchWaitingOrders();
    return { ...this.profileDto(profile), ...(await this.riderGameStats(user.id)) };
  }

  private profileDto(profile: typeof riderProfiles.$inferSelect) {
    return {
      fleetType: profile.fleetType.toLowerCase(),
      restaurantId: profile.restaurantId,
      isAvailable: profile.isAvailable,
      maxActiveOrders: profile.maxActiveOrders,
      lastLatitude: profile.lastLatitude,
      lastLongitude: profile.lastLongitude,
      lastLocationAt: profile.lastLocationAt?.toISOString() ?? null,
    };
  }

  @OnEvent('order.ready')
  async onOrderReady(event: { orderId: string }) {
    await this.dispatchOrder(event.orderId);
  }

  /** Offer every READY order that currently has no live offer. */
  async dispatchWaitingOrders() {
    const waiting = await this.db
      .select({ id: orders.id })
      .from(orders)
      .innerJoin(deliveries, eq(deliveries.orderId, orders.id))
      .where(
        and(
          eq(orders.status, 'READY_FOR_PICKUP'),
          eq(deliveries.status, 'UNASSIGNED'),
          isNull(deliveries.riderId),
        ),
      )
      .limit(50);
    for (const order of waiting) await this.dispatchOrder(order.id);
  }

  async dispatchOrder(orderId: string): Promise<boolean> {
    await this.expireStaleOffers(orderId);
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order || order.status !== 'READY_FOR_PICKUP') return false;
    const [delivery] = await this.db
      .select()
      .from(deliveries)
      .where(eq(deliveries.orderId, orderId))
      .limit(1);
    if (!delivery || delivery.riderId || delivery.status === 'OFFERED') return false;

    const [restaurant] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, order.restaurantId))
      .limit(1);

    const previous = await this.db
      .select({ riderId: dispatchOffers.riderId })
      .from(dispatchOffers)
      .where(
        and(
          eq(dispatchOffers.orderId, orderId),
          inArray(dispatchOffers.status, ['REJECTED', 'EXPIRED']),
        ),
      );
    const excluded = new Set(previous.map((p) => p.riderId));

    const candidates = await this.db
      .select({ user: users, profile: riderProfiles })
      .from(riderProfiles)
      .innerJoin(users, eq(users.id, riderProfiles.userId))
      .where(
        and(
          eq(riderProfiles.isAvailable, true),
          eq(users.role, 'RIDER'),
          eq(users.status, 'ACTIVE'),
          restaurant?.deliveryMode === 'OWN'
            ? and(
                eq(riderProfiles.fleetType, 'RESTAURANT'),
                eq(riderProfiles.restaurantId, order.restaurantId),
              )
            : restaurant?.deliveryMode === 'PLATFORM'
              ? eq(riderProfiles.fleetType, 'PLATFORM')
              : or(
                  eq(riderProfiles.fleetType, 'PLATFORM'),
                  and(
                    eq(riderProfiles.fleetType, 'RESTAURANT'),
                    eq(riderProfiles.restaurantId, order.restaurantId),
                  ),
                ),
        ),
      );

    const scored: { riderId: string; distanceKm: number | null; score: number }[] = [];
    for (const { user, profile } of candidates) {
      if (excluded.has(user.id)) continue;
      const [{ value: active }] = await this.db
        .select({ value: count() })
        .from(deliveries)
        .where(
          and(
            eq(deliveries.riderId, user.id),
            inArray(deliveries.status, ['ASSIGNED', 'PICKED_UP']),
          ),
        );
      if (active >= profile.maxActiveOrders) continue;
      const distanceKm =
        restaurant?.latitude != null &&
        restaurant?.longitude != null &&
        profile.lastLatitude != null &&
        profile.lastLongitude != null
          ? haversineKm(
              { lat: restaurant.latitude, lng: restaurant.longitude },
              { lat: profile.lastLatitude, lng: profile.lastLongitude },
            )
          : null;
      const game = await this.riderGameStats(user.id);
      // Lower is better: distance dominates, load penalises, the restaurant's
      // own riders get a head start. Gamification: proven riders (level,
      // rating, speed) are preferred, especially for high-value orders.
      const highValue = order.totalMinor >= 300_00;
      const gameBonus =
        game.levelIndex * (highValue ? 0.9 : 0.35) +
        Math.max(0, game.averageRating - 4) * (highValue ? 1.2 : 0.5) +
        (game.avgDeliveryMinutes != null && game.avgDeliveryMinutes < 25 ? 0.4 : 0);
      const score =
        (distanceKm ?? 8) + active * 3 - (profile.fleetType === 'RESTAURANT' ? 2.5 : 0) - gameBonus;
      scored.push({ riderId: user.id, distanceKm, score });
    }
    scored.sort((a, b) => a.score - b.score);
    const best = scored[0];
    if (!best) {
      this.logger.log(`No rider available yet for order ${order.orderNumber}`);
      return false;
    }

    const expiresAt = new Date(Date.now() + OFFER_SECONDS * 1000);
    const [offer] = await this.db
      .insert(dispatchOffers)
      .values({
        orderId,
        riderId: best.riderId,
        distanceKm: best.distanceKm,
        score: best.score,
        expiresAt,
      })
      .returning();
    const claimed = await this.db
      .update(deliveries)
      .set({
        status: 'OFFERED',
        offeredRiderId: best.riderId,
        offerExpiresAt: expiresAt,
        dispatchAttempts: delivery.dispatchAttempts + 1,
      })
      .where(and(eq(deliveries.orderId, orderId), isNull(deliveries.riderId)))
      .returning();
    if (claimed.length === 0) {
      await this.db
        .update(dispatchOffers)
        .set({ status: 'EXPIRED', respondedAt: new Date() })
        .where(eq(dispatchOffers.id, offer.id));
      return false;
    }

    await this.db.insert(notifications).values({
      userId: best.riderId,
      type: 'dispatch.offer',
      title: `New delivery offer: order ${order.orderNumber}`,
      data: { orderId, offerId: offer.id, expiresAt: expiresAt.toISOString() },
    });
    this.events.emit('dispatch.offer', {
      userId: best.riderId,
      orderId,
      orderNumber: order.orderNumber,
      offerId: offer.id,
      expiresAt: expiresAt.toISOString(),
      distanceKm: best.distanceKm,
    });
    const timer = setTimeout(() => {
      void this.expireOffer(offer.id).catch((e) => this.logger.warn(String(e)));
    }, OFFER_SECONDS * 1000);
    timer.unref?.();
    this.timers.set(offer.id, timer);
    return true;
  }

  async expireStaleOffers(orderId?: string) {
    const stale = await this.db
      .select()
      .from(dispatchOffers)
      .where(
        and(
          eq(dispatchOffers.status, 'OFFERED'),
          lt(dispatchOffers.expiresAt, new Date()),
          orderId ? eq(dispatchOffers.orderId, orderId) : undefined,
        ),
      );
    for (const offer of stale) await this.expireOffer(offer.id, false);
    const affected = [...new Set(stale.map((o) => o.orderId))];
    for (const id of affected) {
      if (id !== orderId) await this.dispatchOrder(id);
    }
  }

  private async expireOffer(offerId: string, redispatch = true) {
    const timer = this.timers.get(offerId);
    if (timer) clearTimeout(timer);
    this.timers.delete(offerId);
    const [offer] = await this.db
      .update(dispatchOffers)
      .set({ status: 'EXPIRED', respondedAt: new Date() })
      .where(and(eq(dispatchOffers.id, offerId), eq(dispatchOffers.status, 'OFFERED')))
      .returning();
    if (!offer) return;
    await this.db
      .update(deliveries)
      .set({ status: 'UNASSIGNED', offeredRiderId: null, offerExpiresAt: null })
      .where(
        and(
          eq(deliveries.orderId, offer.orderId),
          eq(deliveries.offeredRiderId, offer.riderId),
          eq(deliveries.status, 'OFFERED'),
        ),
      );
    if (redispatch) await this.dispatchOrder(offer.orderId);
  }

  /**
   * Rider gamification: level from completed tasks, verified badge, customer
   * rating and average delivery speed. Higher level/rating/speed earns
   * priority for higher-value orders in dispatch scoring.
   */
  async riderGameStats(riderId: string) {
    const [done] = await this.db
      .select({
        completed: count(),
        avgMinutes: avg(
          sql`EXTRACT(EPOCH FROM (${deliveries.deliveredAt} - ${deliveries.pickedUpAt})) / 60`,
        ),
      })
      .from(deliveries)
      .where(and(eq(deliveries.riderId, riderId), eq(deliveries.status, 'DELIVERED')));
    const [ratingAgg] = await this.db
      .select({ average: avg(ratings.score), total: count() })
      .from(ratings)
      .innerJoin(deliveries, eq(ratings.orderId, deliveries.orderId))
      .where(and(eq(deliveries.riderId, riderId), eq(ratings.target, 'RIDER')));
    const completed = done.completed;
    const averageRating = ratingAgg.average ? Math.round(Number(ratingAgg.average) * 10) / 10 : 0;
    const levels = [
      { name: 'Bronze', at: 0 },
      { name: 'Silver', at: 25 },
      { name: 'Gold', at: 100 },
      { name: 'Elite', at: 300 },
    ];
    let levelIndex = 0;
    levels.forEach((level, i) => { if (completed >= level.at) levelIndex = i; });
    const next = levels[levelIndex + 1] ?? null;
    return {
      completedDeliveries: completed,
      averageRating,
      ratingCount: ratingAgg.total,
      avgDeliveryMinutes: done.avgMinutes ? Math.round(Number(done.avgMinutes)) : null,
      level: levels[levelIndex].name,
      levelIndex,
      nextLevel: next?.name ?? null,
      deliveriesToNextLevel: next ? next.at - completed : 0,
      verifiedBadge: completed >= 50 && averageRating >= 4.5,
    };
  }

  async acceptOffer(user: AuthenticatedUser, orderId: string) {
    await this.expireStaleOffers(orderId);
    const [offer] = await this.db
      .select()
      .from(dispatchOffers)
      .where(
        and(
          eq(dispatchOffers.orderId, orderId),
          eq(dispatchOffers.riderId, user.id),
          eq(dispatchOffers.status, 'OFFERED'),
        ),
      )
      .limit(1);
    if (!offer) {
      throw new ForbiddenException('This delivery was not offered to you (or the offer expired)');
    }
    const claimed = await this.db
      .update(deliveries)
      .set({
        riderId: user.id,
        status: 'ASSIGNED',
        acceptedAt: new Date(),
        offeredRiderId: null,
        offerExpiresAt: null,
      })
      .where(
        and(
          eq(deliveries.orderId, orderId),
          eq(deliveries.offeredRiderId, user.id),
          eq(deliveries.status, 'OFFERED'),
          isNull(deliveries.riderId),
        ),
      )
      .returning();
    if (claimed.length === 0) {
      throw new ConflictException('This delivery is no longer available');
    }
    await this.db
      .update(dispatchOffers)
      .set({ status: 'ACCEPTED', respondedAt: new Date() })
      .where(eq(dispatchOffers.id, offer.id));

    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (order) {
      await this.db.insert(notifications).values({
        userId: order.customerId,
        type: 'delivery.assigned',
        title: `Rider assigned to order ${order.orderNumber}`,
        data: { orderId },
      });
      this.events.emit('notification.created', {
        userId: order.customerId,
        type: 'delivery.assigned',
        title: `Rider assigned to order ${order.orderNumber}`,
      });
      this.events.emit('delivery.assigned', { orderId, riderId: user.id });
    }
    return claimed[0];
  }

  async rejectOffer(user: AuthenticatedUser, orderId: string) {
    await this.expireStaleOffers(orderId);
    const [offer] = await this.db
      .update(dispatchOffers)
      .set({ status: 'REJECTED', respondedAt: new Date() })
      .where(
        and(
          eq(dispatchOffers.orderId, orderId),
          eq(dispatchOffers.riderId, user.id),
          eq(dispatchOffers.status, 'OFFERED'),
        ),
      )
      .returning();
    if (!offer) {
      throw new ForbiddenException('This delivery was not offered to you (or the offer expired)');
    }
    await this.db
      .update(deliveries)
      .set({ status: 'UNASSIGNED', offeredRiderId: null, offerExpiresAt: null })
      .where(
        and(eq(deliveries.orderId, orderId), eq(deliveries.offeredRiderId, user.id)),
      );
    await this.dispatchOrder(orderId);
    return { rejected: true, orderId };
  }
}
