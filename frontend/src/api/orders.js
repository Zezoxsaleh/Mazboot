/**
 * API Layer for Orders
 * 
 * This module abstracts all order-related API calls. Currently it wraps the fakeApi
 * functions, but when a real backend is implemented, only this file needs to be updated.
 * Components should import from this module instead of calling fakeApi directly.
 * 
 * Benefits:
 * - Single point of change when switching from fake API to real backend
 * - Consistent interface for all order operations
 * - Easy to add logging, caching, or other cross-cutting concerns
 * - Components remain unchanged when backend is implemented
 */

import { USE_MOCK_API } from "./config";
import { api } from "./client";
import { toApiError } from "./errors";

import * as mock from "../shared/api/mock/orders";

/**
 * Fetch all orders for a specific user
 * @param {string} userId - The user identifier (typically email)
 * @returns {Promise<Array>} - Array of order objects
 */
const STATUS_FLOW = ["placed", "confirmed", "preparing", "on_the_way", "delivered"];

export const normalizeOrder = (o) => ({
  ...o,
  statusIndex: Math.max(0, STATUS_FLOW.indexOf(o.status)),
  placedAt: o.placedAt ? new Date(o.placedAt).toLocaleTimeString() : o.placedAt,
  createdAt: o.placedAt,
  customerInfo: o.customerInfo || { address: o.address, phone: o.phone },
});

export const getOrders = async (userId) => {
  try {
    if (USE_MOCK_API) return mock.fetchOrders(userId);
    const orders = await api.get("/orders");
    return orders.map(normalizeOrder);
  } catch (e) {
    throw toApiError(e);
  }
};

/**
 * Update the status of an order
 * @param {string} orderId - The order identifier
 * @param {string} status - The new status value
 * @returns {Promise<Object>} - The updated order object
 */
export const updateOrderStatus = async (orderId, status) => {
  try {
    if (USE_MOCK_API) return mock.updateOrderStatusById(orderId, status);
    const updated = await api.patch(`/orders/${encodeURIComponent(orderId)}/status`, { status });
    return normalizeOrder(updated);
  } catch (e) {
    throw toApiError(e);
  }
};

/**
 * Fetch all orders across all users (for admin/owner views)
 * @returns {Promise<Array>} - Array of all order objects
 */
export const getAllOrders = async () => {
  try {
    if (USE_MOCK_API) return mock.fetchAllOrders();
    const orders = await api.get("/orders");
    return orders.map(normalizeOrder);
  } catch (e) {
    throw toApiError(e);
  }
};

/**
 * Save a new order
 * @param {string} userId - The user identifier
 * @param {Object} order - The order data
 * @returns {Promise<Array>} - Updated array of orders
 */
export const createOrder = async (userId, order) => {
  try {
    if (USE_MOCK_API) {
      const orders = await mock.saveOrder(userId, order);
      return { order, orders };
    }
    const info = order.customerInfo || {};
    const created = await api.post(
      "/orders",
      {
        restaurantId: order.restaurantId,
        items: order.items.map((item) => ({
          ...(item.isOffer ? { offerId: item.id } : { menuItemId: item.id }),
          quantity: item.qty || 1,
          options: item.selections || undefined,
          addonOptionIds: item.addonOptionIds?.length ? item.addonOptionIds : undefined,
        })),
        address: [info.address, info.city].filter(Boolean).join(", "),
        phone: info.phone,
        paymentMethod: info.paymentMethod || "cash",
        promoCode: info.promoCode || undefined,
      },
      { headers: { "Idempotency-Key": order.id } }
    );
    const normalized = normalizeOrder(created);
    const orders = await getOrders(userId);
    return { order: normalized, orders };
  } catch (e) {
    throw toApiError(e);
  }
};