import { create } from "zustand";
import { useAuthStore } from "@features/auth/store/authStore.js";
import { samePackageIdentity } from "../../../../shared/package-contract.mjs";
import { useDeviceInventory } from "./device-inventory.mjs";
import { canUseProduct, packageAction } from "./product-library.mjs";
import { useProductLibrary } from "./product-library-store.js";

function verifySelection(intent) {
  const { productId } = intent.package;
  const library = useProductLibrary.getState();
  const product = library.items.find((item) => item.productId === productId);
  const installed = library.local.get(productId);
  const inventory = useDeviceInventory.getState();
  if (!product || !canUseProduct(product) || library.isBlocked(productId) || library.progress[productId] ||
      packageAction(product, installed) !== "Run Tool" ||
      !samePackageIdentity(installed.inspection?.package, intent.package) ||
      !samePackageIdentity(installed.record, intent.package)) return "PACKAGE_NOT_READY";
  if (inventory.scanning || inventory.deviceError ||
      !intent.devices.every(({ adbSerial }) =>
        inventory.devices?.some(({ id, usable }) => usable && id === adbSerial))) return "DEVICE_NOT_READY";
  return null;
}

export const useProductRunStore = create((set, get) => ({
  pending: null,
  current: null,
  reading: false,
  readError: false,

  async start(intent, customerAccessToken) {
    if (get().pending) return { ok: false, error: { code: "RUNTIME_BUSY" } };
    if (useAuthStore.getState().accessToken !== customerAccessToken) {
      return { ok: false, error: { code: "INTENT_CHANGED" } };
    }
    const rejected = verifySelection(intent);
    if (rejected) return { ok: false, error: { code: rejected } };
    const operation = { id: crypto.randomUUID(), intent, customerAccessToken, rejection: null };
    set({ pending: operation });
    try {
      const result = await window.a2matexRuntime.startProductRun(intent, customerAccessToken, operation.id);
      if (useAuthStore.getState().accessToken !== customerAccessToken) {
        return { ok: false, error: { code: "INTENT_CHANGED" } };
      }
      if (result.ok || result.error.code === "START_UNCERTAIN") {
        set({ current: {
          runGroupId: result.ok ? result.snapshot.runGroup.id : result.error.runGroupId,
          productId: intent.package.productId,
          snapshot: result.snapshot ?? null,
          customerAccessToken,
        }, readError: false });
      }
      if (result.error?.code === "INTENT_CHANGED" && operation.rejection) {
        return { ok: false, error: { code: operation.rejection } };
      }
      return result;
    } finally {
      set({ pending: null });
    }
  },

  async refresh() {
    const { current, reading } = get();
    const { accessToken } = useAuthStore.getState();
    if (!current || current.customerAccessToken !== accessToken || reading) return;
    set({ reading: true, readError: false });
    try {
      const result = await window.a2matexRuntime.readProductRun(current.runGroupId, accessToken);
      if (get().current !== current) return;
      if (result.ok) set({ current: { ...current, snapshot: result.snapshot } });
      else set({ readError: true });
    } catch {
      if (get().current === current) set({ readError: true });
    } finally {
      set({ reading: false });
    }
  },

  connect() {
    const bridge = window.a2matexRuntime;
    const offConfirmation = bridge.onProductRunConfirmation((id) => {
      const operation = get().pending;
      if (operation?.id !== id) return;
      const { accessToken } = useAuthStore.getState();
      operation.rejection = accessToken === operation.customerAccessToken
        ? verifySelection(operation.intent) : "INTENT_CHANGED";
      bridge.confirmProductRun(id, operation.rejection ? null : accessToken);
    });
    const offAuth = useAuthStore.subscribe((next, previous) => {
      if (next.accessToken === previous.accessToken) return;
      const operation = get().pending;
      if (operation) bridge.cancelProductRun(operation.id);
      set({ current: null, readError: false });
    });
    return () => {
      offConfirmation();
      offAuth();
    };
  },
}));
