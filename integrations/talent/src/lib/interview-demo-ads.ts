import { createHmac, createPublicKey, timingSafeEqual, verify } from "node:crypto";

export const GRANT_COOKIE = "talent_interview_grant";
const AUDIENCE = "talent-interview";
const SLOT = "talent_interview_demo";
const REQUEST_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

type Ad = {
  request_id: string;
  ad: { headline: string; description: string; image_url: string; advertiser_name: string };
  match: "interest" | "fallback";
  reason: string;
};

export function adConfig() {
  const { TALENT_DEMO_URL, TALENT_AD_PLATFORM_URL, TALENT_AD_SITE_KEY, TALENT_AD_SITE_SECRET, TALENT_SHOP_VERIFY_KEY } = process.env;
  if (!TALENT_DEMO_URL || !TALENT_AD_PLATFORM_URL || !TALENT_AD_SITE_KEY || !TALENT_AD_SITE_SECRET || !TALENT_SHOP_VERIFY_KEY) {
    return null;
  }

  const demoUrl = new URL(TALENT_DEMO_URL);
  return {
    demoUrl,
    platformUrl: new URL(TALENT_AD_PLATFORM_URL).origin,
    siteKey: TALENT_AD_SITE_KEY,
    siteSecret: TALENT_AD_SITE_SECRET,
    shopVerifyKey: TALENT_SHOP_VERIFY_KEY,
  };
}

type Config = NonNullable<ReturnType<typeof adConfig>>;

export function verifyShopGrant(config: Config, grant: string | undefined) {
  if (!grant || grant.length > 512 || !/^[\w-]+\.[\w-]+$/.test(grant)) return null;
  const [payload, signature] = grant.split(".");
  try {
    const key = createPublicKey({
      key: Buffer.from(config.shopVerifyKey, "base64"),
      format: "der",
      type: "spki",
    });
    if (key.asymmetricKeyType !== "ed25519" || !verify(null, Buffer.from(payload), key, Buffer.from(signature, "base64url"))) {
      return null;
    }
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const now = Date.now();
    if (data.aud !== AUDIENCE || !/^anon_(?:qa_)?[a-f0-9]{16}$/.test(data.uid)) return null;
    if (!Number.isSafeInteger(data.exp) || data.exp <= now || data.exp > now + 120_000) return null;
    return { uid: data.uid as string, ttl: Math.floor((data.exp - now) / 1000) };
  } catch {
    return null;
  }
}

function hmac(config: Config, data: string) {
  return createHmac("sha256", config.siteSecret).update(data).digest("hex");
}

async function platformRequest(config: Config, path: string, body?: string) {
  const method = body ? "POST" : "GET";
  const timestamp = String(Date.now());
  const canonical = [method, path, timestamp, ...(body ? [body] : [])].join("\n");

  try {
    const response = await fetch(config.platformUrl + path, {
      method,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(1600),
      headers: {
        "x-site-key": config.siteKey,
        "x-timestamp": timestamp,
        "x-signature": hmac(config, canonical),
        ...(body ? { "content-type": "application/json" } : {}),
      },
    });
    if (!response.ok) return null;
    const result = await response.json();
    return result.ok === true ? result : null;
  } catch {
    return null;
  }
}

export async function getDemoAd(config: Config, uid: string): Promise<Ad | null> {
  const query = new URLSearchParams({ site: "talent", slot: SLOT, uid });
  const result = await platformRequest(config, "/api/ads/request?" + query);
  if (!result?.ad || !REQUEST_ID.test(result.request_id)) return null;
  return result;
}

export function createEventProof(config: Config, requestId: string) {
  const expiry = Math.floor((Date.now() + 15 * 60_000) / 1000);
  return expiry + "." + hmac(config, ["talent-event", requestId, expiry].join("\n"));
}

export function validateEventProof(config: Config, requestId: string, proof: unknown) {
  if (!REQUEST_ID.test(requestId) || typeof proof !== "string" || !/^\d{10}\.[a-f0-9]{64}$/.test(proof)) return false;
  const [expiry, signature] = proof.split(".");
  if (Number(expiry) <= Math.floor(Date.now() / 1000)) return false;
  const expected = hmac(config, ["talent-event", requestId, expiry].join("\n"));
  return timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"));
}

export async function reportAdEvent(config: Config, action: "impression" | "click", requestId: string) {
  return platformRequest(config, "/api/events/" + action, JSON.stringify({ request_id: requestId }));
}

export function httpUrl(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
