import { create } from "zustand";
import { customerSessionReady, syncCustomerSession, useAuthStore } from "@features/auth/store/authStore.js";
import { samePackageIdentity } from "../../../../shared/package-contract.mjs";
import { useDeviceInventory } from "./device-inventory.mjs";
import { canUseProduct, packageAction } from "./product-library.mjs";
import { usePrivateLibrary, useProductLibrary } from "./product-library-store.js";
import { canControlProductRun, pendingProductRunAction } from "./product-run-controls.mjs";

function verifySelection(intent) {
  const { productId } = intent.package;
  const library = intent.channel === "PRIVATE" ? usePrivateLibrary.getState() : useProductLibrary.getState();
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

export const useProductRunStore = create((set, get) => {
  let connection;

  function applyView(viewId, view) {
    if (!connection || connection.id !== viewId || connection.token !== useAuthStore.getState().accessToken ||
        view.revision <= get().revision) return;
    const previous = get().current;
    const next = view.current;
    const stateChanged = previous?.runGroupId !== next?.runGroupId ||
      previous?.snapshot?.runGroup.status !== next?.snapshot?.runGroup.status ||
      previous?.snapshot?.authorization.state !== next?.snapshot?.authorization.state ||
      (previous?.pendingAction && !next?.pendingAction);
    set({ revision: view.revision, current: next, ...(stateChanged ? { actionError: null } : {}) });
  }

  function connectAccount(token, preserveRun = false) {
    if (connection && connection.token === token) return connection.ready;
    const binding = { id: crypto.randomUUID(), token };
    connection = binding;
    set({ ...(preserveRun ? {} : { current: null }), revision: -1, reading: false, readError: false,
      actionRequest: null, actionError: null });
    binding.ready = (async () => {
      let result;
      try {
        await syncCustomerSession();
        if (connection !== binding || useAuthStore.getState().accessToken !== token) {
          return { ok: false, error: { code: "INTENT_CHANGED" } };
        }
        result = await window.a2matexRuntime.attachProductRunView(token, binding.id);
      } catch {
        result = { ok: false, error: { code: "RUNTIME_UNAVAILABLE" } };
      }
      if (connection !== binding || useAuthStore.getState().accessToken !== token) {
        return { ok: false, error: { code: "INTENT_CHANGED" } };
      }
      if (result.ok) {
        applyView(binding.id, result.view);
        set({ reportAttachment: binding.id });
      } else {
        connection = undefined;
        set({ current: null, reportAttachment: null });
      }
      return result;
    })();
    return binding.ready;
  }

  return {
    reportAttachment: null,
    pending: null,
    current: null,
    dismissedMonitorId: null,
    dismissMonitor(runGroupId) {
      if (get().current?.runGroupId === runGroupId) set({ dismissedMonitorId: runGroupId });
    },
    revision: -1,
    reading: false,
    readError: false,
    actionRequest: null,
    actionError: null,

    async start(intent, customerAccessToken) {
      if (get().pending) return { ok: false, error: { code: "RUNTIME_BUSY" } };
      if (!customerAccessToken || useAuthStore.getState().accessToken !== customerAccessToken) {
        return { ok: false, error: { code: "INTENT_CHANGED" } };
      }
      const rejected = verifySelection(intent);
      if (rejected) return { ok: false, error: { code: rejected } };
      const operation = { id: crypto.randomUUID(), intent };
      const bridge = window.a2matexRuntime;
      let rejection;
      let offConfirmation;
      set({ pending: operation });
      try {
        const attached = await connectAccount(customerAccessToken);
        if (!attached.ok) return attached;
        if (get().pending !== operation) return { ok: false, error: { code: "INTENT_CHANGED" } };
        // Own the confirmation listener for the lifetime of this specific start.
        // The view subscription may have been cleaned up or rebound independently.
        offConfirmation = bridge.onProductRunConfirmation((id) => {
          if (id !== operation.id) return;
          const { accessToken } = useAuthStore.getState();
          rejection = "INTENT_CHANGED";
          if (get().pending === operation && accessToken === customerAccessToken) {
            try {
              rejection = verifySelection(intent);
            } catch {
              rejection = "PACKAGE_NOT_READY";
            }
          }
          bridge.confirmProductRun(id, rejection ? null : accessToken);
        });
        const result = await bridge.startProductRun(intent, customerAccessToken, operation.id);
        if (useAuthStore.getState().accessToken !== customerAccessToken) {
          return { ok: false, error: { code: "INTENT_CHANGED" } };
        }
        if (result.error?.code === "INTENT_CHANGED" && rejection) {
          return { ok: false, error: { code: rejection } };
        }
        return result;
      } finally {
        offConfirmation?.();
        if (get().pending === operation) set({ pending: null });
      }
    },

    async refresh() {
      const { current, reading } = get();
      const { accessToken } = useAuthStore.getState();
      const binding = connection;
      if (!current || !binding || binding.token !== accessToken || reading) return;
      set({ reading: true, readError: false });
      try {
        const result = await window.a2matexRuntime.readProductRun(current.runGroupId, accessToken);
        if (connection === binding && get().current?.runGroupId === current.runGroupId && !result.ok) set({ readError: true });
      } catch {
        if (connection === binding && get().current?.runGroupId === current.runGroupId) set({ readError: true });
      } finally {
        if (connection === binding) set({ reading: false });
      }
    },

    async act(runGroupId, action) {
      const { current, actionRequest } = get();
      const binding = connection;
      const { accessToken } = useAuthStore.getState();
      if (!binding || binding.token !== accessToken || current?.runGroupId !== runGroupId ||
          !canControlProductRun(current?.snapshot, action, pendingProductRunAction(current, actionRequest))) return;

      const request = { runGroupId, action };
      set({ actionRequest: request, actionError: null });
      try {
        let result;
        try {
          result = await window.a2matexRuntime.actOnProductRun(runGroupId, action, accessToken);
        } catch {
          result = { ok: false, error: { code: "RUNTIME_UNAVAILABLE" } };
        }
        if (connection !== binding || get().actionRequest !== request || get().current?.runGroupId !== runGroupId) return;
        const code = result.error?.code;
        // Main publishes uncertain and settled states through the revisioned view.
        if (!result.ok && code !== "ACTION_UNCERTAIN" && code !== "ACTION_SUPERSEDED" && code !== "INTENT_CHANGED") {
          set({ actionError: { runGroupId, code } });
        }
      } finally {
        if (get().actionRequest === request) set({ actionRequest: null });
      }
    },

    connect() {
      const bridge = window.a2matexRuntime;
      const offView = bridge.onProductRunView(applyView);
      async function loadView(token, preserveRun = false) {
        await customerSessionReady();
        if (useAuthStore.getState().accessToken !== token) return;
        if (!token) return;
        void connectAccount(token, preserveRun).then(result => {
          if (result.ok && connection?.token === token) void get().refresh();
        });
      }
      const offAuth = useAuthStore.subscribe((next, previous) => {
        if (next.accessToken === previous.accessToken) return;
        const operation = get().pending;
        if (operation) bridge.cancelProductRun(operation.id);
        connection = undefined;
        const rotation = next.credentialEpoch === previous.credentialEpoch;
        set({ pending: null, reportAttachment: null, ...(rotation ? {} : { current: null, dismissedMonitorId: null }), revision: -1, reading: false, readError: false,
          actionRequest: null, actionError: null });
        if (next.accessToken) void loadView(next.accessToken, rotation);
      });
      void loadView(useAuthStore.getState().accessToken);
      return () => {
        connection = undefined;
        set({ reportAttachment: null });
        offView();
        offAuth();
      };
    },
  };
});
