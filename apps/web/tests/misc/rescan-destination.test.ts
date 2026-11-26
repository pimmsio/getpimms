import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const blocked = vi.hoisted(() => ({ domains: [] as string[] }));

vi.mock("@/lib/edge-config", () => ({
  isBlacklistedDomain: vi.fn(async (domain: string) =>
    blocked.domains.includes(domain),
  ),
}));

vi.mock("@/lib/safeBrowsing", () => ({
  checkUrlWithSafeBrowsing: vi.fn().mockResolvedValue({ safe: true }),
}));

import { rescanDestination } from "@/lib/api/links/rescan";

type Route = { status: number; location?: string; challenge?: boolean };

const mockFetch = (routes: Record<string, Route>) =>
  vi.fn(async (url: string | URL | Request) => {
    const route = routes[typeof url === "string" ? url : url.toString()];
    if (!route) throw new Error(`Unexpected fetch call: ${url}`);
    const headers = new Headers();
    if (route.location) headers.set("Location", route.location);
    if (route.challenge) headers.set("cf-mitigated", "challenge");
    return new Response(null, { status: route.status, headers });
  });

describe("rescanDestination – where a link leads today", () => {
  let originalFetch: typeof global.fetch;

  beforeEach(() => {
    originalFetch = global.fetch;
    blocked.domains = [];
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("an ordinary page is not malicious", async () => {
    global.fetch = mockFetch({ "https://example.com/pricing": { status: 200 } });
    expect(await rescanDestination("https://example.com/pricing")).toEqual({
      malicious: false,
    });
  });

  it("a destination swapped to a blocked site after creation is malicious", async () => {
    blocked.domains = ["bad.example"];
    global.fetch = mockFetch({
      "https://example.com/offer": {
        status: 302,
        location: "https://bad.example/login",
      },
    });
    const verdict = await rescanDestination("https://example.com/offer");
    expect(verdict.malicious).toBe(true);
  });

  it("a redirect to a look-alike login on free hosting is malicious", async () => {
    global.fetch = mockFetch({
      "https://example.com/go": {
        status: 301,
        location: "https://paypal-login.wasmer.app/",
      },
    });
    const verdict = await rescanDestination("https://example.com/go");
    expect(verdict.malicious).toBe(true);
  });

  it("a short link hidden behind a bot challenge is malicious", async () => {
    global.fetch = mockFetch({
      "https://some-new-shortener.xyz/aB3dE9": { status: 403, challenge: true },
    });
    const verdict = await rescanDestination(
      "https://some-new-shortener.xyz/aB3dE9",
    );
    expect(verdict.malicious).toBe(true);
  });

  it("a real page behind a bot challenge is not malicious", async () => {
    const url = "https://www.linkedin.com/company/stor-solutions/";
    global.fetch = mockFetch({ [url]: { status: 403, challenge: true } });
    expect(await rescanDestination(url)).toEqual({ malicious: false });
  });
});
