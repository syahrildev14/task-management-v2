import { afterEach, describe, expect, it, vi } from "vitest";
import { cookieSecure } from "@/server/auth/session";

afterEach(() => vi.unstubAllEnvs());

describe("Flag Secure cookie sesi (COOKIE_SECURE)", () => {
  it("default ikut NODE_ENV: production → Secure, development → tidak", () => {
    vi.stubEnv("COOKIE_SECURE", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(cookieSecure()).toBe(true);
    vi.stubEnv("NODE_ENV", "development");
    expect(cookieSecure()).toBe(false);
  });

  it("COOKIE_SECURE=false mematikan Secure walau production (akses http di Wi-Fi/presentasi)", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("COOKIE_SECURE", "false");
    expect(cookieSecure()).toBe(false);
    vi.stubEnv("COOKIE_SECURE", " FALSE ");
    expect(cookieSecure()).toBe(false);
  });

  it("COOKIE_SECURE=true memaksa Secure; nilai lain diabaikan (kembali ke default)", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("COOKIE_SECURE", "true");
    expect(cookieSecure()).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("COOKIE_SECURE", "nggak");
    expect(cookieSecure()).toBe(true);
  });
});
