import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, avg, count, desc, eq, gte, inArray, sum } from 'drizzle-orm';
import type { AuthenticatedUser } from '../auth/auth.types';
import { toEgp } from '../common/money';
import { DB, type Db } from '../db/db.module';
import { deliveries, dispatchOffers, orders, ratings, restaurants, riderProfiles } from '../db/schema';
import { DispatchService } from './dispatch.service';
import { OrdersService } from '../orders/orders.service';

interface RiderLocation {
  lat: number;
  lng: number;
  at: string;
}

@Injectable()
export class RiderService {
  /** Last known rider positions. In-memory for the monolith; move to Redis when scaling out. */
  private readonly locations = new Map<string, RiderLocation>();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ordersService: OrdersService,
    private readonly events: EventEmitter2,
    private readonly dispatch: DispatchService,
  ) {}

  private assertActiveRider(user: AuthenticatedUser) {
    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('Rider account is pending approval');
    }
  }

  private deliveryDto(
    delivery: typeof deliveries.$inferSelect,
    order: typeof orders.$inferSelect,
    restaurantName: string | null,
  ) {
    return {
      id: delivery.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      restaurantId: order.restaurantId,
      restaurantName,
      status: order.status.toLowerCase(),
      deliveryStatus: delivery.status.toLowerCase(),
      pickupAddress: delivery.pickupAddress,
      dropoffAddress: delivery.dropoffAddress,
      phone: order.phone,
      total: toEgp(order.totalMinor),
      deliveryFee: toEgp(order.deliveryFeeMinor),
      paymentMethod: order.paymentMethod.toLowerCase(),
      placedAt: order.placedAt.toISOString(),
      offerExpiresAt: delivery.offerExpiresAt?.toISOString() ?? null,
      dispatchAttempts: delivery.dispatchAttempts,
    };
  }

  /** Orders auto-dispatch has offered to this rider and not yet expired. */
  async availableDeliveries(user: AuthenticatedUser) {
    this.assertActiveRider(user);
    await this.dispatch.expireStaleOffers();
    const rows = await this.db
      .select({
        delivery: deliveries,
        order: orders,
        restaurantName: restaurants.name,
        offer: dispatchOffers,
      })
      .from(dispatchOffers)
      .innerJoin(deliveries, eq(deliveries.orderId, dispatchOffers.orderId))
      .innerJoin(orders, eq(orders.id, dispatchOffers.orderId))
      .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
      .where(
        and(eq(dispatchOffers.riderId, user.id), eq(dispatchOffers.status, 'OFFERED')),
      )
      .orderBy(dispatchOffers.createdAt)
      .limit(50);
    return rows.map((r) => ({
      ...this.deliveryDto(r.delivery, r.order, r.restaurantName),
      offerId: r.offer.id,
      distanceKm: r.offer.distanceKm,
      offerExpiresAt: r.offer.expiresAt.toISOString(),
    }));
  }

  async acceptDelivery(user: AuthenticatedUser, orderId: string) {
    this.assertActiveRider(user);
    await this.dispatch.acceptOffer(user, orderId);
    const [row] = await this.db
      .select({ delivery: deliveries, order: orders, restaurantName: restaurants.name })
      .from(deliveries)
      .innerJoin(orders, eq(orders.id, deliveries.orderId))
      .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
      .where(eq(deliveries.orderId, orderId))
      .limit(1);
    return this.deliveryDto(row.delivery, row.order, row.restaurantName);
  }

  async rejectDelivery(user: AuthenticatedUser, orderId: string) {
    this.assertActiveRider(user);
    return this.dispatch.rejectOffer(user, orderId);
  }

  getProfile(user: AuthenticatedUser) {
    this.assertActiveRider(user);
    return this.dispatch.getProfile(user);
  }

  updateProfile(
    user: AuthenticatedUser,
    dto: { isAvailable?: boolean; maxActiveOrders?: number },
  ) {
    this.assertActiveRider(user);
    return this.dispatch.updateProfile(user, dto);
  }

  /** picked_up -> order on_the_way; delivered -> order delivered (COD settles). */
  async updateDeliveryStatus(user: AuthenticatedUser, orderId: string, status: string) {
    this.assertActiveRider(user);
    const [delivery] = await this.db
      .select()
      .from(deliveries)
      .where(eq(deliveries.orderId, orderId))
      .limit(1);
    if (!delivery || delivery.riderId !== user.id) {
      throw new ForbiddenException('This delivery is not assigned to you');
    }
    const orderStatus = status === 'picked_up' ? 'on_the_way' : status === 'delivered' ? 'delivered' : null;
    if (!orderStatus) throw new BadRequestException('Status must be picked_up or delivered');
    return this.ordersService.updateStatus(user, orderId, orderStatus);
  }

  async myDeliveries(user: AuthenticatedUser) {
    const rows = await this.db
      .select({ delivery: deliveries, order: orders, restaurantName: restaurants.name })
      .from(deliveries)
      .innerJoin(orders, eq(deliveries.orderId, orders.id))
      .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
      .where(eq(deliveries.riderId, user.id))
      .orderBy(desc(orders.placedAt))
      .limit(100);
    return rows.map((r) => this.deliveryDto(r.delivery, r.order, r.restaurantName));
  }

  async stats(user: AuthenticatedUser) {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const mine = eq(deliveries.riderId, user.id);

    const [totals] = await this.db
      .select({ totalDeliveries: count() })
      .from(deliveries)
      .where(mine);

    const deliveredRows = await this.db
      .select({
        completed: count(),
        earningsMinor: sum(orders.deliveryFeeMinor),
      })
      .from(deliveries)
      .innerJoin(orders, eq(deliveries.orderId, orders.id))
      .where(and(mine, eq(deliveries.status, 'DELIVERED')));

    const todayRows = await this.db
      .select({ completed: count(), earningsMinor: sum(orders.deliveryFeeMinor) })
      .from(deliveries)
      .innerJoin(orders, eq(deliveries.orderId, orders.id))
      .where(
        and(mine, eq(deliveries.status, 'DELIVERED'), gte(deliveries.deliveredAt, startOfToday)),
      );

    const activeRows = await this.db
      .select({ value: count() })
      .from(deliveries)
      .where(and(mine, inArray(deliveries.status, ['ASSIGNED', 'PICKED_UP'])));

    const [ratingAgg] = await this.db
      .select({ average: avg(ratings.score) })
      .from(ratings)
      .innerJoin(deliveries, eq(ratings.orderId, deliveries.orderId))
      .where(and(eq(deliveries.riderId, user.id), eq(ratings.target, 'RIDER')));

    return {
      totalDeliveries: totals.totalDeliveries,
      completedDeliveries: deliveredRows[0].completed,
      activeDeliveries: activeRows[0].value,
      // Earnings are the delivery fees of completed deliveries.
      totalEarnings: toEgp(Number(deliveredRows[0].earningsMinor ?? 0)),
      todayDeliveries: todayRows[0].completed,
      todayEarnings: toEgp(Number(todayRows[0].earningsMinor ?? 0)),
      averageRating: ratingAgg.average ? Math.round(Number(ratingAgg.average) * 10) / 10 : 0,
    };
  }

  async updateLocation(user: AuthenticatedUser, dto: { lat: number; lng: number; orderId?: string }) {
    this.assertActiveRider(user);
    const location: RiderLocation = { lat: dto.lat, lng: dto.lng, at: new Date().toISOString() };
    this.locations.set(user.id, location);
    await this.dispatch.ensureProfile(user.id);
    await this.db
      .update(riderProfiles)
      .set({
        lastLatitude: dto.lat,
        lastLongitude: dto.lng,
        lastLocationAt: new Date(location.at),
      })
      .where(eq(riderProfiles.userId, user.id));

    let orderId = dto.orderId;
    if (!orderId) {
      const [active] = await this.db
        .select()
        .from(deliveries)
        .where(and(eq(deliveries.riderId, user.id), eq(deliveries.status, 'PICKED_UP')))
        .limit(1);
      orderId = active?.orderId;
    }
    if (orderId) {
      this.events.emit('delivery.location', { orderId, riderId: user.id, ...location });
    }
    return { ...location, orderId: orderId ?? null };
  }

  lastLocation(riderId: string) {
    return this.locations.get(riderId) ?? null;
  }
}
