import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';

describe('Owner + admin (e2e)', () => {
  let app: NestFastifyApplication;
  const cookies: Record<string, string[]> = {};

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
    cookies.owner = await login('owner@mazboot.local');
    cookies.admin = await login('admin@mazboot.local');
    cookies.customer = await login('customer@mazboot.local');
  });

  afterAll(async () => {
    await app.close();
  });

  it('owner manages menu items on their restaurant only', async () => {
    const created = await request(app.getHttpServer())
      .post('/owner/restaurants/rest_1/menu')
      .set('Cookie', cookies.owner)
      .send({ name: 'E2E Special', price: 99, category: 'Mains', desc: 'test' })
      .expect(201);
    expect(created.body.price).toBe(99);

    await request(app.getHttpServer())
      .delete(`/owner/restaurants/rest_1/menu/${created.body.id}`)
      .set('Cookie', cookies.owner)
      .expect(200);

    // rest_2 belongs to nobody — owner cannot touch it.
    await request(app.getHttpServer())
      .post('/owner/restaurants/rest_2/menu')
      .set('Cookie', cookies.owner)
      .send({ name: 'Nope', price: 10, category: 'Mains' })
      .expect(403);
    // Customers cannot use owner APIs.
    await request(app.getHttpServer())
      .post('/owner/restaurants/rest_1/menu')
      .set('Cookie', cookies.customer)
      .send({ name: 'Nope', price: 10, category: 'Mains' })
      .expect(403);
  });

  it('monthly report aggregates real orders', async () => {
    const now = new Date();
    const res = await request(app.getHttpServer())
      .get(`/owner/restaurants/rest_1/reports/monthly?year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}`)
      .set('Cookie', cookies.owner)
      .expect(200);
    expect(res.body.totalOrders).toBeGreaterThanOrEqual(1);
    expect(res.body.totalRevenue).toBeGreaterThan(0);
    expect(res.body.categoryStats).toBeTypeOf('object');
  });

  it('admin approves a pending owner and assigns a restaurant', async () => {
    const email = `pending-owner-${Date.now()}@test.com`;
    const reg = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: 'password123', fullName: 'Pending Owner', role: 'OWNER' })
      .expect(201);
    expect(reg.body.user.status).toBe('PENDING_APPROVAL');
    const pendingCookies = reg.headers['set-cookie'] as unknown as string[];

    // Pending owner cannot create a restaurant yet.
    await request(app.getHttpServer())
      .post('/owner/restaurants')
      .set('Cookie', pendingCookies)
      .send({ name: 'Pending Place', cuisine: 'Egyptian' })
      .expect(403);

    const pending = await request(app.getHttpServer())
      .get('/admin/users?status=PENDING_APPROVAL')
      .set('Cookie', cookies.admin)
      .expect(200);
    expect(pending.body.some((u: { email: string }) => u.email === email)).toBe(true);

    await request(app.getHttpServer())
      .patch(`/admin/users/${reg.body.user.id}/status`)
      .set('Cookie', cookies.admin)
      .send({ status: 'ACTIVE' })
      .expect(200);

    const created = await request(app.getHttpServer())
      .post('/owner/restaurants')
      .set('Cookie', pendingCookies)
      .send({ name: 'Pending Place', cuisine: 'Egyptian', area: 'Dokki' })
      .expect(201);
    expect(created.body.status).toBe('pending');

    // Not public until admin approves.
    const list = await request(app.getHttpServer()).get('/restaurants').expect(200);
    expect(list.body.some((r: { id: string }) => r.id === created.body.id)).toBe(false);
    await request(app.getHttpServer())
      .patch(`/admin/restaurants/${created.body.id}/status`)
      .set('Cookie', cookies.admin)
      .send({ status: 'APPROVED' })
      .expect(200);
    const listAfter = await request(app.getHttpServer()).get('/restaurants').expect(200);
    expect(listAfter.body.some((r: { id: string }) => r.id === created.body.id)).toBe(true);
    // Clean up so the public list stays at the seeded restaurants.
    await request(app.getHttpServer())
      .patch(`/admin/restaurants/${created.body.id}/status`)
      .set('Cookie', cookies.admin)
      .send({ status: 'SUSPENDED' })
      .expect(200);
  });

  it('favourites and notifications work for customers', async () => {
    const added = await request(app.getHttpServer())
      .post('/favourites/rest_1')
      .set('Cookie', cookies.customer)
      .expect(201);
    expect(added.body).toContain('rest_1');
    const removed = await request(app.getHttpServer())
      .delete('/favourites/rest_1')
      .set('Cookie', cookies.customer)
      .expect(200);
    expect(removed.body).not.toContain('rest_1');

    const notifications = await request(app.getHttpServer())
      .get('/notifications')
      .set('Cookie', cookies.owner)
      .expect(200);
    expect(Array.isArray(notifications.body)).toBe(true);
  });
});
