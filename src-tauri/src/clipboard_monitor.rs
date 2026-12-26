use std::sync::Mutex;
use std::thread;
use tauri::{AppHandle, Manager, Emitter};
use sha2::{Sha256, Digest};

use crate::storage::{HistoryEntry, save_history, save_image_to_disk};

const MAX_ENTRIES: usize = 500;
#[cfg(target_os = "windows")]
const WM_CLIPBOARDUPDATE: u32 = 0x031D;

pub struct HistoryState {
    pub entries: Vec<HistoryEntry>,
    pub dirty: bool,
}

#[cfg(target_os = "windows")]
struct MonitorState {
    app: AppHandle,
    clipboard: arboard::Clipboard,
    last_text: Option<String>,
    last_image_hash: Option<String>,
}

#[cfg(target_os = "windows")]
pub fn start_clipboard_monitoring(app: AppHandle) {
    thread::spawn(move || {
        let clipboard = match arboard::Clipboard::new() {
            Ok(c) => c,
            Err(_) => return,
        };

        let state = Box::new(MonitorState {
            app,
            clipboard,
            last_text: None,
            last_image_hash: None,
        });
        let state_ptr = Box::into_raw(state);

        unsafe {
            use windows::Win32::Foundation::{BOOL, HWND, LPARAM, LRESULT, WPARAM};
            use windows::Win32::System::DataExchange::AddClipboardFormatListener;
            use windows::Win32::System::LibraryLoader::GetModuleHandleW;
            use windows::Win32::UI::WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW,
                GetMessageW, GetWindowLongPtrW, RegisterClassW,
                SetWindowLongPtrW, CW_USEDEFAULT, GWLP_USERDATA, MSG, WNDCLASSW,
            };
            use windows::core::PCWSTR;

            let instance = GetModuleHandleW(None).unwrap();
            let class_name = windows::core::HSTRING::from("ParrotClipboardWatcher");
            let class_pcwstr = PCWSTR(class_name.as_ptr());

            unsafe extern "system" fn wnd_proc(
                hwnd: HWND,
                msg: u32,
                wparam: WPARAM,
                lparam: LPARAM,
            ) -> LRESULT {
                if msg == WM_CLIPBOARDUPDATE {
                    unsafe {
                        let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut MonitorState;
                        if let Some(s) = ptr.as_mut() {
                            handle_clipboard_change(&mut s.clipboard, &mut s.last_text, &mut s.last_image_hash, &s.app);
                        }
                    }
                    return LRESULT(0);
                }
                unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
            }

            let wc = WNDCLASSW {
                lpfnWndProc: Some(wnd_proc),
                hInstance: instance.into(),
                lpszClassName: class_pcwstr,
                ..Default::default()
            };

            if RegisterClassW(&wc as *const WNDCLASSW) == 0 {
                let _ = Box::from_raw(state_ptr);
                return;
            }

            let hwnd = match CreateWindowExW(
                Default::default(),
                class_pcwstr,
                PCWSTR::null(),
                Default::default(),
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                CW_USEDEFAULT,
                None,
                None,
                instance,
                None,
            ) {
                Ok(h) => h,
                Err(_) => {
                    let _ = Box::from_raw(state_ptr);
                    return;
                }
            };

            SetWindowLongPtrW(hwnd, GWLP_USERDATA, state_ptr as isize);

            if AddClipboardFormatListener(hwnd).is_err() {
                let _ = Box::from_raw(state_ptr);
                let _ = DestroyWindow(hwnd);
                return;
            }

            let mut msg = MSG::default();
            loop {
                let result = GetMessageW(&mut msg, None, 0, 0);
                if result == BOOL(0) {
                    break;
                }
                let _ = DispatchMessageW(&msg);
            }

            use windows::Win32::System::DataExchange::RemoveClipboardFormatListener;
            let _ = RemoveClipboardFormatListener(hwnd);
            let _ = DestroyWindow(hwnd);
            let _ = Box::from_raw(state_ptr);
        }
    });
}

#[cfg(not(target_os = "windows"))]
pub fn start_clipboard_monitoring(app: AppHandle) {
    thread::spawn(move || {
        let mut clipboard = match arboard::Clipboard::new() {
            Ok(c) => c,
            Err(_) => return,
        };

        let mut last_text: Option<String> = None;
        let mut last_image_hash: Option<String> = None;

        loop {
            thread::sleep(std::time::Duration::from_millis(300));
            handle_clipboard_change(&mut clipboard, &mut last_text, &mut last_image_hash, &app);
        }
    });
}

fn handle_clipboard_change(
    clipboard: &mut arboard::Clipboard,
    last_text: &mut Option<String>,
    last_image_hash: &mut Option<String>,
    app: &AppHandle,
) {
    let mut captured: Option<HistoryEntry> = None;

    if let Ok(img) = clipboard.get_image() {
        let hash = hash_bytes(&img.bytes);
        let is_new = Some(&hash) != last_image_hash.as_ref();
        if is_new && !img.bytes.is_empty() {
            *last_image_hash = Some(hash.clone());
            *last_text = None;
            let source_app = get_foreground_window_title();
            let entry_id = uuid::Uuid::new_v4().to_string();

            let img_path = save_image_to_disk(
                app, &entry_id, &img.bytes, img.width as u32, img.height as u32,
            ).ok();

            captured = Some(HistoryEntry {
                id: entry_id,
                text: String::new(),
                source_app,
                captured_at: chrono::Utc::now().to_rfc3339(),
                image_path: img_path,
                image_width: Some(img.width as u32),
                image_height: Some(img.height as u32),
                pinned: false,
                content_hash: Some(hash),
            });
        }
    }

    if captured.is_none() {
        if let Ok(text) = clipboard.get_text() {
            let trimmed = text.trim().to_string();
            if !trimmed.is_empty() {
                let is_new = Some(&trimmed) != last_text.as_ref();
                if is_new {
                    *last_text = Some(trimmed.clone());
                    *last_image_hash = None;
                    let source_app = get_foreground_window_title();

                    captured = Some(HistoryEntry {
                        id: uuid::Uuid::new_v4().to_string(),
                        text: trimmed,
                        source_app,
                        captured_at: chrono::Utc::now().to_rfc3339(),
                        image_path: None,
                        image_width: None,
                        image_height: None,
                        pinned: false,
                        content_hash: None,
                    });
                }
            }
        }
    }

    if let Some(entry) = &captured {
        if let Some(state) = app.try_state::<Mutex<HistoryState>>() {
            if let Ok(mut state) = state.lock() {
                // Deduplicate: if matching text or image hash already exists, bump it to top
                let existing_idx = if entry.is_image() {
                    entry.content_hash.as_deref().and_then(|h| {
                        state.entries.iter().position(|e| e.content_hash.as_deref() == Some(h))
                    })
                } else {
                    state.entries.iter().position(|e| !e.is_image() && e.text == entry.text)
                };

                if let Some(idx) = existing_idx {
                    let mut existing = state.entries.remove(idx);
                    existing.captured_at = entry.captured_at.clone();
                    if entry.source_app.is_some() {
                        existing.source_app = entry.source_app.clone();
                    }
                    // If it was a duplicate image, remove the newly saved duplicate PNG
                    if let Some(new_img) = &entry.image_path {
                        if existing.image_path.as_deref() != Some(new_img.as_str()) {
                            crate::storage::delete_image_file(app, new_img);
                        }
                    }
                    state.entries.insert(0, existing);
                } else {
                    state.entries.insert(0, entry.clone());
                }

                // Sort pinned entries first while keeping recency order within each group
                state.entries.sort_by(|a, b| b.pinned.cmp(&a.pinned));

                // Pin-safe eviction when exceeding MAX_ENTRIES
                if state.entries.len() > MAX_ENTRIES {
                    let mut removed = Vec::new();
                    while state.entries.len() > MAX_ENTRIES {
                        if let Some(pos) = state.entries.iter().rposition(|e| !e.pinned) {
                            removed.push(state.entries.remove(pos));
                        } else {
                            break;
                        }
                    }
                    for r in removed {
                        if let Some(p) = &r.image_path {
                            crate::storage::delete_image_file(app, p);
                        }
                    }
                }
                state.dirty = true;
            }
        }
        let _ = app.emit("history-updated", ());
        let app_clone = app.clone();
        thread::spawn(move || flush_history(&app_clone));
    }
}

pub fn flush_history(app: &AppHandle) {
    let snapshot = if let Some(state) = app.try_state::<Mutex<HistoryState>>() {
        if let Ok(mut state) = state.lock() {
            if state.dirty {
                state.dirty = false;
                Some(state.entries.clone())
            } else {
                None
            }
        } else {
            None
        }
    } else {
        None
    };

    if let Some(entries) = snapshot {
        let _ = save_history(app, &entries);
    }
}

fn hash_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let result = hasher.finalize();
    format!("{:x}", result)
}

#[cfg(target_os = "windows")]
fn get_foreground_window_title() -> Option<String> {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW, GetWindowTextLengthW};

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_invalid() {
            return None;
        }
        let len = GetWindowTextLengthW(hwnd);
        if len == 0 {
            return None;
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let actual = GetWindowTextW(hwnd, &mut buf);
        if actual > 0 {
            let title = String::from_utf16_lossy(&buf[..actual as usize]);
            if title.is_empty() {
                return None;
            }
            return Some(title);
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn get_foreground_window_title() -> Option<String> {
    use objc2_app_kit::NSWorkspace;

    unsafe {
        let workspace = NSWorkspace::sharedApplication();
        let app = workspace.frontmostApplication()?;
        app.localizedName().map(|s| s.to_string())
    }
}

#[cfg(target_os = "linux")]
fn get_foreground_window_title() -> Option<String> {
    None
}
