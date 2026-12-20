import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, avg, count, desc, eq, gte, inArray, isNull, sum } from 'drizzle-orm';
import type { AuthenticatedUser } from '../auth/auth.types';
import { toEgp } from '../common/money';
import { DB, type Db } from '../db/db.module';
import { deliveries, notifications, orders, ratings, restaurants } from '../db/schema';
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
    };
  }

  /** Orders the kitchen has accepted that still need a rider. */
  async availableDeliveries(user: AuthenticatedUser) {
    this.assertActiveRider(user);
    const rows = await this.db
      .select({ delivery: deliveries, order: orders, restaurantName: restaurants.name })
      .from(deliveries)
      .innerJoin(orders, eq(deliveries.orderId, orders.id))
      .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
      .where(
        and(
          isNull(deliveries.riderId),
          eq(deliveries.status, 'UNASSIGNED'),
          inArray(orders.status, ['CONFIRMED', 'PREPARING']),
        ),
      )
      .orderBy(orders.placedAt)
      .limit(50);
    return rows.map((r) => this.deliveryDto(r.delivery, r.order, r.restaurantName));
  }

  /**
   * Atomic accept: the UPDATE only succeeds while rider_id IS NULL, so two
   * riders tapping accept at the same moment cannot both win.
   */
  async acceptDelivery(user: AuthenticatedUser, orderId: string) {
    this.assertActiveRider(user);
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) throw new NotFoundException('Order not found');
    if (!['CONFIRMED', 'PREPARING'].includes(order.status)) {
      throw new BadRequestException('Order is not ready for rider assignment');
    }
    const claimed = await this.db
      .update(deliveries)
      .set({ riderId: user.id, status: 'ASSIGNED', acceptedAt: new Date() })
      .where(and(eq(deliveries.orderId, orderId), isNull(deliveries.riderId)))
      .returning();
    if (claimed.length === 0) {
      throw new ConflictException('This delivery was already accepted by another rider');
    }
    await this.db.insert(notifications).values({
      userId: order.customerId,
      type: 'delivery.assigned',
      title: `Rider assigned to order ${order.orderNumber}`,
      data: { orderId: order.id },
    });
    this.events.emit('notification.created', {
      userId: order.customerId,
      type: 'delivery.assigned',
      title: `Rider assigned to order ${order.orderNumber}`,
    });
    const [restaurant] = await this.db
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, order.restaurantId))
      .limit(1);
    return this.deliveryDto(claimed[0], order, restaurant?.name ?? null);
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
