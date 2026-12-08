import { boundedJSON } from "./product-run-http.mjs";
import { isProductId } from "../../../shared/package-contract.mjs";

export function isCustomerAccessToken(token) {
  return typeof token === "string" && token.length > 0 && token.length <= 16_384 &&
    /^[A-Za-z0-9._~+/-]+=*$/.test(token);
}

export function getProductAuthorizationError({ response, data }) {
  const status = response?.status;
  const traceId = response?.headers.get("X-Trace-Id");
  let code = "BACKEND_AUTHORIZATION_FAILED";
  if (!response) code = "BACKEND_AUTHORIZATION_UNREACHABLE";
  else if (status === 401) code = "CUSTOMER_SIGN_IN_REQUIRED";
  else if (status === 403) code = "AUTHORIZATION_DENIED";
  else if (status === 404 && data?.message === "Error.ProductPackageUnavailable") {
    code = "BACKEND_PACKAGE_UNAVAILABLE";
  }
  return {
    phase: "authorize",
    code,
    ...(status ? { status } : {}),
    ...(traceId && /^[a-f0-9]{32}$/i.test(traceId) ? { traceId } : {}),
  };
}

async function requestBackend(baseUrl, route, customerAccessToken, signal, options) {
  const url = new URL(baseUrl);
  const loopback = url.hostname === "localhost" || url.hostname === "[::1]" ||
    /^127(?:\.\d+){3}$/.test(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
      url.username || url.password || url.search || url.hash ||
      (customerAccessToken !== null && !isCustomerAccessToken(customerAccessToken))) {
    throw new Error("Invalid Backend authorization configuration.");
  }
  url.pathname = url.pathname.replace(/\/+$/, "") + route;
  const response = await fetch(url, {
    ...options,
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    headers: {
      ...options.headers,
      ...(customerAccessToken === null ? {} : { Authorization: "Bearer " + customerAccessToken }),
    },
  }).catch(() => null);
  const data = await response?.json().catch(() => null);
  return { response, data };
}

export async function rotateCustomerCredentials(baseUrl, refreshToken, signal) {
  const result = await requestBackend(baseUrl, "/auth/refresh-token", null, signal, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: boundedJSON({ refreshToken }, 32 * 1024),
  });
  const { accessToken, refreshToken: rotated } = result.data?.data ?? {};
  if (result.response?.status === 200 && isCustomerAccessToken(accessToken) &&
      isCustomerAccessToken(rotated) && rotated !== refreshToken) {
    return { credentials: { accessToken, refreshToken: rotated } };
  }
  return { code: [401, 403].includes(result.response?.status)
    ? "CUSTOMER_SIGN_IN_REQUIRED" : "CUSTOMER_REFRESH_UNAVAILABLE" };
}

export async function requestProductAuthorization(baseUrl, customerAccessToken, request, signal) {
  return requestBackend(baseUrl, "/execution-authorizations", customerAccessToken, signal, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: boundedJSON(request, 32 * 1024),
  });
}

export async function requestProductRenewal(baseUrl, customerAccessToken, leaseFamilyId, request, signal) {
  if (!isProductId(leaseFamilyId)) throw new Error("Invalid lease family ID.");
  return requestBackend(baseUrl, "/execution-authorizations/" + leaseFamilyId + "/renew", customerAccessToken, signal, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: boundedJSON(request, 32 * 1024),
  });
}

export async function readProductCustomer(baseUrl, customerAccessToken, signal) {
  const result = await requestBackend(baseUrl, "/profiles/me", customerAccessToken, signal, { method: "GET" });
  const profileId = result.data?.data?.id;
  return { ...result, profileId: result.response?.status === 200 && isProductId(profileId) ? profileId : null };
}
