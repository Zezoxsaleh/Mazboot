import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { eq } from 'drizzle-orm';
import Stripe from 'stripe';
import type { AuthenticatedUser } from '../auth/auth.types';
import { DB, type Db } from '../db/db.module';
import { notifications, orders, payments, users } from '../db/schema';
import { PaymobService, type PaymobMethod } from './paymob.service';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private stripeClient: Stripe | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly config: ConfigService,
    private readonly events: EventEmitter2,
    private readonly paymob: PaymobService,
  ) {}

  get configured(): boolean {
    return Boolean(this.config.get<string>('STRIPE_SECRET_KEY'));
  }

  private stripe(): Stripe {
    const key = this.config.get<string>('STRIPE_SECRET_KEY');
    if (!key) {
      throw new ServiceUnavailableException(
        'Card payments are not configured (STRIPE_SECRET_KEY missing)',
      );
    }
    if (!this.stripeClient) {
      const host = this.config.get<string>('STRIPE_API_HOST');
      this.stripeClient = new Stripe(key, {
        // Optional overrides exist for stripe-mock / local testing.
        ...(host
          ? {
              host,
              port: Number(this.config.get<string>('STRIPE_API_PORT') ?? 12111),
              protocol: (this.config.get<string>('STRIPE_API_PROTOCOL') ?? 'http') as 'http',
            }
          : {}),
      });
    }
    return this.stripeClient;
  }

  /**
   * Create (or reuse) a PaymentIntent for a card/wallet order.
   * Amount always comes from the order row — never from the client.
   */
  async createIntent(user: AuthenticatedUser, orderId: string) {
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order || order.customerId !== user.id) throw new NotFoundException('Order not found');
    if (order.paymentMethod === 'CASH') {
      throw new BadRequestException('Cash orders do not need a payment intent');
    }
    if (order.status === 'CANCELLED') throw new BadRequestException('Order is cancelled');

    const [payment] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, order.id))
      .limit(1);
    if (!payment) throw new NotFoundException('Payment record not found');
    if (payment.status === 'PAID') throw new BadRequestException('Order is already paid');

    const stripe = this.stripe();

    if (payment.providerIntentId) {
      const existing = await stripe.paymentIntents.retrieve(payment.providerIntentId);
      if (existing.status !== 'canceled' && existing.status !== 'succeeded') {
        return { clientSecret: existing.client_secret, paymentStatus: payment.status.toLowerCase() };
      }
    }

    const intent = await stripe.paymentIntents.create(
      {
        amount: order.totalMinor,
        currency: (this.config.get<string>('STRIPE_CURRENCY') ?? 'egp').toLowerCase(),
        automatic_payment_methods: { enabled: true },
        metadata: { orderId: order.id, orderNumber: order.orderNumber },
        description: `Mazboot order ${order.orderNumber}`,
      },
      { idempotencyKey: `order-${order.id}-intent` },
    );

    await this.db
      .update(payments)
      .set({ provider: 'stripe', providerIntentId: intent.id, status: 'PENDING' })
      .where(eq(payments.id, payment.id));

    return { clientSecret: intent.client_secret, paymentStatus: 'pending' };
  }

  /** Which payment routes are actually configured, for the checkout UI. */
  availableMethods() {
    return {
      cash: true,
      stripe: this.configured,
      paymob: this.paymob.availableMethods(),
    };
  }

  /**
   * Start a Paymob payment (card iframe / wallet redirect / Fawry code).
   * The order's paymentMethod decides the route; amount from the DB only.
   * PAID still only ever comes from the HMAC-verified callback.
   */
  async initiatePaymob(user: AuthenticatedUser, orderId: string, walletPhone?: string) {
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order || order.customerId !== user.id) throw new NotFoundException('Order not found');
    if (order.paymentMethod === 'CASH') {
      throw new BadRequestException('Cash orders do not need online payment');
    }
    if (order.status === 'CANCELLED') throw new BadRequestException('Order is cancelled');
    const [payment] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, order.id))
      .limit(1);
    if (!payment) throw new NotFoundException('Payment record not found');
    if (payment.status === 'PAID') throw new BadRequestException('Order is already paid');

    const method = order.paymentMethod.toLowerCase() as PaymobMethod;
    if (method === 'wallet' && !walletPhone) {
      throw new BadRequestException('Wallet phone number is required (e.g. Vodafone Cash)');
    }
    const [customer] = await this.db.select().from(users).where(eq(users.id, user.id)).limit(1);
    const [firstName, ...rest] = (customer?.fullName ?? 'Customer').split(' ');
    const result = await this.paymob.initiate({
      method,
      amountMinor: order.totalMinor,
      // Unique per attempt so retries never collide at Paymob.
      merchantOrderId: `${order.orderNumber}-${Date.now()}`,
      walletPhone,
      billing: {
        firstName,
        lastName: rest.join(' '),
        email: customer?.email ?? 'customer@mazboot.local',
        phone: walletPhone ?? order.phone,
        address: order.address,
      },
    });
    await this.db
      .update(payments)
      .set({ provider: 'paymob', providerIntentId: result.paymobOrderId, status: 'PENDING' })
      .where(eq(payments.id, payment.id));
    return { provider: 'paymob', method, paymentStatus: 'pending', ...result };
  }

  /**
   * Paymob Transaction Processed callback — the only path that marks a
   * Paymob payment PAID. HMAC-verified; amount and currency re-checked
   * against our order before anything changes.
   */
  async handlePaymobCallback(body: { type?: string; obj?: Record<string, any> }, hmac?: string) {
    const obj = body?.obj;
    if (!obj || body.type !== 'TRANSACTION') return { received: true, ignored: 'not a transaction' };
    if (!this.paymob.verifyCallback(obj, hmac)) {
      this.logger.warn('Paymob callback HMAC verification failed');
      throw new BadRequestException('Invalid HMAC');
    }
    const paymobOrderId = String(obj.order?.id ?? '');
    const [payment] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.providerIntentId, paymobOrderId))
      .limit(1);
    if (!payment) return { received: true, ignored: 'unknown paymob order' };
    if (obj.amount_cents !== payment.amountMinor || obj.currency !== 'EGP') {
      this.logger.warn(`Paymob amount mismatch for payment ${payment.id}`);
      throw new BadRequestException('Amount mismatch');
    }
    if (obj.success === true && !obj.is_refunded && !obj.is_voided) {
      await this.db
        .update(payments)
        .set({ providerTransactionId: String(obj.id) })
        .where(eq(payments.id, payment.id));
      await this.markPaid(payment.orderId, paymobOrderId);
    } else if (obj.is_refunded || obj.is_voided) {
      await this.db
        .update(payments)
        .set({ status: 'REFUNDED' })
        .where(eq(payments.id, payment.id));
    } else if (obj.pending === true) {
      // e.g. Fawry code issued, waiting for cash payment — stays PENDING.
      await this.db
        .update(payments)
        .set({ providerTransactionId: String(obj.id) })
        .where(eq(payments.id, payment.id));
    } else {
      await this.db
        .update(payments)
        .set({ status: 'FAILED', failureReason: String(obj.data?.message ?? 'declined') })
        .where(eq(payments.id, payment.id));
      await this.notifyCustomer(payment.orderId, 'payment.failed', 'Payment failed — please retry');
    }
    return { received: true };
  }

  async paymentStatus(user: AuthenticatedUser, orderId: string) {
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order || (order.customerId !== user.id && user.role !== 'ADMIN')) {
      throw new NotFoundException('Order not found');
    }
    const [payment] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, order.id))
      .limit(1);
    return {
      orderId: order.id,
      paymentMethod: order.paymentMethod.toLowerCase(),
      paymentStatus: payment?.status.toLowerCase() ?? null,
      amountMinor: payment?.amountMinor ?? order.totalMinor,
    };
  }

  /**
   * Stripe webhook: the only path that marks a card payment PAID.
   * Signature is verified against STRIPE_WEBHOOK_SECRET over the raw body.
   */
  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined) {
    const secret = this.config.get<string>('STRIPE_WEBHOOK_SECRET');
    if (!secret) {
      throw new ServiceUnavailableException('Stripe webhook secret is not configured');
    }
    if (!rawBody || !signature) throw new BadRequestException('Missing webhook signature');

    let event: Stripe.Event;
    try {
      // constructEvent only needs the SDK's crypto helpers, not a real key.
      const stripe = new Stripe(this.config.get<string>('STRIPE_SECRET_KEY') ?? 'sk_test_unused');
      event = stripe.webhooks.constructEvent(rawBody, signature, secret);
    } catch (error) {
      this.logger.warn(`Webhook signature verification failed: ${(error as Error).message}`);
      throw new BadRequestException('Invalid webhook signature');
    }

    const intent = event.data.object as Stripe.PaymentIntent;
    const orderId = intent.metadata?.orderId;
    if (!orderId) return { received: true, ignored: 'no orderId metadata' };

    if (event.type === 'payment_intent.succeeded') {
      await this.markPaid(orderId, intent.id);
    } else if (event.type === 'payment_intent.payment_failed') {
      await this.db
        .update(payments)
        .set({ status: 'FAILED' })
        .where(eq(payments.orderId, orderId));
      await this.notifyCustomer(orderId, 'payment.failed', 'Card payment failed — please retry');
    } else if (event.type === 'charge.refunded') {
      await this.db
        .update(payments)
        .set({ status: 'REFUNDED' })
        .where(eq(payments.orderId, orderId));
    }
    return { received: true };
  }

  private async markPaid(orderId: string, intentId: string) {
    const [payment] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .limit(1);
    if (!payment || payment.status === 'PAID') return; // webhook retries are idempotent
    await this.db
      .update(payments)
      .set({ status: 'PAID', providerIntentId: intentId })
      .where(eq(payments.id, payment.id));
    await this.notifyCustomer(orderId, 'payment.succeeded', 'Payment received');
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (order) {
      this.events.emit('order.status', {
        orderId: order.id,
        orderNumber: order.orderNumber,
        status: order.status.toLowerCase(),
        customerId: order.customerId,
        paymentStatus: 'paid',
      });
    }
  }

  private async notifyCustomer(orderId: string, type: string, title: string) {
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) return;
    await this.db.insert(notifications).values({
      userId: order.customerId,
      type,
      title: `${title} for order ${order.orderNumber}`,
      data: { orderId },
    });
    this.events.emit('notification.created', { userId: order.customerId, type, title });
  }

  @OnEvent('order.status')
  async onOrderStatus(event: { orderId: string; status: string }) {
    if (event.status === 'cancelled') await this.refundIfPaid(event.orderId);
  }

  /** Refund a paid card order when it is cancelled. Best-effort, logged. */
  async refundIfPaid(orderId: string) {
    const [payment] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .limit(1);
    if (!payment || payment.status !== 'PAID' || !payment.providerIntentId) return;
    if (payment.provider === 'paymob') {
      if (!payment.providerTransactionId) return;
      try {
        await this.paymob.refund(payment.providerTransactionId, payment.amountMinor);
        await this.db
          .update(payments)
          .set({ status: 'REFUNDED' })
          .where(eq(payments.id, payment.id));
      } catch (error) {
        this.logger.error(`Paymob refund failed for order ${orderId}: ${(error as Error).message}`);
      }
      return;
    }
    if (!this.configured) {
      this.logger.warn(`Order ${orderId} cancelled after payment but Stripe is not configured`);
      return;
    }
    try {
      await this.stripe().refunds.create(
        { payment_intent: payment.providerIntentId },
        { idempotencyKey: `order-${orderId}-refund` },
      );
      await this.db
        .update(payments)
        .set({ status: 'REFUNDED' })
        .where(eq(payments.id, payment.id));
    } catch (error) {
      this.logger.error(`Refund failed for order ${orderId}: ${(error as Error).message}`);
    }
  }
}
