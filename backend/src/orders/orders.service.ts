import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { randomBytes } from 'crypto';
import type { AuthenticatedUser } from '../auth/auth.types';
import { toEgp, toMinor } from '../common/money';
import { DB, type Db } from '../db/db.module';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  addonGroups,
  addonOptions,
  deliveries,
  menuItemAddonGroups,
  menuItems,
  notifications,
  offers,
  orderItems,
  orderStatusHistory,
  orders,
  payments,
  promoCodes,
  promoRedemptions,
  restaurants,
  type OrderStatus,
} from '../db/schema';
import { ApplyOffersDto, ApplyPromoDto, CreateOrderDto } from './dto';

const STATUS_FLOW: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY_FOR_PICKUP', 'CANCELLED'],
  READY_FOR_PICKUP: ['ON_THE_WAY', 'CANCELLED'],
  ON_THE_WAY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

type OrderRow = typeof orders.$inferSelect;

@Injectable()
export class OrdersService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly events: EventEmitter2,
  ) {}

  // ---------- pricing helpers ----------

  private async evaluatePromo(
    code: string,
    userId: string,
    subtotalMinor: number,
    deliveryFeeMinor: number,
    tx: Db = this.db,
  ) {
    const [promo] = await tx
      .select()
      .from(promoCodes)
      .where(eq(promoCodes.code, code.trim().toUpperCase()))
      .limit(1);
    if (!promo || !promo.isActive) throw new BadRequestException('Invalid promo code');
    if (promo.expiresAt && promo.expiresAt < new Date()) {
      throw new BadRequestException('Promo code has expired');
    }
    if (subtotalMinor < promo.minOrderMinor) {
      throw new BadRequestException(
        `Promo code requires a minimum order of ${toEgp(promo.minOrderMinor)} EGP`,
      );
    }
    if (promo.usageLimit !== null && promo.usedCount >= promo.usageLimit) {
      throw new BadRequestException('Promo code usage limit reached');
    }
    const [{ value: userUses }] = await tx
      .select({ value: count() })
      .from(promoRedemptions)
      .where(and(eq(promoRedemptions.promoCodeId, promo.id), eq(promoRedemptions.userId, userId)));
    if (userUses >= promo.perUserLimit) {
      throw new BadRequestException('You have already used this promo code');
    }

    let discountMinor = 0;
    if (promo.type === 'PERCENT') discountMinor = Math.floor((subtotalMinor * promo.value) / 100);
    else if (promo.type === 'FIXED') discountMinor = promo.value;
    else if (promo.type === 'FREE_DELIVERY') discountMinor = deliveryFeeMinor;
    if (promo.maxDiscountMinor !== null) {
      discountMinor = Math.min(discountMinor, promo.maxDiscountMinor);
    }
    discountMinor = Math.min(discountMinor, subtotalMinor + deliveryFeeMinor);
    return { promo, discountMinor };
  }

  /** POST /promos/apply — preview only; redemption happens at checkout. */
  async applyPromo(user: AuthenticatedUser, dto: ApplyPromoDto) {
    const subtotalMinor = toMinor(dto.cartTotal);
    // Delivery fee unknown at preview time; use the standard seeded fee basis
    // only for FREE_DELIVERY estimation, exact value is set at checkout.
    const { promo, discountMinor } = await this.evaluatePromo(
      dto.code,
      user.id,
      subtotalMinor,
      toMinor(20),
    );
    return {
      code: promo.code,
      type: promo.type.toLowerCase(),
      discount: toEgp(discountMinor),
      discountMinor,
    };
  }

  /** POST /offers/apply — savings of offer lines vs their original prices. */
  async applyOffers(dto: ApplyOffersDto) {
    const offerIds = dto.cart.map((line) => line.offerId).filter(Boolean) as string[];
    if (offerIds.length === 0) return { discount: 0, discountMinor: 0, lines: [] };
    const rows = await this.db.select().from(offers).where(inArray(offers.id, offerIds));
    const byId = new Map(rows.map((o) => [o.id, o]));
    let discountMinor = 0;
    const lines = dto.cart.map((line) => {
      const offer = line.offerId ? byId.get(line.offerId) : undefined;
      if (!offer || !offer.isActive) {
        throw new BadRequestException(`Offer not available: ${line.offerId}`);
      }
      const saving = (offer.originalPriceMinor - offer.priceMinor) * line.quantity;
      discountMinor += saving;
      return { offerId: offer.id, name: offer.name, quantity: line.quantity, saving: toEgp(saving) };
    });
    return { discount: toEgp(discountMinor), discountMinor, lines };
  }

  // ---------- checkout ----------

  /** Validate add-on selections against the item's groups and price them server-side. */
  private async priceAddons(db: Db, menuItemId: string, optionIds: string[]) {
    const links = await db
      .select()
      .from(menuItemAddonGroups)
      .where(eq(menuItemAddonGroups.menuItemId, menuItemId));
    if (links.length === 0) {
      if (optionIds.length > 0) throw new BadRequestException('This item has no add-ons');
      return { totalMinor: 0, snapshot: [] as { group: string; option: string; priceDelta: number }[] };
    }
    const groupIds = links.map((l) => l.groupId);
    const [groups, options] = await Promise.all([
      db.select().from(addonGroups).where(inArray(addonGroups.id, groupIds)),
      db
        .select()
        .from(addonOptions)
        .where(and(inArray(addonOptions.groupId, groupIds), eq(addonOptions.isAvailable, true))),
    ]);
    const selected = optionIds.map((id) => {
      const option = options.find((o) => o.id === id);
      if (!option) throw new BadRequestException('Invalid add-on selection for this item');
      return option;
    });
    for (const group of groups) {
      const count = selected.filter((o) => o.groupId === group.id).length;
      if (count < group.minSelect) {
        throw new BadRequestException(`Choose at least ${group.minSelect} from "${group.name}"`);
      }
      if (count > group.maxSelect) {
        throw new BadRequestException(`Choose at most ${group.maxSelect} from "${group.name}"`);
      }
    }
    return {
      totalMinor: selected.reduce((sum, o) => sum + o.priceDeltaMinor, 0),
      snapshot: selected.map((o) => ({
        group: groups.find((g) => g.id === o.groupId)?.name ?? '',
        option: o.name,
        priceDelta: toEgp(o.priceDeltaMinor),
      })),
    };
  }

  async createOrder(user: AuthenticatedUser, dto: CreateOrderDto, idempotencyKey?: string) {
    if (idempotencyKey) {
      const [existing] = await this.db
        .select()
        .from(orders)
        .where(eq(orders.idempotencyKey, idempotencyKey))
        .limit(1);
      if (existing) {
        if (existing.customerId !== user.id) {
          throw new ConflictException('Idempotency key already used');
        }
        return this.toOrderDto(existing);
      }
    }

    return this.db.transaction(async (tx) => {
      const [restaurant] = await tx
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, dto.restaurantId))
        .limit(1);
      if (!restaurant || restaurant.status !== 'APPROVED') {
        throw new NotFoundException('Restaurant not found');
      }
      if (!restaurant.isOpen) throw new BadRequestException('Restaurant is closed');

      // Price every line from the database — client prices are never read.
      const lines: {
        menuItemId: string | null;
        offerId: string | null;
        nameSnapshot: string;
        unitPriceMinor: number;
        quantity: number;
        options: Record<string, unknown>;
        selectedAddons: { group: string; option: string; priceDelta: number }[];
      }[] = [];

      for (const line of dto.items) {
        if (line.menuItemId) {
          const [item] = await tx
            .select()
            .from(menuItems)
            .where(eq(menuItems.id, line.menuItemId))
            .limit(1);
          if (!item || item.restaurantId !== restaurant.id || !item.isAvailable) {
            throw new BadRequestException(`Menu item not available: ${line.menuItemId}`);
          }
          const addons = await this.priceAddons(tx as unknown as Db, item.id, line.addonOptionIds ?? []);
          lines.push({
            menuItemId: item.id,
            offerId: null,
            nameSnapshot: item.name,
            unitPriceMinor:
              Math.round(item.priceMinor * (100 - item.discountPercent) / 100) + addons.totalMinor,
            quantity: line.quantity,
            options: line.options ?? {},
            selectedAddons: addons.snapshot,
          });
        } else if (line.offerId) {
          const [offer] = await tx.select().from(offers).where(eq(offers.id, line.offerId)).limit(1);
          if (!offer || offer.restaurantId !== restaurant.id || !offer.isActive) {
            throw new BadRequestException(`Offer not available: ${line.offerId}`);
          }
          lines.push({
            menuItemId: null,
            offerId: offer.id,
            nameSnapshot: offer.name,
            unitPriceMinor: offer.priceMinor,
            quantity: line.quantity,
            options: line.options ?? {},
            selectedAddons: [],
          });
        } else {
          throw new BadRequestException('Each item needs a menuItemId or an offerId');
        }
      }

      const subtotalMinor = lines.reduce((sum, l) => sum + l.unitPriceMinor * l.quantity, 0);
      if (subtotalMinor < restaurant.minOrderMinor) {
        throw new BadRequestException(
          `Minimum order for ${restaurant.name} is ${toEgp(restaurant.minOrderMinor)} EGP`,
        );
      }

      const platformFeeMinor = Math.round(Number(process.env.PLATFORM_DELIVERY_FEE_EGP ?? 25) * 100);
      const deliveryFeeMinor =
        restaurant.deliveryMode === 'OWN' ? restaurant.deliveryFeeMinor : platformFeeMinor;
      let discountMinor = 0;
      let promo: typeof promoCodes.$inferSelect | undefined;
      if (dto.promoCode) {
        const evaluated = await this.evaluatePromo(
          dto.promoCode,
          user.id,
          subtotalMinor,
          deliveryFeeMinor,
          tx as unknown as Db,
        );
        promo = evaluated.promo;
        discountMinor = evaluated.discountMinor;
      }
      const totalMinor = subtotalMinor + deliveryFeeMinor - discountMinor;

      const paymentMethod =
        dto.paymentMethod === 'cash' ? 'CASH' : dto.paymentMethod === 'wallet' ? 'WALLET' : dto.paymentMethod === 'fawry' ? 'FAWRY' : 'CARD';
      const orderNumber = `ORD-${randomBytes(4).toString('hex').toUpperCase()}`;

      const [order] = await tx
        .insert(orders)
        .values({
          orderNumber,
          customerId: user.id,
          restaurantId: restaurant.id,
          status: 'PLACED',
          paymentMethod,
          subtotalMinor,
          discountMinor,
          deliveryFeeMinor,
          totalMinor,
          address: dto.address,
          phone: dto.phone,
          notes: dto.notes,
          idempotencyKey: idempotencyKey ?? null,
        })
        .returning();

      await tx.insert(orderItems).values(lines.map((l) => ({ ...l, orderId: order.id })));
      await tx.insert(orderStatusHistory).values({
        orderId: order.id,
        fromStatus: null,
        toStatus: 'PLACED',
        actorId: user.id,
        actorRole: user.role,
      });
      await tx.insert(payments).values({
        orderId: order.id,
        method: paymentMethod,
        status: paymentMethod === 'CASH' ? 'CASH_ON_DELIVERY' : 'PENDING',
        amountMinor: totalMinor,
        provider: paymentMethod === 'CASH' ? null : 'stripe',
      });
      await tx.insert(deliveries).values({
        orderId: order.id,
        status: 'UNASSIGNED',
        pickupAddress: `${restaurant.name}, ${restaurant.area}`,
        dropoffAddress: dto.address,
      });

      if (promo) {
        await tx.insert(promoRedemptions).values({
          promoCodeId: promo.id,
          userId: user.id,
          orderId: order.id,
          discountMinor,
        });
        await tx
          .update(promoCodes)
          .set({ usedCount: promo.usedCount + 1 })
          .where(eq(promoCodes.id, promo.id));
      }

      if (restaurant.ownerId) {
        await tx.insert(notifications).values({
          userId: restaurant.ownerId,
          type: 'order.placed',
          title: `New order ${orderNumber}`,
          body: `${toEgp(totalMinor)} EGP from ${user.fullName}`,
          data: { orderId: order.id },
        });
      }

      return this.toOrderDto(order, tx as unknown as Db);
    });
  }

  // ---------- reads ----------

  async listOrders(user: AuthenticatedUser) {
    let rows: OrderRow[];
    if (user.role === 'ADMIN') {
      rows = await this.db.select().from(orders).orderBy(desc(orders.placedAt)).limit(100);
    } else if (user.role === 'OWNER') {
      rows = await this.db
        .select({ order: orders })
        .from(orders)
        .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
        .where(eq(restaurants.ownerId, user.id))
        .orderBy(desc(orders.placedAt))
        .limit(100)
        .then((r) => r.map((x) => x.order));
    } else {
      rows = await this.db
        .select()
        .from(orders)
        .where(eq(orders.customerId, user.id))
        .orderBy(desc(orders.placedAt))
        .limit(100);
    }
    return Promise.all(rows.map((row) => this.toOrderDto(row)));
  }

  async getOrder(user: AuthenticatedUser, orderId: string) {
    const order = await this.loadAccessibleOrder(user, orderId);
    return this.toOrderDto(order);
  }

  private async loadAccessibleOrder(user: AuthenticatedUser, orderId: string) {
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) throw new NotFoundException('Order not found');
    if (user.role === 'ADMIN' || order.customerId === user.id) return order;
    if (user.role === 'OWNER') {
      const [restaurant] = await this.db
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, order.restaurantId))
        .limit(1);
      if (restaurant?.ownerId === user.id) return order;
    }
    if (user.role === 'RIDER') {
      const [delivery] = await this.db
        .select()
        .from(deliveries)
        .where(eq(deliveries.orderId, order.id))
        .limit(1);
      if (delivery?.riderId === user.id) return order;
    }
    throw new ForbiddenException('You do not have access to this order');
  }

  // ---------- lifecycle ----------

  async updateStatus(user: AuthenticatedUser, orderId: string, rawStatus: string) {
    const toStatus = rawStatus.toUpperCase() as OrderStatus;
    const order = await this.loadAccessibleOrder(user, orderId);

    if (!STATUS_FLOW[order.status].includes(toStatus)) {
      throw new BadRequestException(
        `Invalid status transition from ${order.status.toLowerCase()} to ${rawStatus}`,
      );
    }
    this.assertTransitionRole(user, order, toStatus);

    if (toStatus === 'CONFIRMED' && order.paymentMethod !== 'CASH') {
      const [payment] = await this.db
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .limit(1);
      if (payment && payment.status !== 'PAID') {
        throw new ConflictException('Order cannot be confirmed before payment succeeds');
      }
    }

    const result = await this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(orders)
        .set({ status: toStatus })
        .where(eq(orders.id, order.id))
        .returning();
      await tx.insert(orderStatusHistory).values({
        orderId: order.id,
        fromStatus: order.status,
        toStatus,
        actorId: user.id,
        actorRole: user.role,
      });

      if (toStatus === 'DELIVERED') {
        await tx
          .update(deliveries)
          .set({ status: 'DELIVERED', deliveredAt: new Date() })
          .where(eq(deliveries.orderId, order.id));
        if (order.paymentMethod === 'CASH') {
          await tx
            .update(payments)
            .set({ status: 'PAID' })
            .where(eq(payments.orderId, order.id));
        }
      }
      if (toStatus === 'CANCELLED') {
        await tx
          .update(deliveries)
          .set({ status: 'CANCELLED' })
          .where(eq(deliveries.orderId, order.id));
      }
      if (toStatus === 'ON_THE_WAY') {
        await tx
          .update(deliveries)
          .set({ status: 'PICKED_UP', pickedUpAt: new Date() })
          .where(eq(deliveries.orderId, order.id));
      }

      if (order.customerId !== user.id) {
        await tx.insert(notifications).values({
          userId: order.customerId,
          type: 'order.status',
          title: `Order ${order.orderNumber} ${toStatus.toLowerCase().replace('_', ' ')}`,
          data: { orderId: order.id, status: toStatus },
        });
      }
      const dto = await this.toOrderDto(updated, tx as unknown as Db);
      this.events.emit('order.status', {
        orderId: order.id,
        orderNumber: order.orderNumber,
        status: toStatus.toLowerCase(),
        customerId: order.customerId,
      });
      return dto;
    });
    if (toStatus === 'READY_FOR_PICKUP') {
      // Auto-dispatch listens for this; emitAsync so the response already
      // reflects whether a rider was offered the order.
      await this.events.emitAsync('order.ready', { orderId });
      const [fresh] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
      if (fresh) return this.toOrderDto(fresh);
    }
    return result;
  }

  private assertTransitionRole(user: AuthenticatedUser, order: OrderRow, toStatus: OrderStatus) {
    if (user.role === 'ADMIN') return;
    const ownerTransitions: OrderStatus[] = ['CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP'];
    const riderTransitions: OrderStatus[] = ['ON_THE_WAY', 'DELIVERED'];
    if (ownerTransitions.includes(toStatus) && user.role !== 'OWNER') {
      throw new ForbiddenException('Only the restaurant owner can do this');
    }
    if (riderTransitions.includes(toStatus) && user.role !== 'RIDER') {
      throw new ForbiddenException('Only the assigned rider can do this');
    }
    if (toStatus === 'CANCELLED') {
      if (user.role === 'CUSTOMER' && !['PLACED', 'CONFIRMED'].includes(order.status)) {
        throw new ForbiddenException('This order can no longer be cancelled');
      }
      if (user.role === 'OWNER' && !['PLACED', 'CONFIRMED', 'PREPARING'].includes(order.status)) {
        throw new ForbiddenException('The restaurant can no longer cancel this order');
      }
      if (user.role === 'RIDER') {
        throw new ForbiddenException('Riders cannot cancel orders');
      }
    }
  }

  // ---------- DTO ----------

  async toOrderDto(order: OrderRow, db: Db = this.db) {
    const [items, restaurantRows, paymentRows, deliveryRows] = await Promise.all([
      db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
      db.select().from(restaurants).where(eq(restaurants.id, order.restaurantId)).limit(1),
      db.select().from(payments).where(eq(payments.orderId, order.id)).limit(1),
      db.select().from(deliveries).where(eq(deliveries.orderId, order.id)).limit(1),
    ]);
    const restaurant = restaurantRows[0];
    const payment = paymentRows[0];
    const delivery = deliveryRows[0];
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      restaurantId: order.restaurantId,
      restaurantName: restaurant?.name ?? null,
      status: order.status.toLowerCase(),
      paymentMethod: order.paymentMethod.toLowerCase(),
      paymentStatus: payment?.status.toLowerCase() ?? null,
      deliveryStatus: delivery?.status.toLowerCase() ?? null,
      riderAssigned: Boolean(delivery?.riderId),
      dispatchAttempts: delivery?.dispatchAttempts ?? 0,
      restaurantLat: restaurant?.latitude ?? null,
      restaurantLng: restaurant?.longitude ?? null,
      items: items.map((item) => ({
        id: item.menuItemId ?? item.offerId,
        name: item.nameSnapshot,
        price: toEgp(item.unitPriceMinor),
        addons: item.selectedAddons ?? [],
        qty: item.quantity,
        options: item.options,
      })),
      subtotal: toEgp(order.subtotalMinor),
      discount: toEgp(order.discountMinor),
      deliveryFee: toEgp(order.deliveryFeeMinor),
      total: toEgp(order.totalMinor),
      totalMinor: order.totalMinor,
      address: order.address,
      phone: order.phone,
      notes: order.notes,
      placedAt: order.placedAt.toISOString(),
    };
  }
}
