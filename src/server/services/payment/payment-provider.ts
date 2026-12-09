/**
 * Payment is intentionally NOT implemented in this product. This interface is the extension point:
 * implement it (Stripe, YooKassa, …), then call it from booking.service after a booking is created/confirmed.
 */
export interface PaymentIntent {
  id: string;
  status: "requires_payment" | "paid" | "refunded" | "failed";
  amount: number;
  currency: string;
  /** hosted checkout page, if the provider has one */
  payUrl?: string;
}

export interface PaymentProvider {
  readonly name: string;
  createIntent(input: { bookingId: number; amount: number; currency: string; description: string }): Promise<PaymentIntent>;
  getIntent(id: string): Promise<PaymentIntent>;
  refund(id: string, amount?: number): Promise<PaymentIntent>;
  /** verify and parse a provider webhook payload */
  handleWebhook(headers: Headers, rawBody: string): Promise<PaymentIntent | null>;
}

/** Default provider: payments are off. Every call fails loudly so nobody assumes money was taken. */
export class DisabledPaymentProvider implements PaymentProvider {
  readonly name = "disabled";
  private fail(): never {
    throw new Error("Payments are not enabled. Implement PaymentProvider to add them.");
  }
  async createIntent(): Promise<PaymentIntent> {
    return this.fail();
  }
  async getIntent(): Promise<PaymentIntent> {
    return this.fail();
  }
  async refund(): Promise<PaymentIntent> {
    return this.fail();
  }
  async handleWebhook(): Promise<PaymentIntent | null> {
    return null;
  }
}

export const paymentProvider: PaymentProvider = new DisabledPaymentProvider();
