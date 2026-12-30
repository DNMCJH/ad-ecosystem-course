import { randomBytes } from "node:crypto";
import { adConfig, createEventProof, getDemoAd, httpUrl, verifyShopGrant } from "@/lib/interview-demo-ads";

export async function loadPlacement(grant: string | undefined) {
  const config = adConfig();
  if (!config) return null;
  const identity = verifyShopGrant(config, grant);
  const result = await getDemoAd(config, identity?.uid ?? "guest_talent_" + randomBytes(8).toString("hex"));
  if (!result) return null;
  return {
    ...result.ad,
    image: httpUrl(result.ad.image_url),
    id: result.request_id,
    matched: result.match === "interest",
    reason: result.reason,
    proof: createEventProof(config, result.request_id),
    endpoint: config.demoUrl.pathname + "/ads/" + result.request_id,
  };
}

export type Placement = Awaited<ReturnType<typeof loadPlacement>>;
