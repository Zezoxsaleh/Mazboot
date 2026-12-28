import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';

describe('Growth: subscriptions, riders, insights (e2e)', () => {
  let app: NestFastifyApplication;
  const cookies: Record<string, string[]> = {};

  const login = async (email: string) => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'password123' })
      .expect(200);
    return res.headers['set-cookie'] as unknown as string[];
  };

  const makeRider = async (label: string) => {
    const email = `growth-${label}-${Date.now()}@test.com`;
    const reg = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: 'password123', fullName: `Rider ${label}`, role: 'RIDER' })
      .expect(201);
    const users = await request(app.getHttpServer())
      .get('/admin/users')
      .set('Cookie', cookies.admin)
      .expect(200);
    const me = users.body.find((u: { email: string }) => u.email === email);
    await request(app.getHttpServer())
      .patch(`/admin/users/${me.id}/status`)
      .set('Cookie', cookies.admin)
      .send({ status: 'ACTIVE' })
      .expect(200);
    return email;
  };

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
    await app.register(fastifyCookie);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    cookies.owner = await login('owner@mazboot.local');
    cookies.admin = await login('admin@mazboot.local');
    cookies.customer = await login('customer@mazboot.local');
  });

  afterAll(async () => {
    await app.close();
  });

  it('free plan rider limit, Pro subscription promotes and raises limits', async () => {
    const plans = await request(app.getHttpServer()).get('/subscription-plans').set('Cookie', cookies.owner).expect(200);
    expect(plans.body.map((p: { id: string }) => p.id)).toEqual(['free', 'pro', 'premium']);

    const before = await request(app.getHttpServer())
      .get('/owner/restaurants/rest_1/subscription')
      .set('Cookie', cookies.owner)
      .expect(200);
    expect(before.body.plan.id).toBe('free');

    const r1 = await makeRider('one');
    const r2 = await makeRider('two');
    const r3 = await makeRider('three');
    await request(app.getHttpServer())
      .post('/owner/restaurants/rest_1/riders')
      .set('Cookie', cookies.owner)
      .send({ email: r1 })
      .expect(201);
    await request(app.getHttpServer())
      .post('/owner/restaurants/rest_1/riders')
      .set('Cookie', cookies.owner)
      .send({ email: r2 })
      .expect(201);
    // Free plan: max 2 restaurant riders.
    await request(app.getHttpServer())
      .post('/owner/restaurants/rest_1/riders')
      .set('Cookie', cookies.owner)
      .send({ email: r3 })
      .expect(403);

    const sub = await request(app.getHttpServer())
      .post('/owner/restaurants/rest_1/subscription')
      .set('Cookie', cookies.owner)
      .send({ planId: 'pro' })
      .expect(201);
    expect(sub.body.plan.promoted).toBe(true);
    expect(sub.body.subscription.price).toBe(299);

    const riders = await request(app.getHttpServer())
      .post('/owner/restaurants/rest_1/riders')
      .set('Cookie', cookies.owner)
      .send({ email: r3 })
      .expect(201);
    expect(riders.body.limit).toBe(10);
    expect(riders.body.riders.length).toBe(3);

    const list = await request(app.getHttpServer()).get('/restaurants').expect(200);
    expect(list.body[0].id).toBe('rest_1');
    expect(list.body[0].isPromoted).toBe(true);
  });

  it('insights summarize real sales with evidence-backed suggestions', async () => {
    await request(app.getHttpServer())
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

    const res = await request(app.getHttpServer())
      .get('/owner/restaurants/rest_1/insights')
      .set('Cookie', cookies.owner)
      .expect(200);
    expect(res.body.summary.totalOrders).toBeGreaterThan(0);
    expect(res.body.summary.revenue).toBeGreaterThan(0);
    expect(res.body.summary.topItems.length).toBeGreaterThan(0);
    expect(res.body.suggestions.length).toBeGreaterThan(0);
    expect(res.body.suggestions[0].evidence).toBeTruthy();
  });
});
