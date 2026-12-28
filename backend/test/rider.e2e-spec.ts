import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import { io, Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';

const PORT = 41_237;

describe('Rider flow + realtime tracking (e2e)', () => {
  let app: NestFastifyApplication;
  const cookies: Record<string, string[]> = {};
  let customerToken: string;
  let rider2Cookies: string[];
  let orderId: string;
  let socket: Socket;

  const login = async (email: string) => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'password123' })
      .expect(200);
    return { cookies: res.headers['set-cookie'] as unknown as string[], token: res.body.accessToken };
  };

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
    await app.register(fastifyCookie);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(PORT, '127.0.0.1');

    const email = `rider-flow-${Date.now()}@test.com`;
    const reg = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: 'password123', fullName: 'Flow Customer' })
      .expect(201);
    cookies.customer = reg.headers['set-cookie'] as unknown as string[];
    customerToken = reg.body.accessToken;
    cookies.owner = (await login('owner@mazboot.local')).cookies;
    cookies.rider = (await login('rider@mazboot.local')).cookies;
    cookies.admin = (await login('admin@mazboot.local')).cookies;

    // Second rider, farther away: auto-dispatch should offer the seeded
    // (nearer) rider first, then this one after a rejection.
    const rider2Email = `rider2-${Date.now()}@test.com`;
    const rider2 = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: rider2Email, password: 'password123', fullName: 'Far Rider', role: 'RIDER' })
      .expect(201);
    rider2Cookies = rider2.headers['set-cookie'] as unknown as string[];
    await request(app.getHttpServer())
      .patch(`/admin/users/${rider2.body.user.id}/status`)
      .set('Cookie', cookies.admin)
      .send({ status: 'ACTIVE' })
      .expect(200);
    await request(app.getHttpServer())
      .patch('/rider/profile')
      .set('Cookie', rider2Cookies)
      .send({ isAvailable: true, maxActiveOrders: 2 })
      .expect(200);
    await request(app.getHttpServer())
      .post('/rider/location')
      .set('Cookie', rider2Cookies)
      .send({ lat: 30.2, lng: 31.4 })
      .expect(201);
    // Seeded rider: available and next to the restaurant.
    await request(app.getHttpServer())
      .patch('/rider/profile')
      .set('Cookie', cookies.rider)
      .send({ isAvailable: true })
      .expect(200);
    await request(app.getHttpServer())
      .post('/rider/location')
      .set('Cookie', cookies.rider)
      .send({ lat: 30.062, lng: 31.22 })
      .expect(201);

    const order = await request(app.getHttpServer())
      .post('/orders')
      .set('Cookie', cookies.customer)
      .send({
        restaurantId: 'rest_1',
        items: [{ menuItemId: 'item_101', quantity: 2 }],
        address: '12 Nile St, Zamalek',
        phone: '+201012345678',
        paymentMethod: 'cash',
      })
      .expect(201);
    orderId = order.body.id;
    for (const status of ['confirmed', 'preparing', 'ready_for_pickup']) {
      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Cookie', cookies.owner)
        .send({ status })
        .expect(200);
    }
  });

  afterAll(async () => {
    socket?.disconnect();
    await app.close();
  });

  it('auto-dispatch offers nearest rider, rejection re-offers the next', async () => {
    // Offered to the nearer seeded rider, not broadcast to everyone.
    const available = await request(app.getHttpServer())
      .get('/rider/deliveries/available')
      .set('Cookie', cookies.rider)
      .expect(200);
    const offer = available.body.find((d: { orderId: string }) => d.orderId === orderId);
    expect(offer).toBeTruthy();
    expect(offer.offerExpiresAt).toBeTruthy();
    const farAvailable = await request(app.getHttpServer())
      .get('/rider/deliveries/available')
      .set('Cookie', rider2Cookies)
      .expect(200);
    expect(farAvailable.body.some((d: { orderId: string }) => d.orderId === orderId)).toBe(false);
    // The far rider cannot steal an offer that is not theirs.
    await request(app.getHttpServer())
      .post(`/rider/deliveries/${orderId}/accept`)
      .set('Cookie', rider2Cookies)
      .expect(403);
    // Nearest rider rejects -> system offers the next candidate.
    await request(app.getHttpServer())
      .post(`/rider/deliveries/${orderId}/reject`)
      .set('Cookie', cookies.rider)
      .expect(201);
    const reoffered = await request(app.getHttpServer())
      .get('/rider/deliveries/available')
      .set('Cookie', rider2Cookies)
      .expect(200);
    expect(reoffered.body.some((d: { orderId: string }) => d.orderId === orderId)).toBe(true);

    const accepted = await request(app.getHttpServer())
      .post(`/rider/deliveries/${orderId}/accept`)
      .set('Cookie', rider2Cookies)
      .expect(201);
    expect(accepted.body.deliveryStatus).toBe('assigned');
    cookies.rider = rider2Cookies;

    await request(app.getHttpServer())
      .post(`/rider/deliveries/${orderId}/accept`)
      .set('Cookie', cookies.rider)
      .expect(403);
  });

  it('customer receives realtime status + location over Socket.IO', async () => {
    socket = io(`http://127.0.0.1:${PORT}/tracking`, {
      auth: { token: customerToken },
      transports: ['websocket'],
    });
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', reject);
    });
    const subscribed = await socket.emitWithAck('order:subscribe', { orderId });
    expect(subscribed.ok).toBe(true);

    const statusEvent = new Promise<{ status: string }>((resolve) =>
      socket.once('order.status', resolve),
    );
    await request(app.getHttpServer())
      .patch(`/rider/deliveries/${orderId}/status`)
      .set('Cookie', cookies.rider)
      .send({ status: 'picked_up' })
      .expect(200);
    expect((await statusEvent).status).toBe('on_the_way');

    const locationEvent = new Promise<{ lat: number }>((resolve) =>
      socket.once('delivery.location', resolve),
    );
    await request(app.getHttpServer())
      .post('/rider/location')
      .set('Cookie', cookies.rider)
      .send({ lat: 30.0609, lng: 31.2194 })
      .expect(201);
    expect((await locationEvent).lat).toBeCloseTo(30.0609);
  });

  it('delivery completes, COD settles, stats and rating work', async () => {
    const delivered = await request(app.getHttpServer())
      .patch(`/rider/deliveries/${orderId}/status`)
      .set('Cookie', cookies.rider)
      .send({ status: 'delivered' })
      .expect(200);
    expect(delivered.body.status).toBe('delivered');
    expect(delivered.body.paymentStatus).toBe('paid');

    const stats = await request(app.getHttpServer())
      .get('/rider/stats')
      .set('Cookie', cookies.rider)
      .expect(200);
    expect(stats.body.completedDeliveries).toBeGreaterThanOrEqual(1);
    expect(stats.body.totalEarnings).toBeGreaterThanOrEqual(20);

    await request(app.getHttpServer())
      .post('/ratings')
      .set('Cookie', cookies.customer)
      .send({ orderId, target: 'rider', score: 5 })
      .expect(201);
    await request(app.getHttpServer())
      .post('/ratings')
      .set('Cookie', cookies.customer)
      .send({ orderId, target: 'rider', score: 4 })
      .expect(409);
  });
});
