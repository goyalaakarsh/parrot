import { useState, useEffect, useRef } from 'react';
import { Clipboard, CornerDownLeft, Save, Trash2, Clock, History, Expand, AlertCircle, Pin, Eye, EyeOff, ShieldAlert } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { convertFileSrc } from '@tauri-apps/api/core';
import { HistoryEntry } from '../types';

interface HistoryPanelProps {
  entries: HistoryEntry[];
  totalCount: number;
  filter: 'all' | 'text' | 'images';
  onFilterChange: (f: 'all' | 'text' | 'images') => void;
  onCopy: (entry: HistoryEntry) => void;
  onPaste: (entry: HistoryEntry) => void;
  onPromote: (entry: HistoryEntry) => void;
  onTogglePin: (id: string) => void;
  onDelete: (id: string) => void;
  selectedIndex: number;
  onSelectPrompt: (index: number) => void;
}

const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[a-zA-Z0-9_-]{16,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[a-zA-Z0-9]{20,}\b/,
  /\bgithub_pat_[a-zA-Z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\bxox[baprs]-[0-9a-zA-Z-]{10,}\b/,
  /\bBearer\s+[a-zA-Z0-9._-]{20,}\b/i,
  /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s]+/i,
  /-----BEGIN\s+[A-Z ]*PRIVATE KEY-----/,
  /\beyJ[a-zA-Z0-9_-]{15,}\.eyJ[a-zA-Z0-9_-]{15,}\.[a-zA-Z0-9_-]{10,}\b/,
];

function isLikelySecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

function maskSecret(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= 10) return '••••••••••';
  return `${trimmed.slice(0, 4)}••••••••••••${trimmed.slice(-4)}`;
}

function formatRelativeTime(isoString: string): string {
  const now = Date.now();
  const then = new Date(isoString).getTime();
  const diffMs = now - then;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHour < 24) return `${diffHour}h ago`;
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(isoString).toLocaleDateString();
}

export function HistoryPanel({
  entries,
  totalCount,
  filter,
  onFilterChange,
  onCopy,
  onPaste,
  onPromote,
  onTogglePin,
  onDelete,
  selectedIndex,
  onSelectPrompt,
}: HistoryPanelProps) {
  const [expandedImageId, setExpandedImageId] = useState<string | null>(null);
  const [imageUrls, setImageUrls] = useState<Map<string, string>>(new Map());
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
  const entryRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Reset deleting state when selection changes
  useEffect(() => {
    setDeletingId(null);
  }, [selectedIndex]);

  // Load image URLs on mount / when entries change
  useEffect(() => {
    const allImageEntries = entries.filter(e => e.imagePath);
    const urls = new Map<string, string>();
    let cancelled = false;

    Promise.all(allImageEntries.map(async (entry) => {
      try {
        const path = await invoke<string>('get_image_path', { entryId: entry.id });
        if (!cancelled) {
          urls.set(entry.id, convertFileSrc(path));
        }
      } catch (err) {
        console.error('Failed to get image path:', err);
      }
    })).then(() => {
      if (!cancelled) {
        setImageUrls(urls);
      }
    });

    return () => { cancelled = true; };
  }, [entries]);

  // Scroll selected entry into view
  useEffect(() => {
    const el = entryRefs.current.get(selectedIndex);
    if (el) {
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [selectedIndex]);

  // Keyboard shortcuts for delete confirmation and actions
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement?.tagName === 'TEXTAREA') return;

      const currentEntry = entries[selectedIndex];

      if (deletingId) {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          onDelete(deletingId);
          setDeletingId(null);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          setDeletingId(null);
          return;
        }
      } else {
        if (e.key === 'Delete' || (e.key === 'd' && (e.ctrlKey || e.metaKey))) {
          if (currentEntry) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            setDeletingId(currentEntry.id);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [entries, selectedIndex, deletingId, onDelete]);

  if (totalCount === 0) {
    return (
      <div role="status" aria-label="No history" className="flex-1 flex flex-col items-center justify-center p-6 text-center">
        <div className="w-12 h-12 rounded-full bg-accent-dim/20 border border-accent/20 flex items-center justify-center text-accent mb-3">
          <History size={22} aria-hidden="true" />
        </div>
        <h3 className="text-sm font-semibold text-primary mb-1">No history yet</h3>
        <p className="text-xs text-muted mb-4 max-w-[220px]">
          Start copying text or images anywhere — Parrot will automatically save them here.
        </p>
      </div>
    );
  }

  const filters = [
    { id: 'all', label: `All (${totalCount})`, shortcut: 'Ctrl+1' },
    { id: 'text', label: 'Text', shortcut: 'Ctrl+2' },
    { id: 'images', label: 'Images', shortcut: 'Ctrl+3' },
  ] as const;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Subtab filter pills with shortcut badges */}
      <div className="flex items-center gap-1 mb-2 shrink-0">
        {filters.map((f) => (
          <button
            key={f.id}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { onFilterChange(f.id); onSelectPrompt(0); }}
            className={`text-[10px] font-semibold px-2 py-1 rounded transition-all flex items-center gap-1.5 ${
              filter === f.id
                ? 'text-accent bg-accent-dim/15'
                : 'text-muted hover:text-primary'
            }`}
          >
            <span>{f.label}</span>
            <kbd className={`text-[8px] px-1 py-0.5 rounded font-sans font-medium leading-none ${
              filter === f.id
                ? 'bg-accent/20 text-accent border border-accent/30'
                : 'bg-surface-hover border border-border text-muted'
            }`}>{f.shortcut}</kbd>
          </button>
        ))}
      </div>

      {/* Entries list */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-1">
        {entries.map((entry, idx) => {
          const isImage = !!entry.imagePath;
          const imageUrl = imageUrls.get(entry.id);
          const isSelected = idx === selectedIndex;
          const isDeletingThis = deletingId === entry.id;

          return (
            <div
              key={entry.id}
              ref={(el) => { if (el) entryRefs.current.set(idx, el); }}
              role="option"
              aria-selected={isSelected}
              onClick={() => onSelectPrompt(idx)}
              className={`group w-full flex flex-col p-3 rounded-md border text-left cursor-pointer transition-[border-color,background-color] duration-100 ${
                isSelected
                  ? 'border-accent bg-accent-dim/15'
                  : 'border-transparent bg-surface hover:border-border'
              }`}
            >
              {isDeletingThis ? (
                <div className="flex items-center justify-between gap-2 py-1 animate-slide-up">
                  <div className="flex items-center gap-1.5 text-danger text-xs font-semibold">
                    <AlertCircle size={14} aria-hidden="true" />
                    <span>Delete this history entry?</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeletingId(null);
                      }}
                      className="px-2 py-0.5 text-xs rounded bg-surface border border-border text-muted hover:text-primary transition-all"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(entry.id);
                        setDeletingId(null);
                      }}
                      className="px-2 py-0.5 text-xs rounded bg-danger/20 border border-danger/30 text-danger hover:bg-danger/30 transition-all font-medium"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {isImage ? (
                    <div className="flex flex-col gap-2">
                      {imageUrl && (
                        <div
                          className="relative cursor-pointer rounded-md overflow-hidden border border-border"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedImageId(expandedImageId === entry.id ? null : entry.id);
                          }}
                        >
                          <img
                            src={imageUrl}
                            alt="Clipboard image"
                            className={`w-full object-cover ${expandedImageId === entry.id ? 'max-h-[300px]' : 'max-h-[120px]'}`}
                            style={{ objectPosition: 'top' }}
                          />
                          <div className="absolute top-1.5 right-1.5 p-1 rounded bg-background/60 text-muted opacity-0 group-hover:opacity-100 transition-opacity">
                            <Expand size={12} />
                          </div>
                        </div>
                      )}
                      {entry.imageWidth && entry.imageHeight && (
                        <span className="text-[10px] text-muted">{entry.imageWidth} × {entry.imageHeight}</span>
                      )}
                    </div>
                  ) : (() => {
                    const secret = isLikelySecret(entry.text);
                    const revealed = revealedIds.has(entry.id);
                    const displayText = secret && !revealed
                      ? maskSecret(entry.text)
                      : entry.text.length > 150
                        ? `${entry.text.substring(0, 150)}…`
                        : entry.text;
                    return (
                      <p className={`text-xs break-words whitespace-pre-line text-left ${
                        secret && !revealed ? 'font-mono text-muted' : 'text-muted'
                      } ${isSelected ? 'line-clamp-5' : 'line-clamp-3'}`}>
                        {displayText}
                      </p>
                    );
                  })()}

                  <div className="flex items-center gap-2 mt-2 text-[10px] text-muted">
                    {entry.pinned && (
                      <span className="flex items-center gap-0.5 px-1 py-0.5 rounded bg-accent-dim/30 border border-accent/30 text-accent font-medium">
                        <Pin size={9} aria-hidden="true" />
                        Pinned
                      </span>
                    )}
                    {!isImage && isLikelySecret(entry.text) && (
                      <span className="flex items-center gap-0.5 px-1 py-0.5 rounded bg-surface-hover border border-border text-primary font-medium">
                        <ShieldAlert size={9} aria-hidden="true" />
                        Secret
                      </span>
                    )}
                    {entry.sourceApp && (
                      <span className="flex items-center gap-1">
                        <span className="px-1 py-0.5 rounded bg-surface-hover border border-border">{entry.sourceApp}</span>
                      </span>
                    )}
                    <span className="flex items-center gap-1">
                      <Clock size={10} aria-hidden="true" />
                      {formatRelativeTime(entry.capturedAt)}
                    </span>
                  </div>

                  <div className={`flex items-center justify-end gap-1.5 w-full overflow-hidden transition-[height,opacity,margin,padding] duration-100 ${
                    isSelected
                      ? 'h-6 opacity-100 mt-2.5 pt-0.5'
                      : 'h-0 opacity-0 group-hover:h-6 group-hover:opacity-100 group-hover:mt-2.5 group-hover:pt-0.5'
                  }`}>
                    {!isImage && isLikelySecret(entry.text) && (
                      <button
                        onClick={(e) => { e.stopPropagation(); toggleReveal(entry.id); }}
                        aria-label={revealedIds.has(entry.id) ? 'Hide secret' : 'Reveal secret'}
                        className="p-1 rounded text-muted hover:text-accent hover:bg-surface-hover transition-all flex items-center gap-1"
                      >
                        {revealedIds.has(entry.id) ? <EyeOff size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
                      </button>
                    )}
                    <button
                      onClick={(e) => { e.stopPropagation(); onTogglePin(entry.id); }}
                      aria-label={entry.pinned ? 'Unpin' : 'Pin'}
                      className={`p-1 rounded hover:bg-surface-hover transition-all flex items-center gap-1 ${
                        entry.pinned ? 'text-accent' : 'text-muted hover:text-accent'
                      }`}
                    >
                      <Pin size={13} aria-hidden="true" />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); onCopy(entry); }}
                      aria-label="Copy (Shift+Enter)"
                      className="p-1 rounded text-muted hover:text-accent hover:bg-surface-hover transition-all flex items-center gap-1"
                    >
                      <Clipboard size={13} aria-hidden="true" />
                      {isSelected && <kbd className="text-[9px] px-1.5 py-0.5 rounded bg-surface border border-border text-muted font-sans font-medium leading-none shadow-sm">Shift+Enter</kbd>}
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); onPaste(entry); }}
                      aria-label="Paste (Enter)"
                      className="p-1 rounded text-muted hover:text-accent hover:bg-surface-hover transition-all flex items-center gap-1"
                    >
                      <CornerDownLeft size={13} aria-hidden="true" />
                      {isSelected && <kbd className="text-[9px] px-1.5 py-0.5 rounded bg-surface border border-border text-muted font-sans font-medium leading-none shadow-sm">Enter</kbd>}
                    </button>
                    {!isImage && (
                      <button
                        onClick={(e) => { e.stopPropagation(); onPromote(entry); }}
                        aria-label="Save to My Texts (Ctrl+S)"
                        className="p-1 rounded text-muted hover:text-accent hover:bg-surface-hover transition-all flex items-center gap-1"
                      >
                        <Save size={13} aria-hidden="true" />
                        <span className="text-[10px] font-medium">Save</span>
                        {isSelected && <kbd className="text-[9px] px-1.5 py-0.5 rounded bg-surface border border-border text-muted font-sans font-medium leading-none shadow-sm">Ctrl+S</kbd>}
                      </button>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeletingId(entry.id);
                      }}
                      aria-label="Delete (Delete)"
                      className="p-1 rounded text-muted hover:text-danger hover:bg-surface-hover transition-all flex items-center gap-1"
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      {isSelected && <kbd className="text-[9px] px-1.5 py-0.5 rounded bg-surface border border-border text-muted font-sans font-medium leading-none shadow-sm">Delete</kbd>}
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}
        {entries.length === 0 && (
          <div className="py-6 text-xs text-muted text-center">
            {filter === 'text' ? 'No text history entries' : 'No image history entries'}
          </div>
        )}
      </div>
    </div>
  );
}
