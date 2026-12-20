import { USE_MOCK_API } from "./config";
import { api } from "./client";
import { toApiError } from "./errors";

import * as mock from "../shared/api/mock/rider";

const normalizeDelivery = (d) => ({ ...d, id: d.orderId || d.id });

export async function getAvailableDeliveries() {
  try {
    if (USE_MOCK_API) return await mock.getAvailableDeliveries();
    return (await api.get("/rider/deliveries/available")).map(normalizeDelivery);
  } catch (e) {
    throw toApiError(e);
  }
}

export async function acceptDelivery(riderId, orderId) {
  try {
    if (USE_MOCK_API) return await mock.acceptDelivery(riderId, orderId);
    return normalizeDelivery(await api.post(`/rider/deliveries/${encodeURIComponent(orderId)}/accept`));
  } catch (e) {
    throw toApiError(e);
  }
}

export async function updateDeliveryStatus(riderId, orderId, status) {
  try {
    if (USE_MOCK_API) return await mock.updateDeliveryStatus(riderId, orderId, status);
    const mapped = status === "on_the_way" ? "picked_up" : status;
    const updated = await api.patch(`/rider/deliveries/${encodeURIComponent(orderId)}/status`, {
      status: mapped,
    });
    return { ...updated, id: updated.id };
  } catch (e) {
    throw toApiError(e);
  }
}

export async function getRiderDeliveries(riderId) {
  try {
    if (USE_MOCK_API) return await mock.getRiderDeliveries(riderId);
    return (await api.get("/rider/deliveries")).map(normalizeDelivery);
  } catch (e) {
    throw toApiError(e);
  }
}

export async function getRiderStats(riderId) {
  try {
    if (USE_MOCK_API) return await mock.getRiderStats(riderId);
    return await api.get("/rider/stats");
  } catch (e) {
    throw toApiError(e);
  }
}

