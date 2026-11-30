"use client";

import { useEffect, useState } from "react";

export function TimezoneField({ saved }: { saved?: string }) {
  const [value, setValue] = useState(saved ?? "");
  useEffect(() => {
    if (!saved)
      setValue(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
  }, [saved]);
  return (
    <label>
      工作時區
      <input
        name="timezone"
        required
        maxLength={100}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="例如 Asia/Hong_Kong"
      />
    </label>
  );
}
