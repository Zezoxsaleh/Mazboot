import 'dotenv/config';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import { createHmac } from 'crypto';
import { createServer, type Server } from 'http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';

const HMAC_SECRET = 'test-hmac-secret';

function sign(obj: Record<string, any>): string {
  const fields = [
    obj.amount_cents, obj.created_at, obj.currency, obj.error_occured,
    obj.has_parent_transaction, obj.id, obj.integration_id, obj.is_3d_secure,
    obj.is_auth, obj.is_capture, obj.is_refunded, obj.is_standalone_payment,
    obj.is_voided, obj.order.id, obj.owner, obj.pending,
    obj.source_data.pan, obj.source_data.sub_type, obj.source_data.type, obj.success,
  ];
  return createHmac('sha512', HMAC_SECRET).update(fields.join('')).digest('hex');
}

describe('Paymob payments (e2e, stubbed API)', () => {
  let app: NestFastifyApplication;
  let stub: Server;
  let customer: string[];
  let paymobOrderSeq = 9000;

  const createOrder = async (paymentMethod: string) => {
    const res = await request(app.getHttpServer())
      .post('/orders')
      .set('Cookie', customer)
      .send({
        restaurantId: 'rest_1',
        items: [{ menuItemId: 'item_101', quantity: 2 }],
        address: '12 Nile St, Zamalek',
        phone: '+201012345678',
        paymentMethod,
      })
      .expect(201);
    return res.body.id as string;
  };

  beforeAll(async () => {
    stub = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const json = body ? JSON.parse(body) : {};
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/api/auth/tokens') return res.end(JSON.stringify({ token: 'auth-token' }));
        if (req.url === '/api/ecommerce/orders')
          return res.end(JSON.stringify({ id: ++paymobOrderSeq }));
        if (req.url === '/api/acceptance/payment_keys')
          return res.end(JSON.stringify({ token: 'payment-key' }));
        if (req.url === '/api/acceptance/payments/pay') {
          if (json.source?.subtype === 'WALLET')
            return res.end(JSON.stringify({ redirect_url: 'https://wallet.example/confirm' }));
          return res.end(JSON.stringify({ data: { bill_reference: 123456789 } }));
        }
        res.statusCode = 404;
        res.end('{}');
      });
    });
    await new Promise<void>((resolve) => stub.listen(0, resolve));
    const port = (stub.address() as { port: number }).port;
    process.env.PAYMOB_API_BASE = `http://127.0.0.1:${port}`;
    process.env.PAYMOB_API_KEY = 'test-api-key';
    process.env.PAYMOB_HMAC_SECRET = HMAC_SECRET;
    process.env.PAYMOB_INTEGRATION_CARD = '111';
    process.env.PAYMOB_INTEGRATION_WALLET = '222';
    process.env.PAYMOB_INTEGRATION_FAWRY = '333';
    process.env.PAYMOB_IFRAME_ID = '777';

    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter());
    await app.register(fastifyCookie);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'customer@mazboot.local', password: 'password123' })
      .expect(200);
    customer = login.headers['set-cookie'] as unknown as string[];
  });

  afterAll(async () => {
    await app.close();
    stub.close();
  });

  it('reports configured methods and initiates card, wallet and Fawry', async () => {
    const methods = await request(app.getHttpServer()).get('/payments/methods').expect(200);
    expect(methods.body.paymob).toEqual({ card: true, wallet: true, fawry: true });

    const cardOrder = await createOrder('card');
    const card = await request(app.getHttpServer())
      .post(`/payments/orders/${cardOrder}/paymob`)
      .set('Cookie', customer)
      .send({})
      .expect(201);
    expect(card.body.redirectUrl).toContain('/api/acceptance/iframes/777?payment_token=payment-key');

    const walletOrder = await createOrder('wallet');
    const wallet = await request(app.getHttpServer())
      .post(`/payments/orders/${walletOrder}/paymob`)
      .set('Cookie', customer)
      .send({ walletPhone: '01012345678' })
      .expect(201);
    expect(wallet.body.redirectUrl).toBe('https://wallet.example/confirm');

    const fawryOrder = await createOrder('fawry');
    const fawry = await request(app.getHttpServer())
      .post(`/payments/orders/${fawryOrder}/paymob`)
      .set('Cookie', customer)
      .send({})
      .expect(201);
    expect(fawry.body.referenceCode).toBe('123456789');
  });

  it('HMAC-verified callback is the only path to PAID', async () => {
    const orderId = await createOrder('card');
    const initiated = await request(app.getHttpServer())
      .post(`/payments/orders/${orderId}/paymob`)
      .set('Cookie', customer)
      .send({})
      .expect(201);

    const obj = {
      amount_cents: 13500,
      created_at: '2026-12-28T12:00:00.000000',
      currency: 'EGP',
      error_occured: false,
      has_parent_transaction: false,
      id: 555001,
      integration_id: 111,
      is_3d_secure: true,
      is_auth: false,
      is_capture: false,
      is_refunded: false,
      is_standalone_payment: true,
      is_voided: false,
      order: { id: Number(initiated.body.paymobOrderId) },
      owner: 42,
      pending: false,
      source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' },
      success: true,
    };

    // Forged callback is rejected and changes nothing.
    await request(app.getHttpServer())
      .post('/payments/paymob/webhook?hmac=deadbeef')
      .send({ type: 'TRANSACTION', obj })
      .expect(400);
    let status = await request(app.getHttpServer())
      .get(`/payments/orders/${orderId}`)
      .set('Cookie', customer)
      .expect(200);
    expect(status.body.paymentStatus).toBe('pending');

    await request(app.getHttpServer())
      .post(`/payments/paymob/webhook?hmac=${sign(obj)}`)
      .send({ type: 'TRANSACTION', obj })
      .expect(201);
    status = await request(app.getHttpServer())
      .get(`/payments/orders/${orderId}`)
      .set('Cookie', customer)
      .expect(200);
    expect(status.body.paymentStatus).toBe('paid');
  });
});
