import assert from "node:assert/strict";
import { test } from "node:test";
import { getProductAuthorizationError } from "../src/main/services/runtime/product-run-backend.mjs";
import { samePackageIdentity } from "../src/shared/package-contract.mjs";
import { isProductRunIntent } from "../src/shared/product-run-contract.mjs";
import { canControlProductRun, pendingProductRunAction } from "../src/renderer/src/features/tools/product-run-controls.mjs";
import {
  readInputFields,
  validateDeviceInputs,
  validateRunDevices,
} from "../src/renderer/src/features/tools/input-schema.mjs";

const fields = readInputFields({
  type: "object",
  properties: {
    delay: { type: "integer", minimum: 0, maximum: 1000 },
    label: { type: "string", minLength: 0, maxLength: 2 },
    verbose: { type: "boolean" },
    ratio: { type: "number", minimum: 0 },
  },
  required: ["delay", "verbose"],
  additionalProperties: false,
});
const serials = ["emulator-5554", "192.0.2.10:5555"];
const inventory = serials.map((id) => ({ id, usable: true }));
const identity = {
  productId: "11111111-1111-4111-8111-111111111111",
  releaseId: "22222222-2222-4222-8222-222222222222",
  version: "1.0.0",
  packageHash: "a".repeat(64),
};

test("monitor enables controls for a confirmed run and keeps Cancel available after expiry", () => {
  const running = { runGroup: { status: "RUNNING" }, authorization: { state: "ACTIVE" } };
  const paused = { ...running, runGroup: { status: "PAUSED" } };
  const expired = { ...paused, authorization: { state: "EXPIRED" } };
  assert.equal(canControlProductRun(null, "CANCEL"), false);
  assert.equal(canControlProductRun(running, "PAUSE"), true);
  assert.equal(canControlProductRun(running, "RESUME"), false);
  assert.equal(canControlProductRun(paused, "RESUME"), true);
  assert.equal(canControlProductRun(expired, "PAUSE"), false);
  assert.equal(canControlProductRun(expired, "RESUME"), false);
  assert.equal(canControlProductRun(expired, "CANCEL"), true);
  assert.equal(canControlProductRun({ ...running, runGroup: { status: "CANCELLED" } }, "CANCEL"), false);
});

test("monitor guards duplicate controls and offers a retry for only the uncertain command", () => {
  const snapshot = { runGroup: { status: "RUNNING" }, authorization: { state: "RENEWAL_REQUIRED" } };
  const run = { runGroupId: identity.productId, pendingAction: { action: "PAUSE", state: "UNCERTAIN" } };
  const requesting = pendingProductRunAction(run, { runGroupId: run.runGroupId, action: "PAUSE" });
  assert.equal(canControlProductRun(snapshot, "PAUSE", requesting), false);
  assert.equal(canControlProductRun(snapshot, "RESUME", requesting), false);
  assert.equal(canControlProductRun(snapshot, "CANCEL", requesting), true);
  const uncertain = pendingProductRunAction(run, { runGroupId: identity.releaseId, action: "CANCEL" });
  assert.equal(canControlProductRun(snapshot, "PAUSE", uncertain), true);
  assert.equal(canControlProductRun(snapshot, "RESUME", uncertain), false);
  assert.equal(canControlProductRun(snapshot, "CANCEL", uncertain), true);
  assert.equal(canControlProductRun(snapshot, "CANCEL", { action: "CANCEL", state: "PENDING" }), false);
});

test("authorization failures expose only safe Backend diagnostics", () => {
  const traceId = "ab".repeat(16);
  const unavailable = new Response(null, { status: 503, headers: { "X-Trace-Id": traceId } });
  assert.deepEqual(getProductAuthorizationError({ response: unavailable, data: { secret: "hidden" } }), {
    phase: "authorize", code: "BACKEND_AUTHORIZATION_FAILED", status: 503, traceId,
  });
  const missing = new Response(null, { status: 404, headers: { "X-Trace-Id": "invalid" } });
  assert.deepEqual(getProductAuthorizationError({
    response: missing, data: { message: "Error.ProductPackageUnavailable" },
  }), { phase: "authorize", code: "BACKEND_PACKAGE_UNAVAILABLE", status: 404 });
  assert.equal(getProductAuthorizationError({ response: missing }).code, "BACKEND_AUTHORIZATION_FAILED");
  assert.equal(getProductAuthorizationError({ response: null }).code, "BACKEND_AUTHORIZATION_UNREACHABLE");
});

test("a valid two-device form produces one Run payload with distinct typed inputs", () => {
  const drafts = new Map([
    [serials[0], { delay: "0", verbose: false, label: "" }],
    [serials[1], { delay: "500", verbose: true, ratio: "1e-2" }],
  ]);
  const devices = validateRunDevices(fields, serials, inventory, drafts);
  assert.deepEqual(devices, [
    { adbSerial: serials[0], inputs: { delay: 0, label: "", verbose: false } },
    { adbSerial: serials[1], inputs: { delay: 500, ratio: 0.01, verbose: true } },
  ]);
  assert.equal(isProductRunIntent({ package: identity, devices }), true);
});

test("validation keeps errors with their device and never emits a partial payload", () => {
  const invalidDraft = { delay: "1001", verbose: "false", label: "abc", ratio: "1e400" };
  const drafts = new Map([
    [serials[0], { delay: "10", verbose: false }],
    [serials[1], invalidDraft],
  ]);
  assert.deepEqual(validateDeviceInputs(fields, invalidDraft).errors, {
    delay: "Maximum is 1000.",
    label: "Maximum length is 2.",
    ratio: "Enter a finite number.",
    verbose: "Select true or false.",
  });
  assert.equal(validateRunDevices(fields, serials, inventory, drafts), null);
  assert.deepEqual(validateDeviceInputs(fields, { delay: "1.5" }).errors, {
    delay: "Enter a safe integer.",
    verbose: "Required.",
  });
  assert.deepEqual(validateDeviceInputs(fields, { delay: "9007199254740992", verbose: false }).errors, {
    delay: "Enter a safe integer.",
  });
});

test("duplicate, absent and unavailable serials block submission until disselected", () => {
  const drafts = new Map(serials.map((id) => [id, { delay: "10", verbose: false }]));
  assert.equal(validateRunDevices(fields, [], inventory, drafts), null);
  assert.equal(validateRunDevices(fields, [serials[0], serials[0]], inventory, drafts), null);
  assert.equal(validateRunDevices(fields, serials, [inventory[0]], drafts), null);
  const latest = [inventory[0], { ...inventory[1], usable: false }];
  assert.equal(validateRunDevices(fields, serials, latest, drafts), null);
  assert.equal(validateRunDevices(fields, [serials[0]], latest, drafts).length, 1);
});

test("the IPC contract rejects malformed devices and detects any changed package identity", () => {
  const device = { adbSerial: serials[0], inputs: {} };
  assert.equal(isProductRunIntent({ package: identity, devices: [device, device] }), false);
  assert.equal(isProductRunIntent({ package: identity, devices: [{ ...device, adbSerial: "bad serial" }] }), false);
  for (const value of [NaN, Infinity, undefined, null, {}, []]) {
    assert.equal(isProductRunIntent({ package: identity, devices: [{ ...device, inputs: { value } }] }), false);
  }
  assert.equal(samePackageIdentity(identity, { ...identity, relativeFilePath: "fixture" }), true);
  assert.equal(samePackageIdentity(identity, { ...identity, releaseId: identity.productId }), false);
  assert.equal(samePackageIdentity(identity, { ...identity, version: "1.0.1" }), false);
  assert.equal(samePackageIdentity(identity, { ...identity, packageHash: "b".repeat(64) }), false);
});
