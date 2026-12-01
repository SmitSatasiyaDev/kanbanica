import { describe, expect, it } from "vitest";
import {
  buildIpAddressConfig,
  clientIpHeaderSchema,
  isIpOrCidr,
  trustedProxyIpsSchema,
} from "@/lib/client-ip";

describe("isIpOrCidr", () => {
  it.each([
    "127.0.0.1",
    "10.0.0.0/8",
    "192.0.2.10/32",
    "0.0.0.0/0",
    "::1",
    "2001:db8::/32",
    "2001:db8::1/128",
  ])("accepts %s", (value) => {
    expect(isIpOrCidr(value)).toBe(true);
  });

  it.each([
    "",
    "localhost",
    "10.0.0.256",
    "10.0.0.0/33",
    "2001:db8::/129",
    "10.0.0.0/",
    "10.0.0.0/-1",
    "10.0.0.0/8/8",
    "10.0.0.0/ab",
    "nginx.internal",
  ])("rejects %j", (value) => {
    expect(isIpOrCidr(value)).toBe(false);
  });
});

describe("TRUSTED_PROXY_IPS schema", () => {
  it("is undefined when unset or blank", () => {
    expect(trustedProxyIpsSchema.parse(undefined)).toBeUndefined();
    expect(trustedProxyIpsSchema.parse("")).toBeUndefined();
    expect(trustedProxyIpsSchema.parse("   ")).toBeUndefined();
  });

  it("splits on commas and trims", () => {
    expect(
      trustedProxyIpsSchema.parse(" 127.0.0.1 , 10.0.0.0/8,,::1 ")
    ).toEqual(["127.0.0.1", "10.0.0.0/8", "::1"]);
  });

  it("rejects an entry that is not an IP or CIDR", () => {
    const result = trustedProxyIpsSchema.safeParse("127.0.0.1,proxy.local");
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain("proxy.local");
  });
});

describe("CLIENT_IP_HEADER schema", () => {
  it("is undefined when unset or blank", () => {
    expect(clientIpHeaderSchema.parse(undefined)).toBeUndefined();
    expect(clientIpHeaderSchema.parse("")).toBeUndefined();
  });

  it("lowercases and trims the header name", () => {
    expect(clientIpHeaderSchema.parse(" X-Real-IP ")).toBe("x-real-ip");
  });

  it.each(["x-real-ip, x-forwarded-for", "x real ip", "x_real_ip", "x:ip"])(
    "rejects %j",
    (value) => {
      expect(clientIpHeaderSchema.safeParse(value).success).toBe(false);
    }
  );
});

describe("buildIpAddressConfig", () => {
  it("returns undefined when nothing is configured (library default)", () => {
    expect(buildIpAddressConfig({})).toBeUndefined();
    expect(
      buildIpAddressConfig({ clientIpHeader: undefined, trustedProxyIps: [] })
    ).toBeUndefined();
  });

  it("maps CLIENT_IP_HEADER to ipAddressHeaders", () => {
    expect(buildIpAddressConfig({ clientIpHeader: "x-real-ip" })).toEqual({
      ipAddressHeaders: ["x-real-ip"],
    });
  });

  it("maps TRUSTED_PROXY_IPS to trustedProxies", () => {
    expect(
      buildIpAddressConfig({ trustedProxyIps: ["10.0.0.0/8", "::1"] })
    ).toEqual({ trustedProxies: ["10.0.0.0/8", "::1"] });
  });

  it("combines both", () => {
    expect(
      buildIpAddressConfig({
        clientIpHeader: "x-forwarded-for",
        trustedProxyIps: ["127.0.0.1"],
      })
    ).toEqual({
      ipAddressHeaders: ["x-forwarded-for"],
      trustedProxies: ["127.0.0.1"],
    });
  });

  it("never turns IP tracking off", () => {
    const config = buildIpAddressConfig({
      clientIpHeader: "x-real-ip",
      trustedProxyIps: ["127.0.0.1"],
    });
    expect(config).not.toHaveProperty("disableIpTracking");
  });
});
