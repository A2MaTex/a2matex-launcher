import { create } from "zustand";

export const useDeviceInventory = create((set, get) => {
  async function readDevices(read) {
    if (get().scanning) return;
    set({ scanning: true, deviceError: null });
    try {
      const devices = await read();
      set({ devices });
    } catch (error) {
      const runtimeInUse = "Runtime is already in use. Close the other Runtime and try again.";
      set({ deviceError: error?.message?.includes(runtimeInUse)
        ? runtimeInUse : "Could not read the device list. Try refreshing." });
    } finally {
      set({ scanning: false });
    }
  }

  return {
    devices: null,
    scanning: false,
    deviceError: null,
    load: () => {
      if (get().devices === null) {
        return readDevices(() => window.a2matexRuntime.getDevices());
      }
    },
    refresh: () => readDevices(() => window.a2matexRuntime.refreshDevices()),
  };
});
