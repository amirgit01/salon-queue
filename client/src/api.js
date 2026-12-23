import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';

export async function api(path, { method = 'GET', body, session } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body && { 'content-type': 'application/json' }),
      ...(session && { authorization: `Bearer ${session}` }),
    },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* empty or non-JSON reply */ }
  if (!res.ok) throw Object.assign(new Error(data?.error ?? 'Something went wrong'), { status: res.status });
  return data;
}

// Runs `reload` whenever the barber's queue changes, and after a reconnect.
export function useQueueUpdates(barberId, reload) {
  const latest = useRef(reload);
  latest.current = reload;
  useEffect(() => {
    if (!barberId) return;
    const socket = io();
    socket.on('connect', () => { socket.emit('watch', barberId); latest.current(); });
    socket.on('changed', () => latest.current());
    return () => socket.disconnect();
  }, [barberId]);
}
