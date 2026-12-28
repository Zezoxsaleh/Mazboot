import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';

describe('Restaurant builder & identity (e2e)', () => {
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
    cookies.customer = await login('customer@mazboot.local');
  });

  afterAll(async () => {
    await app.close();
  });

  it('owner sets logo/delivery mode, uploads an image, builds add-ons; checkout prices them', async () => {
    const upload = await request(app.getHttpServer())
      .post('/owner/uploads/image')
      .set('Cookie', cookies.owner)
      .send({
        dataUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      })
      .expect(201);
    expect(upload.body.url).toMatch(/^\/uploads\/.+\.png$/);

    const updated = await request(app.getHttpServer())
      .patch('/owner/restaurants/rest_1')
      .set('Cookie', cookies.owner)
      .send({ logo: upload.body.url, deliveryMode: 'hybrid' })
      .expect(200);
    expect(updated.body.logo).toBe(upload.body.url);

    const group = await request(app.getHttpServer())
      .post('/owner/restaurants/rest_1/addon-groups')
      .set('Cookie', cookies.owner)
      .send({
        name: 'Sauce (required)',
        isRequired: true,
        minSelect: 1,
        maxSelect: 1,
        options: [
          { name: 'Spicy', priceDelta: 0 },
          { name: 'Garlic', priceDelta: 5 },
        ],
      })
      .expect(201);
    const garlic = group.body.options.find((o: { name: string }) => o.name === 'Garlic');

    const item = await request(app.getHttpServer())
      .post('/owner/restaurants/rest_1/menu')
      .set('Cookie', cookies.owner)
      .send({
        name: 'Builder Test Wrap',
        price: 100,
        category: 'Mains',
        discountPercent: 10,
        addonGroupIds: [group.body.id],
      })
      .expect(201);

    const restaurant = await request(app.getHttpServer()).get('/restaurants/rest_1').expect(200);
    expect(restaurant.body.logo).toBe(upload.body.url);
    const wrap = restaurant.body.items.find((i: { id: string }) => i.id === item.body.id);
    expect(wrap.price).toBe(90); // 10% discount applied
    expect(wrap.originalPrice).toBe(100);
    expect(wrap.addonGroups[0].name).toBe('Sauce (required)');

    // Required add-on missing -> rejected.
    await request(app.getHttpServer())
      .post('/orders')
      .set('Cookie', cookies.customer)
      .send({
        restaurantId: 'rest_1',
        items: [{ menuItemId: item.body.id, quantity: 1 }],
        address: '12 Nile St, Zamalek',
        phone: '+201012345678',
        paymentMethod: 'cash',
      })
      .expect(400);

    // With Garlic (+5): 90 + 5 + 25 delivery = 120.
    const order = await request(app.getHttpServer())
      .post('/orders')
      .set('Cookie', cookies.customer)
      .send({
        restaurantId: 'rest_1',
        items: [{ menuItemId: item.body.id, quantity: 1, addonOptionIds: [garlic.id] }],
        address: '12 Nile St, Zamalek',
        phone: '+201012345678',
        paymentMethod: 'cash',
      })
      .expect(201);
    expect(order.body.total).toBe(120);
    expect(order.body.items[0].addons[0].option).toBe('Garlic');
  });

  it('home feeds are real: active offers and most ordered with restaurant names', async () => {
    const offers = await request(app.getHttpServer()).get('/restaurants/offers').expect(200);
    expect(offers.body.length).toBeGreaterThan(0);
    expect(offers.body[0].restaurant).toBeTruthy();
    expect(offers.body[0].discountedPrice).toBeGreaterThan(0);

    const most = await request(app.getHttpServer()).get('/restaurants/most-ordered').expect(200);
    expect(most.body.length).toBeGreaterThan(0);
    expect(most.body[0].restaurant).toBeTruthy();
    expect(most.body[0].ordersCount).toBeGreaterThan(0);
  });
});
