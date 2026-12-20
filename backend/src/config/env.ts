export function validateEnv(config: Record<string, unknown>) {
  const required = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
  for (const key of required) {
    const value = config[key];
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(`Missing required environment variable: ${key}`);
    }
    if (key.startsWith('JWT_') && value.length < 32) {
      throw new Error(`${key} must be at least 32 characters`);
    }
  }
  return config;
}
