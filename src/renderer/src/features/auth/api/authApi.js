import {
  loginUrl,
  logoutUrl,
  registerUrl,
  sendOTP,
  forgotPasswordUrl,
} from "./authUrl";
import axios from "@lib/axios.js";
import { syncCustomerSession, useAuthStore } from "../store/authStore.js";

const publicAuthRequest = { skipCustomerRefresh: true };

const login = async (account, password) => {
  const response = await axios.post(loginUrl, {
    account,
    password,
  }, publicAuthRequest);

  const { accessToken, refreshToken } = response.data.data;
  useAuthStore.getState().setCredentials(accessToken, refreshToken);
  useAuthStore.getState().setUser(null);
  await syncCustomerSession();
};

const register = async ({
  fullName,
  username,
  email,
  password,
  confirmPassword,
  code,
}) => {
  const response = await axios.post(registerUrl, {
    fullName,
    username,
    email,
    password,
    confirmPassword,
    code,
  }, publicAuthRequest);
  return response.data;
};
const logout = async () => {
  const { accessToken, refreshToken, logout: clear } = useAuthStore.getState();
  window.a2matexCustomerSession?.clear();
  clear();
  try {
    if (accessToken && refreshToken) {
      await axios.post(logoutUrl, { refreshToken }, { ...publicAuthRequest, customerToken: accessToken });
    }
  } catch {
    // The local session is already cleared even if the server could not revoke its token.
  }
};
const sendOtp = async ({ email, type = "REGISTER" }) => {
  const response = await axios.post(sendOTP, {
    email,
    type,
  }, publicAuthRequest);

  return response.data;
};
export const authApi = {
  login,
  register,
  logout,
  sendOtp,
  forgotPassword: async ({ email, code, newPassword, confirmNewPassword }) => {
    const response = await axios.post(forgotPasswordUrl, {
      email,
      code,
      newPassword,
      confirmNewPassword,
    }, publicAuthRequest);
    return response.data;
  },
};
