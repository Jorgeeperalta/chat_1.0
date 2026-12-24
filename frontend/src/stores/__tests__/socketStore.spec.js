import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { io } from 'socket.io-client';
import { useSocketStore } from '@/stores/socketStore';
import { useAuthStore } from '@/stores/authStore';

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => ({ on: vi.fn(), emit: vi.fn(), off: vi.fn(), connected: false })),
}));

describe('conexión del socket', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
  });

  it('el token viaja en el cuerpo del handshake (auth), nunca en la URL', () => {
    useAuthStore().tokens = { accessToken: 'token-1' };
    useSocketStore().connect();

    const options = io.mock.calls[0][1];
    expect(options.query?.token).toBeUndefined();
    expect(typeof options.auth).toBe('function');
    const sent = vi.fn();
    options.auth(sent);
    expect(sent).toHaveBeenCalledWith({ token: 'token-1' });
  });

  it('al reconectar usa el token vigente (renovado), no el del primer intento', () => {
    const authStore = useAuthStore();
    authStore.tokens = { accessToken: 'token-1' };
    useSocketStore().connect();
    const options = io.mock.calls[0][1];

    authStore.tokens = { accessToken: 'token-2' };
    const sent = vi.fn();
    options.auth(sent);
    expect(sent).toHaveBeenCalledWith({ token: 'token-2' });
  });
});
