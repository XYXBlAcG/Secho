import { useState } from "react";

export function ChatSticker({
  conversationId,
  intent,
}: {
  conversationId: string;
  intent: string;
}) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <img
      loading="lazy"
      src={`/api/conversations/${encodeURIComponent(conversationId)}/stickers/${encodeURIComponent(intent)}/preview`}
      alt={`贴纸：${intent}`}
      onError={() => setHidden(true)}
      className="size-20 object-contain"
    />
  );
}
