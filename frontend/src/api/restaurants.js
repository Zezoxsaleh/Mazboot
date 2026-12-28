import { USE_MOCK_API } from "./config";
import { api } from "./client";
import { toApiError } from "./errors";

import * as mock from "../shared/api/mock/restaurants";

export async function fetchRestaurants() {
  try {
    if (USE_MOCK_API) return await mock.fetchRestaurants();
    return await api.get("/restaurants");
  } catch (e) {
    throw toApiError(e);
  }
}

export async function fetchRestaurantById(id) {
  try {
    if (USE_MOCK_API) return await mock.fetchRestaurantById(id);
    return await api.get(`/restaurants/${encodeURIComponent(id)}`);
  } catch (e) {
    throw toApiError(e);
  }
}

export async function submitReview(restaurantId, review) {
  try {
    if (USE_MOCK_API) return await mock.submitReview(restaurantId, review);
    return await api.post(`/restaurants/${encodeURIComponent(restaurantId)}/reviews`, review);
  } catch (e) {
    throw toApiError(e);
  }
}


export async function fetchReviews(restaurantId) {
  try {
    if (USE_MOCK_API) return [];
    return await api.get(`/restaurants/${encodeURIComponent(restaurantId)}/reviews`);
  } catch (e) { throw toApiError(e); }
}

export async function fetchRatingEligibility(restaurantId) {
  try {
    if (USE_MOCK_API) return null;
    return await api.get(`/restaurants/${encodeURIComponent(restaurantId)}/rating-eligibility`);
  } catch (e) { throw toApiError(e); }
}

export async function submitItemRating(menuItemId, rating, comment) {
  try {
    if (USE_MOCK_API) return { menuItemId, rating, comment, verifiedPurchase: true };
    return await api.post(`/menu-items/${encodeURIComponent(menuItemId)}/ratings`, { rating, comment });
  } catch (e) { throw toApiError(e); }
}

export async function fetchActiveOffers() {
  try {
    if (USE_MOCK_API) return [];
    return await api.get("/restaurants/offers");
  } catch (e) { throw toApiError(e); }
}

export async function fetchMostOrdered() {
  try {
    if (USE_MOCK_API) return [];
    return await api.get("/restaurants/most-ordered");
  } catch (e) { throw toApiError(e); }
}
