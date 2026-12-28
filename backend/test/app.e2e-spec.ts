import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';

/** Requires DATABASE_URL pointing at a migrated + seeded database. */
describe('Food Ordering API (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
    await app.register(fastifyCookie);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const server = () => app.getHttpServer();

  it('health + ready', async () => {
    await request(server()).get('/health').expect(200, { status: 'ok' });
    const ready = await request(server()).get('/health/ready').expect(200);
    expect(ready.body.database).toBe('up');
  });

  it('lists seeded restaurants in the frontend shape', async () => {
    const res = await request(server()).get('/restaurants').expect(200);
    expect(res.body.length).toBeGreaterThanOrEqual(4);
    const cairo = res.body.find((r: { id: string }) => r.id === 'rest_1');
    expect(cairo.name).toBe('Cairo Grill House');
    expect(cairo.deliveryTime).toEqual({ min: 25, max: 35 });
    expect(cairo.items.length).toBeGreaterThanOrEqual(6); // other suites may add items
    expect(cairo.items[0].price).toBeGreaterThan(0);
    expect(cairo.offers).toHaveLength(3);
  });

  it('login, me, refresh rotation, reuse detection', async () => {
    const login = await request(server())
      .post('/auth/login')
      .send({ email: 'customer@mazboot.local', password: 'password123' })
      .expect(200);
    expect(login.body.user.role).toBe('CUSTOMER');
    const cookies = login.headers['set-cookie'] as unknown as string[];
    expect(cookies.join(';')).toContain('refresh_token=');

    const me = await request(server()).get('/auth/me').set('Cookie', cookies).expect(200);
    expect(me.body.email).toBe('customer@mazboot.local');

    await request(server()).post('/auth/refresh').set('Cookie', cookies).expect(200);
    // Reusing the rotated token revokes the family.
    await request(server()).post('/auth/refresh').set('Cookie', cookies).expect(401);
  });

  it('rejects wrong password and admin self-registration', async () => {
    await request(server())
      .post('/auth/login')
      .send({ email: 'customer@mazboot.local', password: 'wrong-password' })
      .expect(401);
    await request(server())
      .post('/auth/register')
      .send({ email: 'evil@test.com', password: 'password123', fullName: 'Evil', role: 'ADMIN' })
      .expect(403);
  });
});
