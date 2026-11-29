import { boundedJSON } from "./product-run-http.mjs";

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

export async function requestProductAuthorization(baseUrl, customerAccessToken, request, signal) {
  const url = new URL(baseUrl);
  const loopback = url.hostname === "localhost" || url.hostname === "[::1]" ||
    /^127(?:\.\d+){3}$/.test(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
      url.username || url.password || url.search || url.hash || !isCustomerAccessToken(customerAccessToken)) {
    throw new Error("Invalid Backend authorization configuration.");
  }
  url.pathname = url.pathname.replace(/\/+$/, "") + "/execution-authorizations";
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + customerAccessToken,
    },
    body: boundedJSON(request, 32 * 1024),
  }).catch(() => null);
  const data = await response?.json().catch(() => null);
  return { response, data };
}
