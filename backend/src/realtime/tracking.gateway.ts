import { Inject, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { eq } from 'drizzle-orm';
import type { Server, Socket } from 'socket.io';
import type { AccessTokenPayload } from '../auth/auth.types';
import { DB, type Db } from '../db/db.module';
import { deliveries, orders, restaurants } from '../db/schema';

export interface OrderStatusEvent {
  orderId: string;
  orderNumber: string;
  status: string;
  customerId: string;
}

export interface DeliveryLocationEvent {
  orderId: string;
  riderId: string;
  lat: number;
  lng: number;
  at: string;
}

/**
 * Realtime tracking over Socket.IO.
 * Connect with the access_token cookie (browser) or auth: { token }.
 * Then emit `order:subscribe` { orderId } — access is checked against the
 * order (customer, restaurant owner, assigned rider, or admin).
 * Server emits `order.status` and `delivery.location` to the order room,
 * plus `notification` to the user's personal room.
 */
@WebSocketGateway({
  cors: { origin: true, credentials: true },
  namespace: '/tracking',
})
export class TrackingGateway {
  private readonly logger = new Logger(TrackingGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Inject(DB) private readonly db: Db,
  ) {}

  async handleConnection(client: Socket) {
    const token =
      (client.handshake.auth?.token as string | undefined) ??
      this.cookieToken(client.handshake.headers.cookie);
    if (!token) {
      client.disconnect(true);
      return;
    }
    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
      client.data.user = payload;
      await client.join(`user:${payload.sub}`);
    } catch {
      client.disconnect(true);
    }
  }

  private cookieToken(cookieHeader?: string): string | undefined {
    if (!cookieHeader) return undefined;
    for (const part of cookieHeader.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === 'access_token') return decodeURIComponent(rest.join('='));
    }
    return undefined;
  }

  @SubscribeMessage('order:subscribe')
  async subscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { orderId: string },
  ) {
    const user = client.data.user as AccessTokenPayload | undefined;
    if (!user || !body?.orderId) return { ok: false, error: 'unauthorized' };
    const allowed = await this.canAccessOrder(user, body.orderId);
    if (!allowed) return { ok: false, error: 'forbidden' };
    await client.join(`order:${body.orderId}`);
    return { ok: true };
  }

  private async canAccessOrder(user: AccessTokenPayload, orderId: string): Promise<boolean> {
    if (user.role === 'ADMIN') return true;
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) return false;
    if (order.customerId === user.sub) return true;
    if (user.role === 'OWNER') {
      const [restaurant] = await this.db
        .select()
        .from(restaurants)
        .where(eq(restaurants.id, order.restaurantId))
        .limit(1);
      return restaurant?.ownerId === user.sub;
    }
    if (user.role === 'RIDER') {
      const [delivery] = await this.db
        .select()
        .from(deliveries)
        .where(eq(deliveries.orderId, orderId))
        .limit(1);
      return delivery?.riderId === user.sub || delivery?.offeredRiderId === user.sub;
    }
    return false;
  }

  @OnEvent('order.status')
  onOrderStatus(event: OrderStatusEvent) {
    this.server.to(`order:${event.orderId}`).emit('order.status', event);
    this.server.to(`user:${event.customerId}`).emit('order.status', event);
  }

  @OnEvent('delivery.location')
  onDeliveryLocation(event: DeliveryLocationEvent) {
    this.server.to(`order:${event.orderId}`).emit('delivery.location', event);
  }

  @OnEvent('dispatch.offer')
  onDispatchOffer(event: { userId: string }) {
    this.server.to(`user:${event.userId}`).emit('dispatch.offer', event);
  }

  @OnEvent('delivery.assigned')
  onDeliveryAssigned(event: { orderId: string; riderId: string }) {
    this.server.to(`order:${event.orderId}`).emit('delivery.assigned', event);
  }

  @OnEvent('notification.created')
  onNotification(event: { userId: string; title: string; type: string }) {
    this.server.to(`user:${event.userId}`).emit('notification', event);
  }
}
