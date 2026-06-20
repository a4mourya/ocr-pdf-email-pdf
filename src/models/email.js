export function toListItem(m) {
  return {
    id: m.id,
    subject: m.subject || "(no subject)",
    sender:
      m.from?.emailAddress?.address ||
      m.from?.emailAddress?.name ||
      "Unknown",
    received: m.receivedDateTime,
    hasAttachments: m.hasAttachments === true,
  };
}

export function toMessage(m) {
  return {
    id: m.id,
    subject: m.subject || "(no subject)",
    sender: {
      address: m.from?.emailAddress?.address || null,
      name: m.from?.emailAddress?.name || null,
    },
    received: m.receivedDateTime,
    hasAttachments: m.hasAttachments === true,
  };
}