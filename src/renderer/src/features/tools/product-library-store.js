import { create } from "zustand";
import api from "@lib/axios.js";
import { useAuthStore } from "@features/auth/store/authStore.js";
import { validateDownload } from "../../../../shared/package-contract.mjs";
import { reconcileInstallations, syncInstallation, uninstallPrivate } from "./installed-packages.js";
import { canUseProduct, packageAction, readLibrary } from "./product-library.mjs";
import { privateBetaApi } from "../private-beta/usePrivateBeta.js";

function responseMessage(error, fallback) {
  switch (error.response?.status) {
    case 401: return "Your session has expired. Sign in again.";
    case 403: return "You do not have access to this product library or package.";
    case 404: return "The current package is unavailable.";
    case 503: return "Package authorization is temporarily unavailable. Try again.";
    default: return fallback;
  }
}

function packageMessage(error) {
  const message = error.message?.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
  return message || "The package operation failed. Try again.";
}

function createLibrary(channel) {
  const beta = channel === "PRIVATE";
  const operations = new Map();
  let request;
  let session = 0;
  let blockedProducts = new Set();

  return create((set, get) => ({
    items: [],
    local: new Map(),
    progress: {},
    messages: {},
    loading: false,
    error: null,

    refresh({ replace = false } = {}) {
      if (!useAuthStore.getState().isAuthenticated) return Promise.resolve();
      if (request && !replace) return request.promise;
      request?.controller.abort();

      const activeSession = session;
      const controller = new AbortController();
      const pending = { controller };
      request = pending;
      set({ loading: true, error: null });
      pending.promise = (async () => {
        try {
          const bridge = window.a2matexPackages;
          const [data, local] = await Promise.all([
            beta ? privateBetaApi.library({ signal: controller.signal }) :
            api.get("/launcher/products", { signal: controller.signal }).then((response) => response.data?.data),
            reconcileInstallations(bridge, channel),
          ]);
          if (request !== pending || session !== activeSession) return;
          const items = readLibrary(data, channel);
          // Only a product omitted by the server clears a previous explicit denial.
          // A fresh account session also clears it.
          const visible = new Set(items.map((item) => item.productId));
          blockedProducts = new Set([...blockedProducts].filter((id) => visible.has(id)));
          set({ items, local });
          await Promise.all(items.map(async (product) => {
            const { productId } = product;
            const entry = local.get(productId);
            if (entry?.status !== "valid" || entry.syncPending || !canUseProduct(product) ||
                blockedProducts.has(productId)) return;

            let inspection;
            let inspectionError;
            try {
              inspection = await bridge.inputSchema(entry.record, channel);
            } catch (error) {
              inspectionError = packageMessage(error);
            }
            if (request !== pending || session !== activeSession) return;
            set((current) => current.local.get(productId) === entry ? {
              local: new Map(current.local).set(productId, { ...entry, inspection, inspectionError }),
            } : current);
          }));
        } catch (error) {
          if (request !== pending || session !== activeSession) return;
          set({
            items: [],
            error: error.response || error.isAxiosError
              ? responseMessage(error, "Could not load your product library. Try again.")
              : packageMessage(error),
          });
        } finally {
          if (request === pending) {
            request = undefined;
            set({ loading: false });
          }
        }
      })();
      return pending.promise;
    },

    async install(productId) {
      const state = get();
      const product = state.items.find((item) => item.productId === productId);
      if (state.loading || !product || operations.has(productId) || blockedProducts.has(productId) ||
          !canUseProduct(product) || !["Download", "Repair", "Update"].includes(packageAction(product, state.local.get(productId)))) {
        return;
      }

      const bridge = window.a2matexPackages;
      const activeSession = session;
      const operationId = crypto.randomUUID();
      const controller = new AbortController();
      const operation = { operationId, controller, activeSession, phase: "AUTHORIZING" };
      operations.set(productId, operation);
      const update = (progress) => set((current) => ({
        progress: { ...current.progress, [productId]: progress },
      }));
      const message = (text, kind = "error") => {
        if (activeSession === session) set((current) => ({
          messages: { ...current.messages, [productId]: text ? { text, kind } : null },
        }));
      };
      message(null);
      update({ phase: "AUTHORIZING", operationId, activeSession });
      let stage = "authorization";
      try {
        const authorization = beta
          ? await privateBetaApi.download(productId, controller.signal)
          : validateDownload((await api.get("/products/" + productId + "/package-download", {
            signal: controller.signal,
          })).data?.data, productId);
        if (session !== activeSession) return;
        if (controller.signal.aborted) {
          message("Download cancelled.", "info");
          return;
        }
        stage = "download";
        operation.phase = "DOWNLOADING";
        const record = await bridge.download({ channel, productId, operationId, authorization });
        if (!record) {
          message("Download cancelled.", "info");
          return;
        }

        stage = "sync";
        operation.phase = "SYNCING_METADATA";
        update({ phase: operation.phase, operationId, activeSession });
        set((current) => ({ local: new Map(current.local).set(productId, {
          productId, status: "valid", record, syncPending: true,
        }) }));
        await syncInstallation(bridge, record, channel);
        set((current) => ({ local: new Map(current.local).set(productId, {
          productId, status: "valid", record, syncPending: false,
        }) }));
        message("Package installed.", "info");
        if (activeSession === session) void get().refresh({ replace: true });
      } catch (error) {
        if (controller.signal.aborted) {
          message("Download cancelled.", "info");
        } else if (stage === "sync") {
          message("Package saved. Sync its local metadata to finish installation.");
        } else if (error.isAxiosError) {
          const status = error.response?.status;
          message(responseMessage(error, "Could not authorize the download. Try again."));
          if (activeSession === session && [401, 403, 404].includes(status)) {
            if (status === 401 || status === 403) blockedProducts.add(productId);
            void get().refresh({ replace: true });
          }
        } else {
          message(packageMessage(error));
        }
      } finally {
        operations.delete(productId);
        set((current) => {
          const progress = { ...current.progress };
          delete progress[productId];
          return { progress };
        });
      }
    },

    async cancel(productId) {
      const operation = operations.get(productId);
      if (!operation || operation.activeSession !== session) return;
      if (operation.phase === "AUTHORIZING") operation.controller.abort();
      if (operation.phase === "DOWNLOADING" || operation.phase === "VERIFYING") {
        try {
          await window.a2matexPackages.cancel({ channel, productId, operationId: operation.operationId });
        } catch {
          if (operation.activeSession === session && operations.get(productId) === operation) {
            set((current) => ({
              messages: { ...current.messages, [productId]: { text: "Could not cancel the download.", kind: "error" } },
            }));
          }
        }
      }
    },

    async uninstall(record) {
      const productId = record.productId;
      if (!beta || operations.has(productId) || get().local.get(productId)?.record !== record) return;
      const activeSession = session;
      operations.set(productId, { phase: "UNINSTALLING", activeSession });
      set((state) => ({
        progress: { ...state.progress, [productId]: { phase: "UNINSTALLING", activeSession } },
        messages: { ...state.messages, [productId]: null },
      }));
      try {
        await uninstallPrivate(window.a2matexPackages, record);
      } catch (error) {
        if (activeSession === session) set((state) => ({
          messages: { ...state.messages, [productId]: { text: packageMessage(error), kind: "error" } },
        }));
      } finally {
        operations.delete(productId);
        set((state) => {
          const progress = { ...state.progress };
          delete progress[productId];
          return { progress };
        });
        if (activeSession === session) void get().refresh({ replace: true });
      }
    },

    async retrySync(productId) {
      const activeSession = session;
      await get().refresh({ replace: true });
      const entry = get().local.get(productId);
      if (session === activeSession && !get().error && entry?.status === "valid" && !entry.syncPending) {
        set((current) => ({
          messages: { ...current.messages, [productId]: { text: "Package installed.", kind: "info" } },
        }));
      }
    },

    isBlocked(productId) {
      return blockedProducts.has(productId);
    },

    connect() {
      const offProgress = window.a2matexPackages.onProgress((event) => {
        const operation = operations.get(event.productId);
        if (!operation || operation.operationId !== event.operationId) return;
        operation.phase = event.phase;
        set((current) => ({
          progress: { ...current.progress, [event.productId]: { ...event, activeSession: operation.activeSession } },
        }));
      });
      const offAuth = useAuthStore.subscribe((next, previous) => {
        if (next.accessToken === previous.accessToken) return;
        session++;
        blockedProducts = new Set();
        request?.controller.abort();
        request = undefined;
        set({ items: [], local: new Map(), messages: {}, error: null, loading: false });
        for (const [productId, operation] of operations) {
          if (operation.phase === "AUTHORIZING") operation.controller.abort();
          if (operation.phase === "DOWNLOADING" || operation.phase === "VERIFYING") {
            void window.a2matexPackages.cancel({ channel, productId, operationId: operation.operationId }).catch(() => {});
          }
        }
        if (!beta && next.isAuthenticated) void get().refresh();
      });
      return () => {
        offProgress();
        offAuth();
      };
    },

    ownsProgress(progress) {
      return progress.activeSession === session;
    },
  }));
}

export const useProductLibrary = createLibrary("PUBLIC");
export const usePrivateLibrary = createLibrary("PRIVATE");
