import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import { createServer, Server } from 'http';
import Stripe from 'stripe';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';

const WEBHOOK_SECRET = 'whsec_test_secret_for_e2e';

/**
 * Card payments without a real Stripe account:
 * - a local stub stands in for api.stripe.com (STRIPE_API_HOST override)
 * - webhook payloads are signed with the real Stripe SDK test helper
 */
describe('Stripe payments (e2e, stubbed API)', () => {
  let app: NestFastifyApplication;
  let stub: Server;
  let customerCookies: string[];
  let ownerCookies: string[];
  let orderId: string;
  let intentAmount: number | null = null;

  beforeAll(async () => {
    stub = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const params = new URLSearchParams(body);
        intentAmount = Number(params.get('amount'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'pi_test_e2e',
            object: 'payment_intent',
            amount: intentAmount,
            currency: params.get('currency'),
            status: 'requires_payment_method',
            client_secret: 'pi_test_e2e_secret_abc',
            metadata: { orderId: params.get('metadata[orderId]') },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', resolve));
    const port = (stub.address() as { port: number }).port;

    process.env.STRIPE_SECRET_KEY = 'sk_test_e2e';
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.STRIPE_API_HOST = '127.0.0.1';
    process.env.STRIPE_API_PORT = String(port);
    process.env.STRIPE_API_PROTOCOL = 'http';

    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), {
      rawBody: true,
    });
    await app.register(fastifyCookie);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const email = `card-${Date.now()}@test.com`;
    const reg = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: 'password123', fullName: 'Card Customer' })
      .expect(201);
    customerCookies = reg.headers['set-cookie'] as unknown as string[];
    const owner = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'owner@mazboot.local', password: 'password123' })
      .expect(200);
    ownerCookies = owner.headers['set-cookie'] as unknown as string[];

    const order = await request(app.getHttpServer())
      .post('/orders')
      .set('Cookie', customerCookies)
      .send({
        restaurantId: 'rest_1',
        items: [{ menuItemId: 'item_101', quantity: 2 }],
        address: '12 Nile St, Zamalek',
        phone: '+201012345678',
        paymentMethod: 'card',
      })
      .expect(201);
    orderId = order.body.id;
    expect(order.body.paymentStatus).toBe('pending');
    expect(order.body.total).toBe(135);
  });

  afterAll(async () => {
    await app.close();
    stub.close();
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.STRIPE_API_HOST;
  });

  it('owner cannot confirm before payment', async () => {
    await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Cookie', ownerCookies)
      .send({ status: 'confirmed' })
      .expect(409);
  });

  it('creates a PaymentIntent for the server-side total', async () => {
    const res = await request(app.getHttpServer())
      .post(`/payments/orders/${orderId}/intent`)
      .set('Cookie', customerCookies)
      .expect(201);
    expect(res.body.clientSecret).toBe('pi_test_e2e_secret_abc');
    expect(intentAmount).toBe(13500); // 135 EGP in piastres, from the order row
  });

  it('rejects a webhook with a bad signature', async () => {
    await request(app.getHttpServer())
      .post('/payments/webhook')
      .set('stripe-signature', 't=1,v1=bad')
      .send({ type: 'payment_intent.succeeded' })
      .expect(400);
  });

  it('signed payment_intent.succeeded marks PAID and unlocks confirmation', async () => {
    const payload = JSON.stringify({
      id: 'evt_test',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_test_e2e', metadata: { orderId } } },
    });
    const stripe = new Stripe('sk_test_e2e');
    const header = stripe.webhooks.generateTestHeaderString({
      payload,
      secret: WEBHOOK_SECRET,
    });
    await request(app.getHttpServer())
      .post('/payments/webhook')
      .set('stripe-signature', header)
      .set('Content-Type', 'application/json')
      .send(payload)
      .expect(201);

    const status = await request(app.getHttpServer())
      .get(`/payments/orders/${orderId}`)
      .set('Cookie', customerCookies)
      .expect(200);
    expect(status.body.paymentStatus).toBe('paid');

    // Webhook retry is idempotent.
    await request(app.getHttpServer())
      .post('/payments/webhook')
      .set('stripe-signature', header)
      .set('Content-Type', 'application/json')
      .send(payload)
      .expect(201);

    const confirmed = await request(app.getHttpServer())
      .patch(`/orders/${orderId}/status`)
      .set('Cookie', ownerCookies)
      .send({ status: 'confirmed' })
      .expect(200);
    expect(confirmed.body.status).toBe('confirmed');
    expect(confirmed.body.paymentStatus).toBe('paid');
  });
});
