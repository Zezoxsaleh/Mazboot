import { USE_MOCK_API } from "./config";
import { api } from "./client";

export async function getFavourites() {
  if (USE_MOCK_API) return null; // caller falls back to localStorage
  return api.get("/favourites");
}

export async function addFavourite(restaurantId) {
  return api.post(`/favourites/${encodeURIComponent(restaurantId)}`);
}

export async function removeFavourite(restaurantId) {
  return api.del(`/favourites/${encodeURIComponent(restaurantId)}`);
}

export async function getNotifications() {
  if (USE_MOCK_API) return [];
  return api.get("/notifications");
}
