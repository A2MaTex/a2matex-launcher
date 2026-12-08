import axios from "axios";
import { auth } from "./token";
import { customerSessionReady, syncCustomerSession, useAuthStore } from "../features/auth/store/authStore.js";
import { DEFAULT_BACKEND_BASE_URL } from "../../../shared/backend-config.mjs";

const baseURL =
  import.meta.env.VITE_API_BASE_URL || DEFAULT_BACKEND_BASE_URL;

const axiosInstance = axios.create({
  baseURL,
  timeout: 15000,
  headers: {
    "Content-Type": "application/json",
  },
});

// Automatically attach Bearer Token to every request
axiosInstance.interceptors.request.use(
  async (config) => {
    if (!config.skipCustomerRefresh) await customerSessionReady();
    const { credentialEpoch } = useAuthStore.getState();
    if (config.customerRetry && config.credentialEpoch !== credentialEpoch) throw new axios.CanceledError();
    const token = config.customerToken ?? auth.getToken();

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    config.sentCustomerToken = token;
    config.credentialEpoch = credentialEpoch;

    return config;
  },
  (error) => Promise.reject(error),
);

// Centralized response error handling
axiosInstance.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;
    if (error.response?.status === 401 && config?.sentCustomerToken &&
        !config.skipCustomerRefresh && !config.customerRetry &&
        config.credentialEpoch === useAuthStore.getState().credentialEpoch) {
      const token = auth.getToken();
      if (token === config.sentCustomerToken) await syncCustomerSession(true);
      const updated = auth.getToken();
      if (updated && updated !== config.sentCustomerToken &&
          config.credentialEpoch === useAuthStore.getState().credentialEpoch) {
        return axiosInstance({ ...config, customerToken: updated, customerRetry: true });
      }
    }

    return Promise.reject(error);
  },
);

export default axiosInstance;
