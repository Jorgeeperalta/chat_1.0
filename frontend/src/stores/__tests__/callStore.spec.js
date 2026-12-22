import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import api from '@/services/api';
import { useCallStore } from '@/stores/callStore';
import { useTranslationStore } from '@/stores/translationStore';
import { startRingtone, stopRingtone } from '@/utils/ringtone';

vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn(() => Promise.resolve({})) } }));
vi.mock('@/utils/ringtone', () => ({ startRingtone: vi.fn(), stopRingtone: vi.fn() }));

const invite = { conversationId: 5, caller: { id: 2, first_name: 'Ana' }, conversationType: 'private' };

describe('timbre de llamada entrante', () => {
  let store;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    setActivePinia(createPinia());
    store = useCallStore();
  });

  it('suena en loop al llegar y respeta sonido/vibración de la configuración', () => {
    useTranslationStore().preferences.notificationSound = false;
    store.receiveInvite(invite);
    expect(store.incoming).toEqual(invite);
    expect(startRingtone).toHaveBeenCalledWith({ sound: false, vibration: true });
  });

  it('sin timbre fantasma: si quien llama corta, deja de sonar y queda "perdida"', () => {
    store.receiveInvite(invite);
    store.handleCallEnded({ conversationId: 5, reason: 'cancelled' });
    expect(store.incoming).toBeNull();
    expect(stopRingtone).toHaveBeenCalled();
    expect(store.missed).toEqual(invite);
  });

  it('atendida en otro dispositivo: deja de sonar, sin "perdida"', () => {
    store.receiveInvite(invite);
    store.handleCallDismissed({ conversationId: 5 });
    expect(store.incoming).toBeNull();
    expect(stopRingtone).toHaveBeenCalled();
    expect(store.missed).toBeNull();
  });

  it('el fin de otra llamada no corta la que está sonando', () => {
    store.receiveInvite(invite);
    store.handleCallEnded({ conversationId: 99, reason: 'cancelled' });
    expect(store.incoming).toEqual(invite);
  });

  it('rechazar corta el timbre y avisa al servidor', async () => {
    store.receiveInvite(invite);
    await store.decline();
    expect(stopRingtone).toHaveBeenCalled();
    expect(api.post).toHaveBeenCalledWith('/api/rooms/5/decline', {}, { silent: true });
  });

  it('a los 45 s sin atender deja de sonar', () => {
    store.receiveInvite(invite);
    vi.advanceTimersByTime(45000);
    expect(store.incoming).toBeNull();
    expect(store.missed).toEqual(invite);
    expect(stopRingtone).toHaveBeenCalled();
  });
});
