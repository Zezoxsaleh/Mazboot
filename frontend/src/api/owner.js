import { USE_MOCK_API } from "./config";
import { api } from "./client";
import { toApiError } from "./errors";

import * as mock from "../shared/api/mock/owner";

export async function addMenuItem(restaurantId, itemData) {
  try {
    if (USE_MOCK_API) return await mock.addMenuItem(restaurantId, itemData);
    return await api.post(`/owner/restaurants/${encodeURIComponent(restaurantId)}/menu`, itemData);
  } catch (e) {
    throw toApiError(e);
  }
}

export async function updateMenuItem(restaurantId, itemId, itemData) {
  try {
    if (USE_MOCK_API) return await mock.updateMenuItem(restaurantId, itemId, itemData);
    return await api.put(
      `/owner/restaurants/${encodeURIComponent(restaurantId)}/menu/${encodeURIComponent(itemId)}`,
      itemData
    );
  } catch (e) {
    throw toApiError(e);
  }
}

export async function deleteMenuItem(restaurantId, itemId) {
  try {
    if (USE_MOCK_API) return await mock.deleteMenuItem(restaurantId, itemId);
    return await api.del(
      `/owner/restaurants/${encodeURIComponent(restaurantId)}/menu/${encodeURIComponent(itemId)}`
    );
  } catch (e) {
    throw toApiError(e);
  }
}

export async function createOffer(restaurantId, offerData) {
  try {
    if (USE_MOCK_API) return await mock.createOffer(restaurantId, offerData);
    return await api.post(
      `/owner/restaurants/${encodeURIComponent(restaurantId)}/offers`,
      offerData
    );
  } catch (e) {
    throw toApiError(e);
  }
}

export async function updateOffer(restaurantId, offerId, offerData) {
  try {
    if (USE_MOCK_API) return await mock.updateOffer(restaurantId, offerId, offerData);
    return await api.put(
      `/owner/restaurants/${encodeURIComponent(restaurantId)}/offers/${encodeURIComponent(offerId)}`,
      offerData
    );
  } catch (e) {
    throw toApiError(e);
  }
}

export async function deleteOffer(restaurantId, offerId) {
  try {
    if (USE_MOCK_API) return await mock.deleteOffer(restaurantId, offerId);
    return await api.del(
      `/owner/restaurants/${encodeURIComponent(restaurantId)}/offers/${encodeURIComponent(offerId)}`
    );
  } catch (e) {
    throw toApiError(e);
  }
}

export async function getMonthlyReport(restaurantId, year, month) {
  try {
    if (USE_MOCK_API) return await mock.getMonthlyReport(restaurantId, year, month);
    return await api.get(`/owner/restaurants/${encodeURIComponent(restaurantId)}/reports/monthly`, {
      query: { year, month },
    });
  } catch (e) {
    throw toApiError(e);
  }
}


export async function listAddonGroups(restaurantId) {
  try {
    if (USE_MOCK_API) return [];
    return await api.get(`/owner/restaurants/${encodeURIComponent(restaurantId)}/addon-groups`);
  } catch (e) { throw toApiError(e); }
}

export async function createAddonGroup(restaurantId, group) {
  try {
    if (USE_MOCK_API) return { ...group, id: `mock-${Date.now()}` };
    return await api.post(`/owner/restaurants/${encodeURIComponent(restaurantId)}/addon-groups`, group);
  } catch (e) { throw toApiError(e); }
}

export async function deleteAddonGroup(restaurantId, groupId) {
  try {
    if (USE_MOCK_API) return { deleted: true };
    return await api.del(`/owner/restaurants/${encodeURIComponent(restaurantId)}/addon-groups/${encodeURIComponent(groupId)}`);
  } catch (e) { throw toApiError(e); }
}

export async function uploadImage(dataUrl) {
  try {
    if (USE_MOCK_API) return { url: dataUrl };
    return await api.post("/owner/uploads/image", { dataUrl });
  } catch (e) { throw toApiError(e); }
}

export async function updateRestaurant(restaurantId, data) {
  try {
    if (USE_MOCK_API) return data;
    return await api.patch(`/owner/restaurants/${encodeURIComponent(restaurantId)}`, data);
  } catch (e) { throw toApiError(e); }
}

export async function listPlans() {
  try {
    if (USE_MOCK_API) return [];
    return await api.get("/subscription-plans");
  } catch (e) { throw toApiError(e); }
}

export async function getSubscription(restaurantId) {
  try {
    if (USE_MOCK_API) return null;
    return await api.get(`/owner/restaurants/${encodeURIComponent(restaurantId)}/subscription`);
  } catch (e) { throw toApiError(e); }
}

export async function subscribe(restaurantId, planId) {
  try {
    if (USE_MOCK_API) return null;
    return await api.post(`/owner/restaurants/${encodeURIComponent(restaurantId)}/subscription`, { planId });
  } catch (e) { throw toApiError(e); }
}

export async function cancelSubscription(restaurantId) {
  try {
    if (USE_MOCK_API) return null;
    return await api.del(`/owner/restaurants/${encodeURIComponent(restaurantId)}/subscription`);
  } catch (e) { throw toApiError(e); }
}

export async function listRestaurantRiders(restaurantId) {
  try {
    if (USE_MOCK_API) return { limit: null, riders: [] };
    return await api.get(`/owner/restaurants/${encodeURIComponent(restaurantId)}/riders`);
  } catch (e) { throw toApiError(e); }
}

export async function assignRestaurantRider(restaurantId, email) {
  try {
    if (USE_MOCK_API) return { limit: null, riders: [] };
    return await api.post(`/owner/restaurants/${encodeURIComponent(restaurantId)}/riders`, { email });
  } catch (e) { throw toApiError(e); }
}

export async function removeRestaurantRider(restaurantId, riderUserId) {
  try {
    if (USE_MOCK_API) return { limit: null, riders: [] };
    return await api.del(`/owner/restaurants/${encodeURIComponent(restaurantId)}/riders/${encodeURIComponent(riderUserId)}`);
  } catch (e) { throw toApiError(e); }
}

export async function getInsights(restaurantId) {
  try {
    if (USE_MOCK_API) return null;
    return await api.get(`/owner/restaurants/${encodeURIComponent(restaurantId)}/insights`);
  } catch (e) { throw toApiError(e); }
}
