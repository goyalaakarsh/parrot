import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { HistoryEntry } from '../types';

export function useHistory(showToast: (msg: string, type?: 'success' | 'error') => void) {
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchHistory = useCallback(async () => {
    try {
      const data = await invoke<HistoryEntry[]>('get_history');
      setHistoryEntries(Array.isArray(data) ? data : []);
    } catch (err: any) {
      console.error('Failed to load history:', err);
    }
  }, []);

  useEffect(() => {
    fetchHistory().finally(() => setLoading(false));
    let unlisten: (() => void) | undefined;
    listen('history-updated', () => {
      fetchHistory();
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [fetchHistory]);

  const deleteHistoryEntry = useCallback(async (id: string) => {
    const updated = historyEntries.filter(e => e.id !== id);
    setHistoryEntries(updated);
    try {
      await invoke('delete_history_entry', { entryId: id });
    } catch (err: any) {
      console.error('Failed to delete history entry:', err);
    }
  }, [historyEntries]);

  const togglePinHistory = useCallback(async (id: string) => {
    try {
      await invoke<boolean>('toggle_pin_history', { entryId: id });
      await fetchHistory();
    } catch (err: any) {
      console.error('Failed to toggle pin:', err);
      showToast('Failed to update pin', 'error');
    }
  }, [fetchHistory, showToast]);

  const promoteToPrompt = useCallback(async (entryId: string) => {
    const updated = historyEntries.filter(e => e.id !== entryId);
    setHistoryEntries(updated);
    try {
      await invoke('promote_to_prompt', { entryId });
    } catch (err: any) {
      console.error('Failed to promote history entry:', err);
    }
  }, [historyEntries]);

  const clearHistory = useCallback(async () => {
    setHistoryEntries(prev => prev.filter(e => e.pinned));
    try {
      await invoke('clear_history');
      showToast('Unpinned history cleared', 'success');
    } catch (err: any) {
      console.error('Failed to clear history:', err);
    }
  }, [showToast]);

  return {
    historyEntries,
    loading,
    deleteHistoryEntry,
    togglePinHistory,
    promoteToPrompt,
    clearHistory,
    refresh: fetchHistory,
  };
}
