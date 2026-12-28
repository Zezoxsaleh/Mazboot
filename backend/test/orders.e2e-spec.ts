import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';

describe('Orders + checkout (e2e)', () => {
  let app: NestFastifyApplication;
  let customerCookies: string[];
  let ownerCookies: string[];
  let orderId: string;

  const login = async (email: string) => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'password123' })
      .expect(200);
    return res.headers['set-cookie'] as unknown as string[];
  };

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
    await app.register(fastifyCookie);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const email = `e2e-${Date.now()}@test.com`;
    const reg = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: 'password123', fullName: 'E2E Customer' })
      .expect(201);
    customerCookies = reg.headers['set-cookie'] as unknown as string[];
    ownerCookies = await login('owner@mazboot.local');
  });

  afterAll(async () => {
    await app.close();
  });

  it('previews a promo code', async () => {
    const res = await request(app.getHttpServer())
      .post('/promos/apply')
      .set('Cookie', customerCookies)
      .send({ code: 'WELCOME10', cartTotal: 200 })
      .expect(201);
    expect(res.body.discount).toBe(20);
  });

  it('checks out with server-side pricing, promo, and idempotency', async () => {
    const idemKey = `e2e-order-${Date.now()}`;
    const payload = {
      restaurantId: 'rest_1',
      items: [
        { menuItemId: 'item_101', quantity: 2 }, // Koshary Deluxe 55 x2 = 110
        { menuItemId: 'item_102', quantity: 1 }, // Hawawshi 75
      ],
      address: '12 Nile St, Zamalek',
      phone: '+201012345678',
      paymentMethod: 'cash',
      promoCode: 'WELCOME10', // 10% of 185 = 18.5
    };
    const res = await request(app.getHttpServer())
      .post('/orders')
      .set('Cookie', customerCookies)
      .set('Idempotency-Key', idemKey)
      .send(payload)
      .expect(201);
    orderId = res.body.id;
    expect(res.body.subtotal).toBe(185);
    expect(res.body.discount).toBe(18.5);
    expect(res.body.deliveryFee).toBe(25); // fixed Mazboot platform fee
    expect(res.body.total).toBe(191.5);
    expect(res.body.status).toBe('placed');
    expect(res.body.paymentStatus).toBe('cash_on_delivery');

    // Same idempotency key returns the same order, no duplicate.
    const replay = await request(app.getHttpServer())
      .post('/orders')
      .set('Cookie', customerCookies)
      .set('Idempotency-Key', idemKey)
      .send(payload)
      .expect(201);
    expect(replay.body.id).toBe(orderId);
  });

  it('rejects below-minimum and closed-restaurant orders', async () => {
    await request(app.getHttpServer())
      .post('/orders')
      .set('Cookie', customerCookies)
      .send({
        restaurantId: 'rest_1',
        items: [{ menuItemId: 'item_105', quantity: 1 }], // Ayran 25 < min 80
        address: '12 Nile St, Zamalek',
        phone: '+201012345678',
        paymentMethod: 'cash',
      })
      .expect(400);
    await request(app.getHttpServer())
      .post('/orders')
      .set('Cookie', customerCookies)
      .send({
        restaurantId: 'rest_4', // Pizza Palazzo, closed in seed
        items: [{ menuItemId: 'item_401', quantity: 2 }],
        address: '12 Nile St, Zamalek',
        phone: '+201012345678',
        paymentMethod: 'cash',
      })
      .expect(400);
  });

  it('enforces lifecycle transitions and roles', async () => {
    // Customer cannot confirm their own order.
    await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Cookie', customerCookies)
      .send({ status: 'confirmed' })
      .expect(403);
    // Owner cannot skip states.
    await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Cookie', ownerCookies)
      .send({ status: 'preparing' })
      .expect(400);
    // Owner confirms, then prepares.
    const confirmed = await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Cookie', ownerCookies)
      .send({ status: 'confirmed' })
      .expect(200);
    expect(confirmed.body.status).toBe('confirmed');
    await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Cookie', ownerCookies)
      .send({ status: 'preparing' })
      .expect(200);
    // Nobody can skip READY_FOR_PICKUP: the kitchen must declare readiness
    // before a rider can pick the order up.
    await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Cookie', ownerCookies)
      .send({ status: 'on_the_way' })
      .expect(400);
    const ready = await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Cookie', ownerCookies)
      .send({ status: 'ready_for_pickup' })
      .expect(200);
    expect(ready.body.status).toBe('ready_for_pickup');
    // Customer cannot mark their own order delivered.
    await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Cookie', customerCookies)
      .send({ status: 'delivered' })
      .expect(400);
  });

  it('lists orders for the customer', async () => {
    const res = await request(app.getHttpServer())
      .get('/orders')
      .set('Cookie', customerCookies)
      .expect(200);
    expect(res.body.some((o: { id: string }) => o.id === orderId)).toBe(true);
  });
});
