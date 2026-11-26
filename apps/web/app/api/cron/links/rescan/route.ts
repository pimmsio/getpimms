import { handleAndReturnErrorResponse } from "@/lib/api/errors";
import { linkCache } from "@/lib/api/links/cache";
import { rescanDestination } from "@/lib/api/links/rescan";
import { verifyVercelSignature } from "@/lib/cron/verify-vercel";
import { prisma } from "@dub/prisma";
import {
  LEGAL_USER_ID,
  LEGAL_WORKSPACE_ID,
  log,
  SHORT_DOMAIN,
} from "@dub/utils";
import { NextResponse } from "next/server";

/**
 * Cron to re-check where the free plan's clicked links lead today.
 * Every check runs once, at creation: a destination swapped afterwards, or
 * hidden from the checker, was never seen again. A link that would be
 * refused today is banned (it shows the banned page) and reported.
 **/
// Runs every day (0 5 * * *)

export const dynamic = "force-dynamic";

const MAX_LINKS = 150;
const BATCH = 10;

export async function GET(req: Request) {
  try {
    await verifyVercelSignature(req);

    const links = await prisma.link.findMany({
      where: {
        domain: SHORT_DOMAIN,
        lastClicked: { gte: new Date(Date.now() - 24 * 3600 * 1000) },
        project: { plan: "free" },
        projectId: { not: LEGAL_WORKSPACE_ID },
      },
      orderBy: { clicks: "desc" },
      take: MAX_LINKS,
    });

    const banned: { key: string; url: string; reason: string }[] = [];

    for (let i = 0; i < links.length; i += BATCH) {
      await Promise.all(
        links.slice(i, i + BATCH).map(async (link) => {
          const verdict = await rescanDestination(link.url);
          if (!verdict.malicious) return;

          await Promise.all([
            prisma.link.update({
              where: { id: link.id },
              data: { userId: LEGAL_USER_ID, projectId: LEGAL_WORKSPACE_ID },
            }),
            linkCache.set({ ...link, projectId: LEGAL_WORKSPACE_ID }),
            log({
              message: `Link banned by the daily re-check → ${link.domain}/${link.key} → ${link.url} (${verdict.reason}, ${link.clicks} clicks, workspace ${link.projectId})`,
              type: "links",
              mention: true,
            }),
          ]);
          banned.push({ key: link.key, url: link.url, reason: verdict.reason });
        }),
      );
    }

    return NextResponse.json({ checked: links.length, banned });
  } catch (error) {
    await log({
      message: "Links re-check cron failed. Error: " + error.message,
      type: "errors",
    });
    return handleAndReturnErrorResponse(error);
  }
}
