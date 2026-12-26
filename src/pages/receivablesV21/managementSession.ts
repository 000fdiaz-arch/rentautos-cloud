function sessionIdentifier() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16)); bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(v => v.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// A reload must recover its own server lease. sessionStorage alone is insufficient:
// browsers can copy it into a duplicated tab. A document-lifetime Web Lock keeps
// those tabs exclusive; the browser releases it even when unload cleanup is lost.
export function createManagementSession(owner: string, actor: string, portfolio: string): Promise<string> {
  if (!navigator.locks?.request) return Promise.resolve(sessionIdentifier());
  const key = `cxc.v21.management-session:${JSON.stringify([owner, actor, portfolio])}`;
  let candidate = "";
  try { candidate = sessionStorage.getItem(key) ?? ""; } catch { /* Editing still works without storage. */ }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate)) candidate = sessionIdentifier();
  return new Promise(resolve => {
    const acquire = (id: string) => {
      void navigator.locks.request(`rentautos:${key}:${id}`, { ifAvailable: true }, async lock => {
        if (!lock) { acquire(sessionIdentifier()); return; }
        try { sessionStorage.setItem(key, id); } catch { /* Keep the unique in-memory session. */ }
        resolve(id);
        // Keep the lock for the document, including while this workspace is
        // unmounted. Its delayed release RPC must not affect a remounted workspace.
        await new Promise<void>(() => {});
      }).catch(() => resolve(sessionIdentifier()));
    };
    acquire(candidate);
  });
}
