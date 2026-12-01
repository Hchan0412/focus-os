"use client";

const storageKey = "focus-os.device-id";
let memoryDeviceId: string | null = null;

export function browserDeviceId() {
  if (memoryDeviceId) return memoryDeviceId;
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (saved) {
      memoryDeviceId = saved;
      return saved;
    }
    const created = crypto.randomUUID();
    window.localStorage.setItem(storageKey, created);
    memoryDeviceId = created;
    return created;
  } catch {
    memoryDeviceId = crypto.randomUUID();
    return memoryDeviceId;
  }
}
