import {
  loginUrl,
  logoutUrl,
  registerUrl,
  sendOTP,
  forgotPasswordUrl,
} from "./authUrl";
import axios from "@lib/axios.js";
import { useAuthStore } from "../store/authStore.js";
import { auth } from "@/lib/token";

const login = async (account, password) => {
  const response = await axios.post(loginUrl, {
    account,
    password,
  });

  const { accessToken, refreshToken } = response.data.data;
  useAuthStore.getState().setCredentials(accessToken, refreshToken);
  useAuthStore.getState().setUser(null);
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
  });
  return response.data;
};
const logout = async () => {
  try {
    await axios.post(logoutUrl, {
      refreshToken: auth.getRefreshToken(),
    });
  } catch (error) {
    console.error(error);
  } finally {
    useAuthStore.getState().logout();
  }
};
const sendOtp = async ({ email, type = "REGISTER" }) => {
  const response = await axios.post(sendOTP, {
    email,
    type,
  });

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
    });
    return response.data;
  },
};
