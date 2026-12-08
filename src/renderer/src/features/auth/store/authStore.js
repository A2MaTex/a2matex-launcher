import { create } from "zustand";
import { auth } from "@lib/token";

export const useAuthStore = create((set) => ({
  accessToken: auth.getToken(),
  refreshToken: auth.getRefreshToken(),
  user: null,
  avatarBlob: null,
  isAuthenticated: Boolean(auth.getToken()),
  credentialEpoch: 0,

  setCredentials: (accessToken, refreshToken, rotation = false) => {
    auth.setToken(accessToken);
    auth.setRefreshToken(refreshToken);

    set((state) => ({
      accessToken,
      refreshToken,
      isAuthenticated: true,
      credentialEpoch: state.credentialEpoch + Number(!rotation),
    }));
  },

  setUser: (user) => set({ user }),

  setAvatarBlob: (avatarBlob) => set({ avatarBlob }),

  logout: () => {
    auth.removeToken();
    auth.removeRefreshToken();

    set((state) => ({
      accessToken: null,
      refreshToken: null,
      user: null,
      avatarBlob: null,
      isAuthenticated: false,
      credentialEpoch: state.credentialEpoch + 1,
    }));
  },
}));

function applyCredentials(previous, credentials) {
  const current = useAuthStore.getState();
  if (current.accessToken !== previous.accessToken || current.refreshToken !== previous.refreshToken) return;
  if (current.accessToken !== credentials.accessToken || current.refreshToken !== credentials.refreshToken) {
    current.setCredentials(credentials.accessToken, credentials.refreshToken, true);
  }
}

let initializing;

export function initializeCustomerSession() {
  const bridge = window.a2matexCustomerSession;
  bridge?.onCredentials(applyCredentials);
  initializing = syncCustomerSession();
}

export function customerSessionReady() {
  return initializing;
}

export async function syncCustomerSession(refresh = false) {
  const { accessToken, refreshToken } = useAuthStore.getState();
  const bridge = window.a2matexCustomerSession;
  if (!accessToken || !refreshToken || !bridge) return false;
  const previous = { accessToken, refreshToken };
  try {
    const result = await bridge.sync(previous, refresh);
    if (result.ok) applyCredentials(previous, result.credentials);
    else if (result.error?.code === "CUSTOMER_SIGN_IN_REQUIRED") {
      const current = useAuthStore.getState();
      if (current.accessToken === accessToken && current.refreshToken === refreshToken) current.logout();
    }
    return result.ok;
  } catch {
    return false;
  }
}
