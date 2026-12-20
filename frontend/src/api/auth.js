import { USE_MOCK_API } from "./config";
import { api } from "./client";
import { toApiError } from "./errors";

const normalizeUser = (u) =>
  u && {
    id: u.id,
    email: u.email,
    name: u.fullName || u.name || u.email.split("@")[0],
    role: String(u.role || "customer").toLowerCase(),
    status: u.status,
  };

export async function loginRequest(email, password, selectedRole) {
  try {
    if (USE_MOCK_API) {
      if (!email || !password) throw new Error("Email and password are required");
      return { user: normalizeUser({ email, role: selectedRole || "customer" }) };
    }
    const data = await api.post("/auth/login", { email, password });
    return { user: normalizeUser(data.user) };
  } catch (e) {
    throw toApiError(e);
  }
}

export async function registerRequest({ name, email, password, role }) {
  try {
    if (USE_MOCK_API) {
      return { user: normalizeUser({ email, fullName: name, role: role || "customer" }) };
    }
    const data = await api.post("/auth/register", {
      email,
      password,
      fullName: name,
      role: String(role || "customer").toUpperCase(),
    });
    return { user: normalizeUser(data.user) };
  } catch (e) {
    throw toApiError(e);
  }
}

export async function meRequest() {
  if (USE_MOCK_API) return null;
  try {
    return normalizeUser(await api.get("/auth/me"));
  } catch {
    return null;
  }
}

export async function logoutRequest() {
  if (USE_MOCK_API) return;
  try {
    await api.post("/auth/logout");
  } catch {
    // Session cookie may already be gone; local logout proceeds regardless.
  }
}
