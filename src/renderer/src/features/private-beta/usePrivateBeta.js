import { useEffect, useState } from "react";
import api from "@lib/axios.js";
import { createPrivateBetaApi } from "./privateBeta.mjs";

export const privateBetaApi = createPrivateBetaApi(api);

export function useInvitations(userId) {
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    const { signal } = controller;
    privateBetaApi.inbox({ signal }).then(
      (data) => {
        if (!signal.aborted) setResult({ userId, revision, data });
      },
      (error) => {
        if (!signal.aborted) setResult({ userId, revision, error });
      },
    );
    return () => controller.abort();
  }, [userId, revision]);

  const current = userId && result?.userId === userId ? result : null;
  return {
    data: current?.data,
    error: current?.error,
    loading: Boolean(userId) && current?.revision !== revision,
    refresh: () => setRevision((value) => value + 1),
    remove(id) {
      setResult((previous) => {
        if (previous?.userId !== userId || !previous.data) return previous;
        const items = previous.data.items.filter((item) => item.id !== id);
        if (items.length === previous.data.items.length) return previous;
        return { ...previous, data: { items, totalItems: Math.max(0, previous.data.totalItems - 1) } };
      });
    },
  };
}
