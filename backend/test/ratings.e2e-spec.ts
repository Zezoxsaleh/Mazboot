import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';

describe('Verified ratings (e2e)', () => {
  let app: NestFastifyApplication;
  const cookies: Record<string, string[]> = {};

  const login = async (email: string) => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'password123' })
      .expect(200);
    return res.headers['set-cookie'] as unknown as string[];
  };

  const deliverOrder = async (itemIds: string[]) => {
    const order = await request(app.getHttpServer())
      .post('/orders')
      .set('Cookie', cookies.customer)
      .send({
        restaurantId: 'rest_1',
        items: itemIds.map((menuItemId) => ({ menuItemId, quantity: 1 })),
        address: '12 Nile St, Zamalek',
        phone: '+201012345678',
        paymentMethod: 'cash',
      })
      .expect(201);
    const orderId = order.body.id as string;
    for (const status of ['confirmed', 'preparing', 'ready_for_pickup']) {
      await request(app.getHttpServer())
        .patch(`/orders/${orderId}/status`)
        .set('Cookie', cookies.owner)
        .send({ status })
        .expect(200);
    }
    await request(app.getHttpServer())
      .post(`/rider/deliveries/${orderId}/accept`)
      .set('Cookie', cookies.rider)
      .send({})
      .expect(201);
    for (const status of ['picked_up', 'delivered']) {
      await request(app.getHttpServer())
        .patch(`/rider/deliveries/${orderId}/status`)
        .set('Cookie', cookies.rider)
        .send({ status })
        .expect(200);
    }
    return orderId;
  };

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
    await app.register(fastifyCookie);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const reg = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: `ratings-${Date.now()}@test.com`,
        password: 'password123',
        fullName: 'Ratings Customer',
      })
      .expect(201);
    cookies.customer = reg.headers['set-cookie'] as unknown as string[];
    cookies.owner = await login('owner@mazboot.local');
    cookies.rider = await login('rider@mazboot.local');
    // Other suites may have created extra available riders; suspend them so
    // auto-dispatch deterministically offers to the seeded rider here.
    const admin = await login('admin@mazboot.local');
    const users = await request(app.getHttpServer())
      .get('/admin/users')
      .set('Cookie', admin)
      .expect(200);
    for (const u of users.body) {
      if (u.role === 'RIDER' && u.email !== 'rider@mazboot.local' && u.status === 'ACTIVE') {
        await request(app.getHttpServer())
          .patch(`/admin/users/${u.id}/status`)
          .set('Cookie', admin)
          .send({ status: 'SUSPENDED' })
          .expect(200);
      }
    }
    await request(app.getHttpServer())
      .patch('/rider/profile')
      .set('Cookie', cookies.rider)
      .send({ isAvailable: true, maxActiveOrders: 5 })
      .expect(200);
    await request(app.getHttpServer())
      .post('/rider/location')
      .set('Cookie', cookies.rider)
      .send({ lat: 30.062, lng: 31.22 })
      .expect(201);
  });

  afterAll(async () => {
    await app.close();
  });

  it('item rating needs a delivered purchase, once per user; restaurant needs 3 items', async () => {
    await deliverOrder(['item_101', 'item_102']);

    const eligibility = await request(app.getHttpServer())
      .get('/restaurants/rest_1/rating-eligibility')
      .set('Cookie', cookies.customer)
      .expect(200);
    expect(eligibility.body.distinctDeliveredItems).toBe(2);
    expect(eligibility.body.canReviewRestaurant).toBe(false);
    const byItem = Object.fromEntries(
      eligibility.body.items.map((i: { menuItemId: string }) => [i.menuItemId, i]),
    );
    expect(byItem.item_101.canRate).toBe(true);
    expect(byItem.item_103.canRate).toBe(false);

    // Not bought -> locked.
    await request(app.getHttpServer())
      .post('/menu-items/item_103/ratings')
      .set('Cookie', cookies.customer)
      .send({ rating: 5, comment: 'never tried it' })
      .expect(403);

    // Verified buyer rates once.
    const rated = await request(app.getHttpServer())
      .post('/menu-items/item_101/ratings')
      .set('Cookie', cookies.customer)
      .send({ rating: 5, comment: 'Great koshary' })
      .expect(201);
    expect(rated.body.verifiedPurchase).toBe(true);
    expect(rated.body.itemRatingAverage).toBe(5);
    await request(app.getHttpServer())
      .post('/menu-items/item_101/ratings')
      .set('Cookie', cookies.customer)
      .send({ rating: 1 })
      .expect(409);

    // Only 2 distinct items tried -> restaurant review still locked.
    await request(app.getHttpServer())
      .post('/restaurants/rest_1/reviews')
      .set('Cookie', cookies.customer)
      .send({ rating: 5, comment: 'too soon' })
      .expect(403);

    // Third distinct item unlocks the restaurant review, once per user.
    await deliverOrder(['item_103', 'item_101']);
    const unlocked = await request(app.getHttpServer())
      .get('/restaurants/rest_1/rating-eligibility')
      .set('Cookie', cookies.customer)
      .expect(200);
    expect(unlocked.body.distinctDeliveredItems).toBe(3);
    expect(unlocked.body.canReviewRestaurant).toBe(true);

    const review = await request(app.getHttpServer())
      .post('/restaurants/rest_1/reviews')
      .set('Cookie', cookies.customer)
      .send({ rating: 5, comment: 'Tried three items, all great' })
      .expect(201);
    expect(review.body.verifiedPurchase).toBe(true);
    await request(app.getHttpServer())
      .post('/restaurants/rest_1/reviews')
      .set('Cookie', cookies.customer)
      .send({ rating: 4, comment: 'again' })
      .expect(409);

    // Aggregates are visible on the menu and reviews carry the badge.
    const restaurant = await request(app.getHttpServer()).get('/restaurants/rest_1').expect(200);
    const koshary = restaurant.body.items.find((i: { id: string }) => i.id === 'item_101');
    expect(koshary.rating).toBe(5);
    expect(koshary.ratingCount).toBeGreaterThanOrEqual(1);
    const reviews = await request(app.getHttpServer())
      .get('/restaurants/rest_1/reviews')
      .expect(200);
    expect(reviews.body[0].verifiedPurchase).toBe(true);
    const itemRatings = await request(app.getHttpServer())
      .get('/restaurants/menu-items/item_101/ratings')
      .expect(200);
    expect(itemRatings.body[0].verifiedPurchase).toBe(true);
  });
});
