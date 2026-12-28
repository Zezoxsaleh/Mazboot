import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';

export type PaymobMethod = 'card' | 'wallet' | 'fawry';

const HMAC_FIELDS = [
  'amount_cents',
  'created_at',
  'currency',
  'error_occured',
  'has_parent_transaction',
  'id',
  'integration_id',
  'is_3d_secure',
  'is_auth',
  'is_capture',
  'is_refunded',
  'is_standalone_payment',
  'is_voided',
  'order.id',
  'owner',
  'pending',
  'source_data.pan',
  'source_data.sub_type',
  'source_data.type',
  'success',
] as const;

/**
 * Paymob (Accept) integration for Egypt: bank cards / Meeza via iframe,
 * mobile wallets (Vodafone Cash, Orange Cash, e& money) via redirect, and
 * Fawry cash reference codes. One merchant account, one integration id per
 * method, all configured by env — nothing is hardcoded:
 *   PAYMOB_API_KEY, PAYMOB_HMAC_SECRET,
 *   PAYMOB_INTEGRATION_CARD, PAYMOB_INTEGRATION_WALLET, PAYMOB_INTEGRATION_FAWRY,
 *   PAYMOB_IFRAME_ID
 */
@Injectable()
export class PaymobService {
  private readonly logger = new Logger(PaymobService.name);

  constructor(private readonly config: ConfigService) {}

  private get base(): string {
    return (this.config.get<string>('PAYMOB_API_BASE') ?? 'https://accept.paymob.com').replace(
      /\/+$/,
      '',
    );
  }

  integrationId(method: PaymobMethod): string | undefined {
    return this.config.get<string>(`PAYMOB_INTEGRATION_${method.toUpperCase()}`);
  }

  get configured(): boolean {
    return Boolean(this.config.get<string>('PAYMOB_API_KEY'));
  }

  availableMethods() {
    return {
      card: Boolean(this.configured && this.integrationId('card') && this.config.get('PAYMOB_IFRAME_ID')),
      wallet: Boolean(this.configured && this.integrationId('wallet')),
      fawry: Boolean(this.configured && this.integrationId('fawry')),
    };
  }

  private async post<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      this.logger.error(`Paymob ${path} failed (${res.status}): ${text.slice(0, 300)}`);
      throw new ServiceUnavailableException('Paymob request failed');
    }
    return (await res.json()) as T;
  }

  private async authToken(): Promise<string> {
    const apiKey = this.config.get<string>('PAYMOB_API_KEY');
    if (!apiKey) throw new ServiceUnavailableException('Paymob is not configured (PAYMOB_API_KEY missing)');
    const { token } = await this.post<{ token: string }>('/api/auth/tokens', { api_key: apiKey });
    return token;
  }

  /**
   * Register the order with Paymob and mint a payment key for the chosen
   * method. Amount is the order total in piastres, from our DB only.
   * Returns what the frontend needs: iframe/redirect URL, or Fawry reference.
   */
  async initiate(input: {
    method: PaymobMethod;
    amountMinor: number;
    merchantOrderId: string;
    walletPhone?: string;
    billing: { firstName: string; lastName: string; email: string; phone: string; address: string };
  }): Promise<{ redirectUrl?: string; referenceCode?: string; paymobOrderId: string }> {
    const integrationId = this.integrationId(input.method);
    if (!integrationId) {
      throw new ServiceUnavailableException(
        `Paymob ${input.method} is not configured (PAYMOB_INTEGRATION_${input.method.toUpperCase()} missing)`,
      );
    }
    const authToken = await this.authToken();
    const paymobOrder = await this.post<{ id: number }>('/api/ecommerce/orders', {
      auth_token: authToken,
      delivery_needed: false,
      amount_cents: input.amountMinor,
      currency: 'EGP',
      merchant_order_id: input.merchantOrderId,
      items: [],
    });
    const { token: paymentToken } = await this.post<{ token: string }>(
      '/api/acceptance/payment_keys',
      {
        auth_token: authToken,
        amount_cents: input.amountMinor,
        expiration: 3600,
        order_id: paymobOrder.id,
        currency: 'EGP',
        integration_id: Number(integrationId),
        lock_order_when_paid: true,
        billing_data: {
          first_name: input.billing.firstName || 'Customer',
          last_name: input.billing.lastName || 'Mazboot',
          email: input.billing.email,
          phone_number: input.billing.phone,
          apartment: 'NA',
          floor: 'NA',
          street: input.billing.address || 'NA',
          building: 'NA',
          shipping_method: 'NA',
          postal_code: 'NA',
          city: 'Cairo',
          country: 'EG',
          state: 'NA',
        },
      },
    );

    if (input.method === 'card') {
      const iframeId = this.config.get<string>('PAYMOB_IFRAME_ID');
      if (!iframeId) throw new ServiceUnavailableException('PAYMOB_IFRAME_ID missing');
      return {
        redirectUrl: `${this.base}/api/acceptance/iframes/${iframeId}?payment_token=${paymentToken}`,
        paymobOrderId: String(paymobOrder.id),
      };
    }

    // Wallet and Fawry are server-initiated "pay" calls with the payment key.
    const source =
      input.method === 'wallet'
        ? { identifier: input.walletPhone, subtype: 'WALLET' }
        : { identifier: 'AGGREGATOR', subtype: 'AGGREGATOR' };
    const result = await this.post<{
      redirect_url?: string;
      data?: { bill_reference?: string | number };
      bill_reference?: string | number;
    }>('/api/acceptance/payments/pay', { source, payment_token: paymentToken });

    if (input.method === 'wallet') {
      if (!result.redirect_url) throw new ServiceUnavailableException('Wallet redirect missing');
      return { redirectUrl: result.redirect_url, paymobOrderId: String(paymobOrder.id) };
    }
    const reference = result.data?.bill_reference ?? result.bill_reference;
    if (!reference) throw new ServiceUnavailableException('Fawry reference code missing');
    return { referenceCode: String(reference), paymobOrderId: String(paymobOrder.id) };
  }

  /** Verify the Transaction Processed callback HMAC (SHA-512, ?hmac=...). */
  verifyCallback(obj: Record<string, unknown>, hmac: string | undefined): boolean {
    const secret = this.config.get<string>('PAYMOB_HMAC_SECRET');
    if (!secret || !hmac || !obj) return false;
    const read = (path: string): string => {
      let value: unknown = obj;
      for (const part of path.split('.')) {
        value = (value as Record<string, unknown> | null)?.[part];
      }
      if (value === null || value === undefined) return '';
      return String(value); // booleans become "true"/"false", as Paymob signs them
    };
    const signed = HMAC_FIELDS.map(read).join('');
    const expected = createHmac('sha512', secret).update(signed).digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(hmac.toLowerCase());
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async refund(transactionId: string, amountMinor: number): Promise<void> {
    const authToken = await this.authToken();
    await this.post('/api/acceptance/void_refund/refund', {
      auth_token: authToken,
      transaction_id: Number(transactionId),
      amount_cents: amountMinor,
    });
  }
}
