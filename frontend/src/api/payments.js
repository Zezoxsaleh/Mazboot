import { loadStripe } from "@stripe/stripe-js";
import { api } from "./client";
import { USE_MOCK_API } from "./config";

export const STRIPE_PUBLISHABLE_KEY =
  (typeof import.meta !== "undefined" && import.meta.env && import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY) || "";

export const stripeEnabled = !USE_MOCK_API && Boolean(STRIPE_PUBLISHABLE_KEY);

let stripePromise = null;
export function getStripe() {
  if (!stripeEnabled) return null;
  if (!stripePromise) stripePromise = loadStripe(STRIPE_PUBLISHABLE_KEY);
  return stripePromise;
}

export async function createPaymentIntent(orderId) {
  return api.post(`/payments/orders/${encodeURIComponent(orderId)}/intent`);
}

export async function getPaymentStatus(orderId) {
  return api.get(`/payments/orders/${encodeURIComponent(orderId)}`);
}

export async function fetchPaymentMethods() {
  if (USE_MOCK_API) return { cash: true, stripe: false, paymob: { card: false, wallet: false, fawry: false } };
  return api.get("/payments/methods");
}

/** Start Paymob payment: returns { redirectUrl } or { referenceCode } (Fawry). */
export async function initiatePaymob(orderId, walletPhone) {
  return api.post(`/payments/orders/${encodeURIComponent(orderId)}/paymob`, { walletPhone });
}
