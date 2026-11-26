import {
  getConfigResponse,
  getDomainResponse,
  verifyDomain,
} from "@/lib/api/domains";
import { ensureCertificate } from "@/lib/api/domains/ensure-certificate";
import { handleAndReturnErrorResponse } from "@/lib/api/errors";
import { verifyVercelSignature } from "@/lib/cron/verify-vercel";
import { prisma } from "@dub/prisma";
import { log, SHORT_DOMAIN } from "@dub/utils";
import { NextResponse } from "next/server";
import { handleDomainUpdates } from "./utils";

/**
 * Cron to check if domains are verified.
 * If a domain is invalid for more than 14 days, we send a reminder email to the workspace owner.
 * If a domain is invalid for more than 28 days, we send a second and final reminder email to the workspace owner.
 * If a domain is invalid for more than 30 days, we delete it from the database.
 **/
// Runs every hour (0 * * * *)

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await verifyVercelSignature(req);

    const domains = await prisma.domain.findMany({
      where: {
        slug: {
          // exclude domains that belong to us
          notIn: [SHORT_DOMAIN],
        },
      },
      select: {
        slug: true,
        verified: true,
        primary: true,
        createdAt: true,
      },
      orderBy: {
        lastChecked: "asc",
      },
      take: 30,
    });

    const results = await Promise.allSettled(
      domains.map(async (domain) => {
        const { slug, verified, primary, createdAt } = domain;
        const [domainJson, configJson] = await Promise.all([
          getDomainResponse(slug),
          getConfigResponse(slug),
        ]);

        let newVerified;

        if (domainJson?.error?.code === "not_found") {
          newVerified = false;
        } else if (!domainJson.verified) {
          const verificationJson = await verifyDomain(slug);
          if (verificationJson && verificationJson.verified) {
            newVerified = true;
          } else {
            newVerified = false;
          }
        } else if (!configJson.misconfigured) {
          newVerified = true;
        } else {
          newVerified = false;
        }

        // Verified is not enough: the certificate must answer too.
        let certificate;
        if (newVerified) {
          certificate = await ensureCertificate(slug);
          if (certificate.tls === "broken") {
            await log({
              message: `Domain *${slug}* is verified but its HTTPS certificate was missing or expired. ${certificate.issued ? "A new certificate was issued." : `Issuing one failed: ${certificate.error}`}`,
              type: "cron",
              mention: !certificate.issued,
            });
          }
        }

        const prismaResponse = await prisma.domain.update({
          where: {
            slug,
          },
          data: {
            verified: newVerified,
            lastChecked: new Date(),
          },
        });

        const changed = newVerified !== verified;

        const updates = await handleDomainUpdates({
          domain: slug,
          createdAt,
          verified: newVerified,
          primary,
          changed,
        });

        return {
          domain,
          previousStatus: verified,
          currentStatus: newVerified,
          changed,
          updates,
          certificate,
          prismaResponse,
        };
      }),
    );
    return NextResponse.json(results);
  } catch (error) {
    await log({
      message: "Domains cron failed. Error: " + error.message,
      type: "errors",
    });
    return handleAndReturnErrorResponse(error);
  }
}
