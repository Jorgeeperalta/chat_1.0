import { describe, it, expect, beforeEach, vi } from 'vitest';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '@/stores/authStore';
import { useConversationStore } from '@/stores/conversationStore';
import { closeConversationNotifications, setUnreadBadge } from '@/services/pushNotifications';

vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/services/pushNotifications', () => ({
  closeConversationNotifications: vi.fn(),
  setUnreadBadge: vi.fn(),
}));

describe('badge de no leídos', () => {
  let store;
  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    useAuthStore().user = { id: 1 };
    store = useConversationStore();
    store.setConversations([
      { id: 10, type: 'private', unread_count: 2, users: [] },
      { id: 20, type: 'private', unread_count: 1, users: [] },
    ]);
  });

  it('el número del ícono es el total de varios chats', async () => {
    await nextTick();
    expect(store.unreadCount).toBe(3);
    expect(setUnreadBadge).toHaveBeenLastCalledWith(3);
  });

  it('abrir un chat borra su notificación y baja el número', async () => {
    store.markAsRead(10);
    await nextTick();
    expect(closeConversationNotifications).toHaveBeenCalledWith(10);
    expect(setUnreadBadge).toHaveBeenLastCalledWith(1);
  });

  it('leído en otro dispositivo (conversation_read): también se limpia acá', async () => {
    store.handleConversationRead({ conversationId: 10, unreadTotal: 1 });
    store.handleConversationRead({ conversationId: 20, unreadTotal: 0 });
    await nextTick();
    expect(closeConversationNotifications).toHaveBeenCalledWith(20);
    expect(setUnreadBadge).toHaveBeenLastCalledWith(0);
  });
});
