export function expired(invite, now) {
  return Date.parse(invite.expiresAt) <= now;
}

export function filterInvitations(items, query, status, now) {
  const search = query.trim().toLowerCase();
  return items.filter((invite) => {
    if (status !== "all" && expired(invite, now) !== (status === "expired")) return false;
    const { product, sender } = invite;
    return [product.name || "Untitled tool", sender.username, sender.displayName]
      .some((value) => value?.toLowerCase().includes(search));
  });
}

export function acceptError(error) {
  switch (error.response?.data?.message) {
    case "Error.InvitationCancelled": return "The publisher cancelled this invitation.";
    case "Error.InvitationExpired": return "This invitation has expired. Ask the publisher for a new one.";
    case "Error.InvitationReceiverNotCustomer": return "An active customer account is required.";
    case "Error.InvitationNotFound": return "This invitation is no longer available.";
    default:
      if (error.response?.status === 403) return "Your account cannot accept this invitation.";
      return "Could not accept this invitation. Please try again.";
  }
}
