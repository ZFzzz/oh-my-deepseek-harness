use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex, RwLock,
};
use std::time::Instant;

use ignore::{WalkBuilder, WalkState};
use napi::bindgen_prelude::*;
use napi_derive::napi;
use nucleo_matcher::{
    pattern::{AtomKind, CaseMatching, Normalization, Pattern},
    Config, Matcher, Utf32Str,
};
use serde::Deserialize;

#[derive(Clone)]
struct IndexedEntry {
    path: String,
    kind: &'static str, // "file" | "directory"
    is_hidden: bool,
}

#[napi(object)]
pub struct NativeScanStats {
    pub count: u32,
    pub elapsed_ms: f64,
}

#[napi(object)]
pub struct NativeSearchHit {
    pub path: String,
    pub kind: String,
    pub score: u32,
}

#[napi(object)]
pub struct NativeZstdFrameEntry {
    pub byte_offset: f64,
    pub byte_len: u32,
    pub first_seq: u32,
    pub event_count: u32,
    pub append_message_count: u32,
    pub turn_start_count: u32,
    pub last_turn_start_seq: i32,
}

#[napi(object)]
pub struct NativeZstdSessionScan {
    pub header_json: String,
    pub total_events: u32,
    pub has_open_turn: bool,
    pub frames: Vec<NativeZstdFrameEntry>,
}

struct LocalFlusher {
    local: Vec<IndexedEntry>,
    collected: Arc<Mutex<Vec<IndexedEntry>>>,
    max_entries: usize,
}

impl LocalFlusher {
    fn flush(&mut self) {
        if self.local.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.collected.lock() {
            let rem = self.max_entries.saturating_sub(guard.len());
            if rem > 0 {
                let take = self.local.len().min(rem);
                guard.extend(self.local.drain(..take));
            }
            self.local.clear();
        }
    }
}

impl Drop for LocalFlusher {
    fn drop(&mut self) {
        self.flush();
    }
}

/// Fast ASCII case-insensitive subsequence prefilter: every fuzzy match for an
/// ASCII query must contain all query bytes in order. Skips ~95% of non-matching
/// paths before allocating UTF-32 slices for `nucleo-matcher`.
#[inline]
fn is_ascii_subsequence_icase(haystack: &[u8], needle_lower: &[u8]) -> bool {
    let mut j = 0;
    let n_len = needle_lower.len();
    for &b in haystack {
        if b.to_ascii_lowercase() == needle_lower[j] {
            j += 1;
            if j == n_len {
                return true;
            }
        }
    }
    false
}

fn has_hidden_segment(rel_path: &str) -> bool {
    rel_path.split('/').any(|seg| seg.starts_with('.'))
}

/// High-throughput workspace file index backed by ripgrep's parallel `ignore` walker
/// and Helix/Zed's `nucleo-matcher`. Holds all entries in Rust memory so only the
/// top-K hits ever cross the N-API boundary.
#[napi]
pub struct WorkspaceIndex {
    root: PathBuf,
    excluded: Arc<HashSet<String>>,
    max_entries: usize,
    entries: Arc<RwLock<Vec<IndexedEntry>>>,
}

#[napi]
impl WorkspaceIndex {
    #[napi(constructor)]
    pub fn new(root: String, excluded_dirs: Vec<String>, max_entries: u32) -> Self {
        let excluded: HashSet<String> = excluded_dirs.into_iter().collect();
        Self {
            root: PathBuf::from(root),
            excluded: Arc::new(excluded),
            max_entries: (max_entries as usize).max(1),
            entries: Arc::new(RwLock::new(Vec::new())),
        }
    }

    #[napi]
    pub fn count(&self) -> u32 {
        self.entries.read().map(|guard| guard.len() as u32).unwrap_or(0)
    }

    /// Perform a multi-threaded parallel directory walk off the Node event loop
    /// and atomically swap the in-memory index upon completion.
    #[napi]
    pub async fn scan(&self) -> Result<NativeScanStats> {
        let root = self.root.clone();
        let excluded = self.excluded.clone();
        let max_entries = self.max_entries;
        let entries_store = self.entries.clone();

        napi::tokio::task::spawn_blocking(move || {
            let started = Instant::now();
            // Verify root readability explicitly (matching JS `readWorkspaceRoot`),
            // and collect sorted root entries first so tiny `max_entries` caps remain
            // deterministic like BFS.
            let root_iter = fs::read_dir(&root).map_err(|err| {
                Error::from_reason(format!(
                    "workspace root is not readable ({}): {err}",
                    root.display()
                ))
            })?;

            let mut root_entries: Vec<(String, &'static str, PathBuf)> = Vec::new();
            for item in root_iter {
                let Ok(entry) = item else { continue };
                let Ok(ft) = entry.file_type() else { continue };
                if ft.is_symlink() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().into_owned();
                if ft.is_dir() {
                    if excluded.contains(&name) {
                        continue;
                    }
                    root_entries.push((name, "directory", entry.path()));
                } else if ft.is_file() {
                    root_entries.push((name, "file", entry.path()));
                }
            }
            root_entries.sort_unstable_by(|a, b| a.0.cmp(&b.0));

            let mut initial: Vec<IndexedEntry> = Vec::with_capacity(max_entries.min(16_384));
            let mut subdirs: Vec<PathBuf> = Vec::new();
            for (name, kind, abs_path) in root_entries {
                if initial.len() >= max_entries {
                    break;
                }
                let is_hidden = name.starts_with('.');
                initial.push(IndexedEntry {
                    path: name,
                    kind,
                    is_hidden,
                });
                if kind == "directory" {
                    subdirs.push(abs_path);
                }
            }

            let initial_len = initial.len();
            let collected: Arc<Mutex<Vec<IndexedEntry>>> = Arc::new(Mutex::new(initial));
            let counter = Arc::new(AtomicUsize::new(initial_len));

            if initial_len < max_entries && !subdirs.is_empty() {
                let mut builder = WalkBuilder::new(&subdirs[0]);
                for dir in &subdirs[1..] {
                    builder.add(dir);
                }
                builder
                    .hidden(false)
                    .git_ignore(false)
                    .git_global(false)
                    .git_exclude(false)
                    .ignore(false)
                    .parents(false)
                    .follow_links(false)
                    .filter_entry({
                        let excluded = excluded.clone();
                        move |entry| {
                            let is_dir = entry.file_type().map(|ft| ft.is_dir()).unwrap_or(false);
                            if is_dir {
                                if let Some(name) = entry.file_name().to_str() {
                                    if excluded.contains(name) {
                                        return false;
                                    }
                                }
                            }
                            true
                        }
                    });

                builder.build_parallel().run(|| {
                    let mut flusher = LocalFlusher {
                        local: Vec::with_capacity(256),
                        collected: collected.clone(),
                        max_entries,
                    };
                    let counter = counter.clone();
                    let root = root.clone();

                    Box::new(move |result| {
                        if counter.load(Ordering::Relaxed) >= max_entries {
                            flusher.flush();
                            return WalkState::Quit;
                        }
                        let entry = match result {
                            Ok(e) => e,
                            Err(_) => return WalkState::Continue,
                        };
                        // Depth 0 is each root-level subdir already added in `initial`.
                        if entry.depth() == 0 {
                            return WalkState::Continue;
                        }
                        let ft = match entry.file_type() {
                            Some(ft) => ft,
                            None => return WalkState::Continue,
                        };
                        if ft.is_symlink() {
                            return WalkState::Continue;
                        }
                        let kind = if ft.is_dir() {
                            "directory"
                        } else if ft.is_file() {
                            "file"
                        } else {
                            return WalkState::Continue;
                        };
                        let rel = match entry.path().strip_prefix(&root) {
                            Ok(p) => p,
                            Err(_) => return WalkState::Continue,
                        };
                        let rel_str = rel.to_string_lossy().replace('\\', "/");
                        if rel_str.is_empty() {
                            return WalkState::Continue;
                        }
                        let prev = counter.fetch_add(1, Ordering::Relaxed);
                        if prev >= max_entries {
                            flusher.flush();
                            return WalkState::Quit;
                        }
                        let is_hidden = has_hidden_segment(&rel_str);
                        flusher.local.push(IndexedEntry {
                            path: rel_str,
                            kind,
                            is_hidden,
                        });
                        if flusher.local.len() >= 256 {
                            flusher.flush();
                        }
                        WalkState::Continue
                    })
                });
            }

            let mut final_entries = match Arc::try_unwrap(collected) {
                Ok(mutex) => mutex.into_inner().unwrap_or_default(),
                Err(arc) => arc.lock().map(|g| g.clone()).unwrap_or_default(),
            };
            final_entries.truncate(max_entries);
            final_entries.sort_unstable_by(|a, b| a.path.cmp(&b.path));
            let count = final_entries.len() as u32;

            if let Ok(mut guard) = entries_store.write() {
                *guard = final_entries;
            }
            Ok(NativeScanStats {
                count,
                elapsed_ms: started.elapsed().as_secs_f64() * 1000.0,
            })
        })
        .await
        .map_err(|err| Error::from_reason(format!("workspace scan task failed: {err}")))?
    }

    /// Fuzzy-rank indexed paths in Rust and return only the top `limit` hits.
    #[napi]
    pub fn search(&self, query: String, limit: u32) -> Vec<NativeSearchHit> {
        let limit = (limit as usize).max(1);
        let trimmed = query.trim();
        let show_hidden = trimmed.starts_with('.') || trimmed.contains("/.");

        let guard = match self.entries.read() {
            Ok(g) => g,
            Err(_) => return Vec::new(),
        };
        if guard.is_empty() {
            return Vec::new();
        }
        if trimmed.is_empty() {
            return guard
                .iter()
                .filter(|entry| show_hidden || !entry.is_hidden)
                .take(limit)
                .map(|entry| NativeSearchHit {
                    path: entry.path.clone(),
                    kind: entry.kind.to_string(),
                    score: 0,
                })
                .collect();
        }

        let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
        let pattern = Pattern::new(
            trimmed,
            CaseMatching::Ignore,
            Normalization::Smart,
            AtomKind::Fuzzy,
        );
        let lower_query = trimmed.to_lowercase();
        let ascii_needle = if lower_query.is_ascii() {
            Some(lower_query.as_bytes())
        } else {
            None
        };
        let mut buf: Vec<char> = Vec::with_capacity(256);

        let mut scored: Vec<(u32, usize)> = Vec::new();
        for (idx, entry) in guard.iter().enumerate() {
            if !show_hidden && entry.is_hidden {
                continue;
            }
            if let Some(needle) = ascii_needle {
                if !is_ascii_subsequence_icase(entry.path.as_bytes(), needle) {
                    continue;
                }
            }
            buf.clear();
            let hay = Utf32Str::new(&entry.path, &mut buf);
            if let Some(mut score) = pattern.score(hay, &mut matcher) {
                // Boost exact basename prefix/match so direct filenames float to the top.
                let basename = entry.path.rsplit('/').next().unwrap_or(&entry.path);
                let lower_base = basename.to_lowercase();
                if lower_base == lower_query {
                    score = score.saturating_add(4_000);
                } else if lower_base.starts_with(&lower_query) {
                    score = score.saturating_add(1_500);
                } else if lower_base.contains(&lower_query) {
                    score = score.saturating_add(500);
                }
                if entry.kind == "directory" {
                    score = score.saturating_add(25);
                }
                scored.push((score, idx));
            }
        }

        scored.sort_unstable_by(|a, b| {
            let ea = &guard[a.1];
            let eb = &guard[b.1];
            b.0.cmp(&a.0)
                .then_with(|| {
                    let ka = if ea.kind == "directory" { 0u8 } else { 1u8 };
                    let kb = if eb.kind == "directory" { 0u8 } else { 1u8 };
                    ka.cmp(&kb)
                })
                .then_with(|| ea.path.len().cmp(&eb.path.len()))
                .then_with(|| ea.path.cmp(&eb.path))
        });

        scored
            .into_iter()
            .take(limit)
            .map(|(score, idx)| {
                let entry = &guard[idx];
                NativeSearchHit {
                    path: entry.path.clone(),
                    kind: entry.kind.to_string(),
                    score,
                }
            })
            .collect()
    }
}

// ── Concatenated Zstandard Session Frame Scanner ───────────────────────────

const ZSTD_MAGIC: u32 = 0xFD2F_B528;

#[derive(Deserialize)]
struct MinimalEventRow<'a> {
    seq: u32,
    #[serde(rename = "type")]
    event_type: &'a str,
    #[serde(rename = "surfaceOp")]
    surface_op: Option<&'a str>,
}

fn scan_zstd_frames(bytes: &[u8]) -> std::result::Result<(Vec<(usize, usize)>, bool), String> {
    let mut frames = Vec::new();
    let mut offset = 0usize;
    let len = bytes.len();

    while offset < len {
        let start = offset;
        if len - offset < 4 {
            return Ok((frames, true));
        }
        let magic = u32::from_le_bytes([
            bytes[offset],
            bytes[offset + 1],
            bytes[offset + 2],
            bytes[offset + 3],
        ]);
        if magic != ZSTD_MAGIC {
            return Err(format!("invalid zstd magic at byte {offset}"));
        }
        offset += 4;
        if offset == len {
            return Ok((frames, true));
        }
        let desc = bytes[offset];
        offset += 1;
        if (desc & 0x18) != 0 {
            return Err(format!("reserved zstd frame-header bit at byte {}", offset - 1));
        }
        let content_size_flag = desc >> 6;
        let single_segment = (desc & 0x20) != 0;
        let checksum = (desc & 0x04) != 0;
        let dict_flag = desc & 0x03;
        let dict_bytes = if dict_flag == 3 { 4 } else { dict_flag as usize };
        let content_size_bytes = if content_size_flag == 0 {
            if single_segment { 1 } else { 0 }
        } else {
            1usize << content_size_flag
        };
        let header_rem = (if single_segment { 0 } else { 1 }) + dict_bytes + content_size_bytes;
        if len - offset < header_rem {
            return Ok((frames, true));
        }
        offset += header_rem;

        loop {
            if len - offset < 3 {
                return Ok((frames, true));
            }
            let b0 = bytes[offset] as u32;
            let b1 = bytes[offset + 1] as u32;
            let b2 = bytes[offset + 2] as u32;
            let block_header = b0 | (b1 << 8) | (b2 << 16);
            offset += 3;
            let last_block = (block_header & 1) != 0;
            let block_type = (block_header >> 1) & 0x03;
            let block_size = (block_header >> 3) as usize;
            if block_type == 0x03 {
                return Err(format!("reserved zstd block type at byte {}", offset - 3));
            }
            let payload = if block_type == 0x01 { 1 } else { block_size };
            if len - offset < payload {
                return Ok((frames, true));
            }
            offset += payload;
            if last_block {
                break;
            }
        }

        if checksum {
            if len - offset < 4 {
                return Ok((frames, true));
            }
            offset += 4;
        }
        frames.push((start, offset));
    }

    Ok((frames, false))
}

fn decompress_single_frame(frame_bytes: &[u8]) -> std::result::Result<Vec<u8>, String> {
    let mut decoder = zstd::stream::read::Decoder::new(frame_bytes)
        .map_err(|e| format!("zstd init failed: {e}"))?;
    let mut out = Vec::new();
    decoder
        .read_to_end(&mut out)
        .map_err(|e| format!("zstd decompress failed: {e}"))?;
    Ok(out)
}

/// Off-main-thread Rust scanner for concatenated Zstandard JSONL session logs.
/// Decompresses frames and summarizes seq/message/turn metadata in Rust without
/// allocating JS event objects across N-API. Returns `null` on torn/corrupt files
/// so the caller seamlessly falls back to the full validated TS decoder.
#[napi]
pub async fn scan_zstd_session_frames(file_path: String) -> Result<Option<NativeZstdSessionScan>> {
    napi::tokio::task::spawn_blocking(move || {
        let bytes = match fs::read(&file_path) {
            Ok(b) => b,
            Err(_) => return Ok(None),
        };
        let (frame_ranges, torn) = match scan_zstd_frames(&bytes) {
            Ok(res) => res,
            Err(_) => return Ok(None),
        };
        if frame_ranges.is_empty() || torn {
            return Ok(None);
        }

        let (h_start, h_end) = frame_ranges[0];
        let header_plain = match decompress_single_frame(&bytes[h_start..h_end]) {
            Ok(p) => p,
            Err(_) => return Ok(None),
        };
        let header_str = match std::str::from_utf8(&header_plain) {
            Ok(s) => s.trim_end_matches('\n'),
            Err(_) => return Ok(None),
        };
        if header_str.is_empty() || header_str.contains('\n') {
            return Ok(None);
        }
        let header_json = header_str.to_string();

        let mut entries: Vec<NativeZstdFrameEntry> = Vec::with_capacity(frame_ranges.len().saturating_sub(1));
        let mut total_events: u32 = 0;
        let mut has_open_turn = false;

        for &(start, end) in frame_ranges.iter().skip(1) {
            let plaintext = match decompress_single_frame(&bytes[start..end]) {
                Ok(p) => p,
                Err(_) => return Ok(None),
            };
            let text = match std::str::from_utf8(&plaintext) {
                Ok(s) => s,
                Err(_) => return Ok(None),
            };
            if !text.ends_with('\n') {
                return Ok(None);
            }
            let first_seq = total_events;
            let mut event_count: u32 = 0;
            let mut append_message_count: u32 = 0;
            let mut turn_start_count: u32 = 0;
            let mut last_turn_start_seq: i32 = -1;

            for line in text.split('\n') {
                if line.is_empty() {
                    continue;
                }
                let row: MinimalEventRow<'_> = match serde_json::from_str(line) {
                    Ok(r) => r,
                    Err(_) => return Ok(None),
                };
                if row.seq != total_events {
                    return Ok(None);
                }
                match row.event_type {
                    "turn/start" => {
                        turn_start_count += 1;
                        last_turn_start_seq = total_events as i32;
                        has_open_turn = true;
                    }
                    "turn/end" => {
                        has_open_turn = false;
                    }
                    "user/message" | "assistant/message" => {
                        if row.surface_op == Some("append") {
                            append_message_count += 1;
                        }
                    }
                    _ => {}
                }
                event_count += 1;
                total_events += 1;
            }

            entries.push(NativeZstdFrameEntry {
                byte_offset: start as f64,
                byte_len: (end - start) as u32,
                first_seq,
                event_count,
                append_message_count,
                turn_start_count,
                last_turn_start_seq,
            });
        }

        Ok(Some(NativeZstdSessionScan {
            header_json,
            total_events,
            has_open_turn,
            frames: entries,
        }))
    })
    .await
    .map_err(|err| Error::from_reason(format!("zstd scan task failed: {err}")))?
}
