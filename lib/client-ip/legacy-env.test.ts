import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LEGACY_CLIENT_IP_ENV_VARS,
  warnLegacyClientIpEnv,
} from "./legacy-env.mjs";

const flag = globalThis as { __kanbanicaLegacyClientIpEnvWarned?: boolean };

afterEach(() => {
  flag.__kanbanicaLegacyClientIpEnvWarned = undefined;
});

describe("warnLegacyClientIpEnv", () => {
  it("names the two removed variables", () => {
    expect(LEGACY_CLIENT_IP_ENV_VARS).toEqual([
      "CLIENT_IP_HEADER",
      "TRUSTED_PROXY_IPS",
    ]);
  });

  it("warns that a set variable is no longer used and ignored", () => {
    const log = { warn: vi.fn() };
    warnLegacyClientIpEnv({ CLIENT_IP_HEADER: "x-real-ip" }, log);
    expect(log.warn).toHaveBeenCalledTimes(1);
    const message = String(log.warn.mock.calls[0][0]);
    expect(message).toContain("CLIENT_IP_HEADER");
    expect(message).not.toContain("TRUSTED_PROXY_IPS");
    expect(message).toContain("no longer used, ignored");
  });

  it("names both variables when both are set, even with invalid values", () => {
    const log = { warn: vi.fn() };
    warnLegacyClientIpEnv(
      { CLIENT_IP_HEADER: "x real ip", TRUSTED_PROXY_IPS: "not-an-ip" },
      log
    );
    const message = String(log.warn.mock.calls[0][0]);
    expect(message).toContain("CLIENT_IP_HEADER, TRUSTED_PROXY_IPS");
  });

  it("stays silent when neither is set or both are empty", () => {
    const log = { warn: vi.fn() };
    warnLegacyClientIpEnv({}, log);
    warnLegacyClientIpEnv(
      { CLIENT_IP_HEADER: "", TRUSTED_PROXY_IPS: " " },
      log
    );
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("warns only once per process, across module copies", () => {
    const log = { warn: vi.fn() };
    warnLegacyClientIpEnv({ TRUSTED_PROXY_IPS: "10.0.0.1" }, log);
    warnLegacyClientIpEnv({ TRUSTED_PROXY_IPS: "10.0.0.1" }, log);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(flag.__kanbanicaLegacyClientIpEnvWarned).toBe(true);
  });
});
