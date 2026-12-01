import { describe, expect, it } from "vitest";
import { envPositiveNumber } from "@/lib/env-number";

describe("envPositiveNumber — env angka aman", () => {
  it("nilai valid dipakai; kosong/spasi/teks/0/negatif/undefined → default", () => {
    expect(envPositiveNumber("25", 10)).toBe(25);
    expect(envPositiveNumber(" 2.5 ", 10)).toBe(2.5);
    for (const v of [undefined, "", "   ", "abc", "0", "-5", "Infinity"]) expect(envPositiveNumber(v, 10)).toBe(10);
  });
});
