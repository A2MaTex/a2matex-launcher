import { isActiveProductRun, isProductRunAction } from "../../../../shared/product-run-contract.mjs";

export function pendingProductRunAction(run, request) {
  if (request && request.runGroupId === run?.runGroupId) return { action: request.action, state: "PENDING" };
  return run?.pendingAction;
}

export function canControlProductRun(snapshot, action, pendingAction) {
  if (!isProductRunAction(action) || !isActiveProductRun(snapshot)) return false;
  if (pendingAction && !(action === "CANCEL" && pendingAction.action !== "CANCEL") &&
      !(pendingAction.state === "UNCERTAIN" && pendingAction.action === action)) return false;
  if (action === "CANCEL") return true;

  const authorization = snapshot.authorization?.state;
  if (authorization !== "ACTIVE" && authorization !== "RENEWAL_REQUIRED") return false;
  if (pendingAction?.state === "UNCERTAIN" && pendingAction.action === action) return true;
  return action === "PAUSE" ? snapshot.runGroup.status !== "PAUSED" : snapshot.runGroup.status === "PAUSED";
}
