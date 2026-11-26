import { isBlacklistedDomain } from "@/lib/edge-config";
import {
  checkPhishingHeuristics,
  isUrlShortener,
  looksLikeShortLink,
} from "@/lib/phishing-heuristics";
import { checkUrlWithSafeBrowsing } from "@/lib/safeBrowsing";
import { getDomainWithoutWWW } from "@dub/utils";
import { followRedirectChain, MAX_HOPS } from "./follow-redirects";

/**
 * A link is checked when it is created, and its destination can change the
 * day after. This reads where a link leads TODAY and says whether it would
 * still be accepted. No side effect: the caller decides what to do.
 */
export async function rescanDestination(
  url: string,
): Promise<{ malicious: false } | { malicious: true; reason: string }> {
  const chain = await followRedirectChain(url, { maxHops: MAX_HOPS });

  if (
    chain.hiddenBehindBotCheck &&
    (isUrlShortener(url) || looksLikeShortLink(url))
  ) {
    return {
      malicious: true,
      reason: "destination is a short link hidden behind a bot challenge",
    };
  }

  for (const hop of chain.urls) {
    const domain = getDomainWithoutWWW(hop);
    if (!domain) continue;

    const listed = await isBlacklistedDomain(domain);
    if (listed === "whitelisted") continue;
    if (listed === true) {
      return { malicious: true, reason: `blocked destination (${domain})` };
    }

    const heuristics = checkPhishingHeuristics(hop);
    if (heuristics.suspicious) {
      return { malicious: true, reason: `${heuristics.reason} (${domain})` };
    }

    if (process.env.SAFE_BROWSING_API_KEY) {
      try {
        const { safe } = await checkUrlWithSafeBrowsing(hop);
        if (!safe) {
          return {
            malicious: true,
            reason: `listed by Safe Browsing (${domain})`,
          };
        }
      } catch {
        // an unreachable check is not a verdict
      }
    }
  }

  return { malicious: false };
}
