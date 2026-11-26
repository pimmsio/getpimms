import tls from "node:tls";

type TlsState = "valid" | "broken" | "unreachable";

// Errors that mean "the host answered, but with no usable certificate".
const CERT_ERRORS = new Set([
  "CERT_HAS_EXPIRED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "ECONNRESET",
  "EPROTO",
  "ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR",
]);

export const checkTls = (domain: string): Promise<TlsState> =>
  new Promise((resolve) => {
    const socket = tls.connect(
      { host: domain, port: 443, servername: domain, timeout: 8000 },
      () => {
        resolve("valid");
        socket.end();
      },
    );
    socket.on("error", (e: NodeJS.ErrnoException) =>
      resolve(CERT_ERRORS.has(e.code ?? "") ? "broken" : "unreachable"),
    );
    socket.on("timeout", () => {
      resolve("unreachable");
      socket.destroy();
    });
  });

/**
 * A domain can be verified and correctly pointed while its certificate was
 * never issued, or expired without renewing. Then every HTTPS visit fails
 * while the dashboard says Active. Ask for a certificate when that happens.
 */
export const ensureCertificate = async (
  domain: string,
): Promise<{ tls: TlsState; issued?: boolean; error?: string }> => {
  const state = await checkTls(domain);
  if (state !== "broken") return { tls: state };

  const res = await fetch(
    `https://api.vercel.com/v7/certs?teamId=${process.env.TEAM_ID_VERCEL}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.AUTH_BEARER_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ cns: [domain.toLowerCase()] }),
    },
  );
  const json = await res.json().catch(() => ({}));

  return res.ok
    ? { tls: state, issued: true }
    : { tls: state, issued: false, error: json?.error?.message ?? res.statusText };
};
