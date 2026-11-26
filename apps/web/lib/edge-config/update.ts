export const updateConfig = async ({
  key,
  value,
}: {
  key:
    | "domains"
    | "whitelistedDomains"
    | "terms"
    | "referrers"
    | "keys"
    | "whitelist"
    | "emails"
    | "reserved"
    | "reservedUsernames"
    | "partnersPortal";
  value: string;
}) => {
  if (!process.env.EDGE_CONFIG_ID) {
    return;
  }

  // The list is rewritten whole, so a failed read must stop the write:
  // falling back to an empty list would replace every entry with this one.
  let existingData: string[];
  try {
    const { get } = await import("@vercel/edge-config");
    existingData = (await get<string[]>(key)) ?? [];
  } catch (e) {
    console.error(`Edge Config key "${key}" could not be read, not updated`, e);
    return;
  }
  const newData = Array.from(new Set([...existingData, value]));

  return await fetch(
    `https://api.vercel.com/v1/edge-config/${process.env.EDGE_CONFIG_ID}/items?teamId=${process.env.TEAM_ID_VERCEL}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${process.env.AUTH_BEARER_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        items: [
          {
            operation: "update",
            key: key,
            value: newData,
          },
        ],
      }),
    },
  );
};
