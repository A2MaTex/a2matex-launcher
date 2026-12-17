import assert from "node:assert/strict";
import { test } from "node:test";
import { createPrivateBetaApi, privateBetaAccess } from "../src/renderer/src/features/private-beta/privateBeta.mjs";
import { acceptError, filterInvitations } from "../src/renderer/src/features/invitations/invitations.mjs";

const productId = "11111111-1111-4111-8111-111111111111";
const response = (data) => ({ data: { data } });

test("inbox searches all pages by tool, username or display name without duplicates", async () => {
  const invite = {
    id: "a", product: { id: productId, name: "Auto Like" },
    sender: { username: "publisher1", displayName: "Studio ABC" },
    expiresAt: "2027-01-01T00:00:00Z",
  };
  const second = {
    ...invite, id: "b", product: { id: productId, name: null },
    sender: { username: "tester", displayName: "Next Studio" }, expiresAt: "2026-12-01T00:00:00Z",
  };
  const client = createPrivateBetaApi({
    get(url, { params }) {
      return response({ items: params.page === 1 ? [invite] : [invite, second], totalItems: 2, totalPages: 2 });
    },
  });
  const { items } = await client.inbox();
  const now = Date.parse(second.expiresAt);
  assert.deepEqual(items, [invite, second]);
  assert.deepEqual(filterInvitations(items, " AUTO ", "all", now), [invite]);
  assert.deepEqual(filterInvitations(items, "Publisher1", "pending", now), [invite]);
  assert.deepEqual(filterInvitations(items, "next", "expired", now), [second]);
  assert.deepEqual(filterInvitations(items, "tester", "pending", now), []);
});

test("accept errors distinguish cancelled, expired and inaccessible invitations", () => {
  for (const [code, expected] of [
    ["Cancelled", /cancelled/], ["Expired", /expired/], ["ReceiverNotCustomer", /customer/], ["NotFound", /no longer/],
  ]) {
    assert.match(acceptError({ response: { data: { message: "Error.Invitation" + code } } }), expected);
  }
  assert.match(acceptError(new Error()), /try again/);
});

test("private navigation considers all profile roles", () => {
  const customer = { name: "CUSTOMER" };
  const publisher = { name: "PUBLISHER" };
  assert.deepEqual(privateBetaAccess(null), { invitations: false, library: false });
  assert.deepEqual(privateBetaAccess({ roles: [publisher] }), { invitations: false, library: true });
  for (const roles of [[customer], [publisher, customer]]) {
    assert.deepEqual(privateBetaAccess({ roles }), { invitations: true, library: true });
  }
});

test("invitation pagination uses the server total and passes cancellation through", async () => {
  const signal = new AbortController().signal;
  const client = createPrivateBetaApi({
    get(url, config) {
      assert.equal(url, "/invitations/me");
      assert.deepEqual(config.params, { page: 2, limit: 10 });
      assert.equal(config.signal, signal);
      return response({ items: [{ id: "i", sender: { username: "sender" }, product: { id: productId } }], totalItems: 11, totalPages: 2 });
    },
  });
  assert.equal((await client.invitations({ page: 2, signal })).totalItems, 11);
});

test("accept posts without a body and requires a private grant", async () => {
  const grant = { entitlementId: "grant", productId, channel: "PRIVATE" };
  const client = createPrivateBetaApi({
    post(url, body) {
      assert.equal(url, "/invitations/invite/accept");
      assert.equal(body, undefined);
      return response(grant);
    },
  });
  assert.deepEqual(await client.accept("invite"), grant);
  grant.channel = "PUBLIC";
  await assert.rejects(client.accept("invite"), /Invalid invitation/);
});

test("beta library preserves owner access and downloads only the current private release", async () => {
  const currentBeta = { id: "22222222-2222-4222-8222-222222222222", version: "0.0.1-beta.3" };
  const owner = { productId, currentBeta, accessSource: "OWNER", entitlement: null };
  const download = {
    package: { productId, releaseId: currentBeta.id, version: currentBeta.version, packageHash: "a".repeat(64) },
    fileName: "beta.a2m", packageSizeBytes: "7865", downloadUrl: "https://example.com/beta",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  const client = createPrivateBetaApi({
    get(url, config) {
      assert.equal(config.params, undefined);
      if (url === "/launcher/beta-products") return response({ items: [owner] });
      assert.equal(url, "/products/" + productId + "/beta/package-download");
      return response(download);
    },
  });
  assert.deepEqual((await client.library()).items, [owner]);
  assert.deepEqual(await client.download(productId), download);
  download.package.productId = currentBeta.id;
  await assert.rejects(client.download(productId), /invalid package download/);
});
