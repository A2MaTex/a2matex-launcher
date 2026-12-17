import { validateDownload } from "../../../../shared/package-contract.mjs";

export function privateBetaAccess(user) {
  const roles = user?.roles ?? [];
  const customer = roles.some((role) => role.name === "CUSTOMER");
  return {
    invitations: customer,
    library: customer || roles.some((role) => role.name === "PUBLISHER"),
  };
}

export function createPrivateBetaApi(api) {
  const client = {
    async invitations({ page = 1, limit = 10, signal } = {}) {
      const response = await api.get("/invitations/me", { params: { page, limit }, signal });
      const data = response.data?.data;
      if (!Array.isArray(data?.items) || data.items.some((item) => !item?.id || !item.product?.id || !item.sender?.username) ||
          !Number.isSafeInteger(data.totalItems) || data.totalItems < 0 ||
          !Number.isSafeInteger(data.totalPages) || data.totalPages < 0) {
        throw new Error("Invalid invitation list.");
      }
      return data;
    },

    // The sidebar and local search share one snapshot until the user refreshes.
    async inbox({ signal } = {}) {
      const first = await client.invitations({ limit: 100, signal });
      const items = new Map(first.items.map((item) => [item.id, item]));
      for (let page = 2; page <= first.totalPages; page++) {
        const next = await client.invitations({ page, limit: 100, signal });
        for (const item of next.items) items.set(item.id, item);
      }
      return { items: [...items.values()], totalItems: first.totalItems };
    },

    async accept(invitationId, signal) {
      const url = "/invitations/" + encodeURIComponent(invitationId) + "/accept";
      const response = await api.post(url, undefined, { signal });
      const grant = response.data?.data;
      if (grant?.channel !== "PRIVATE" || !grant.entitlementId || !grant.productId) {
        throw new Error("Invalid invitation acceptance.");
      }
      return grant;
    },

    async library({ signal } = {}) {
      const response = await api.get("/launcher/beta-products", { signal });
      const data = response.data?.data;
      if (!Array.isArray(data?.items) || data.items.some((item) =>
        !item?.currentBeta?.id || !item.productId || !["OWNER", "INVITATION"].includes(item.accessSource))) {
        throw new Error("Invalid private library.");
      }
      return data;
    },

    async download(productId, signal) {
      const url = "/products/" + encodeURIComponent(productId) + "/beta/package-download";
      const response = await api.get(url, { signal });
      return validateDownload(response.data?.data, productId);
    },
  };
  return client;
}
