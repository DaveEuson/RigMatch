// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
use serde::{Deserialize, Serialize};
use sysinfo::System;
use tauri::ipc::Channel;

mod data_dir;
mod instance;

#[derive(Serialize, Deserialize, Clone)]
pub struct OllamaModel {
    pub name: String,
    pub size: u64,
    pub modified_at: String,
    /// The weights' digest, which is how the window tells `x:latest` that is
    /// only another name for `x:3b` from a different model under the same base.
    #[serde(default)]
    pub digest: String,
}

#[derive(Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
    /// Attachments, base64 without the data-URL prefix.
    ///
    /// Ollama takes both pictures and recordings in this one field — it is not
    /// only images despite the name, and a model that reports the `audio`
    /// capability transcribes a WAV sent this way. Skipped when empty so an
    /// ordinary text turn sends exactly what it always did.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<String>,
}

fn validate_localhost(base_url: &str) -> Result<(), String> {
    let parsed = url::Url::parse(base_url)
        .map_err(|_| format!("Invalid Ollama URL: {base_url}"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Ollama URL must use http(s)".to_string());
    }
    let host = parsed.host_str().unwrap_or("");
    if !matches!(host, "localhost" | "127.0.0.1" | "::1") {
        return Err("Ollama URL must point to localhost".to_string());
    }
    Ok(())
}

fn validate_model_name(model: &str) -> Result<(), String> {
    let trimmed = model.trim();
    if trimmed.is_empty() || trimmed.len() > 200 {
        return Err("Invalid model name".to_string());
    }
    if trimmed.contains("..") || trimmed.contains("//") || trimmed.contains('\\') {
        return Err("Invalid model name".to_string());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Invalid model name".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/' | ':'))
    {
        return Err("Invalid model name".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn get_ollama_version(base_url: String) -> Option<String> {
    validate_localhost(&base_url).ok()?;
    let url = format!("{}/api/version", base_url.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .build()
        .ok()?;
    let json: serde_json::Value = client.get(&url).send().await.ok()?.json().await.ok()?;
    json["version"].as_str().map(|s| s.to_string())
}

#[tauri::command]
async fn list_ollama_models(base_url: String) -> Result<Vec<OllamaModel>, String> {
    validate_localhost(&base_url)?;
    let url = format!("{}/api/tags", base_url.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client.get(&url).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("Ollama returned {}", res.status()));
    }
    let json: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    let models = json["models"].as_array().cloned().unwrap_or_default();
    Ok(models
        .into_iter()
        .filter_map(|m| {
            Some(OllamaModel {
                name: m["name"].as_str()?.to_string(),
                size: m["size"].as_u64().unwrap_or(0),
                modified_at: m["modified_at"].as_str().unwrap_or("").to_string(),
                digest: m["digest"].as_str().unwrap_or("").to_string(),
            })
        })
        .collect())
}

/// What a model says about its own memory, straight out of `/api/show`.
///
/// The architecture prefixes these keys with its own name (`llama.block_count`,
/// `qwen2.attention.head_count_kv`, and so on), so they are matched on suffix
/// rather than by building the key from a hardcoded family name.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModelContextInfo {
    pub max_context: u64,
    pub block_count: u64,
    pub head_count_kv: u64,
    pub key_length: u64,
    pub value_length: u64,
    /// None for a model that answers straight away.
    pub thinking: Option<ThinkingInfo>,
}

/// How a model that thinks before it answers can be told to.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ThinkingInfo {
    /// What Ollama does when `think` is not sent.
    pub on_by_default: bool,
    /// False for models like gpt-oss: asked not to think, they think less.
    pub can_stop: bool,
}

/// Read an `/api/show` body for whether the model thinks.
///
/// Newer versions of Ollama list the values `think` can take. Older ones only
/// name the capability, and there it is on until it is turned off.
fn parse_thinking(json: &serde_json::Value) -> Option<ThinkingInfo> {
    let Some(values) = json["thinking"]["values"].as_array() else {
        let named = json["capabilities"].as_array()?.iter().any(|c| c == "thinking");
        return named.then_some(ThinkingInfo { on_by_default: true, can_stop: true });
    };
    // `[false]` is a model that cannot think.
    if values.iter().all(|value| value == false) {
        return None;
    }
    Some(ThinkingInfo {
        on_by_default: json["thinking"]["default"] != false,
        can_stop: values.iter().any(|value| value == false),
    })
}

/// Look up `<arch>.<field>` without knowing the architecture name.
///
/// Multimodal models carry nested sub-architectures alongside the top-level
/// one — deepseek-ocr publishes `deepseekocr.block_count` *and*
/// `deepseekocr.sam.block_count` and `deepseekocr.vision.block_count`. The text
/// model is always the shallowest key, so depth breaks the tie rather than
/// whichever happened to come first in map order.
///
/// A key that exists with a null value counts as absent: granite4 publishes
/// `head_count_kv` as null, and the caller needs that to fall through to its
/// alternative rather than reading it as zero.
fn find_suffixed(info: &serde_json::Map<String, serde_json::Value>, suffix: &str) -> Option<u64> {
    info.iter()
        .filter(|(k, _)| k.ends_with(suffix))
        .filter_map(|(k, v)| v.as_u64().map(|n| (k.matches('.').count(), n)))
        .min_by_key(|(depth, _)| *depth)
        .map(|(_, n)| n)
}

/// Pull the memory-shaping fields out of an `/api/show` body.
///
/// Split from the request so it can be tested against real payloads — the
/// fallbacks below exist because of specific models, not hypotheticals.
fn parse_context_info(json: &serde_json::Value) -> Option<ModelContextInfo> {
    let info = json["model_info"].as_object()?;
    let max_context = find_suffixed(info, ".context_length")?;
    let block_count = find_suffixed(info, ".block_count").unwrap_or(0);

    // Without grouped-query attention there is no head_count_kv (or it is
    // null, as on granite4) and every attention head carries its own KV.
    let head_count_kv = find_suffixed(info, ".attention.head_count_kv")
        .or_else(|| find_suffixed(info, ".attention.head_count"))
        .unwrap_or(0);

    // Some architectures omit the explicit per-head widths; they can be derived
    // from the embedding width divided across the attention heads.
    let derived_head_dim = || {
        let embedding = find_suffixed(info, ".embedding_length")?;
        let heads = find_suffixed(info, ".attention.head_count")?;
        embedding.checked_div(heads)
    };
    let key_length = find_suffixed(info, ".attention.key_length")
        .or_else(derived_head_dim)
        .unwrap_or(0);
    let value_length = find_suffixed(info, ".attention.value_length")
        .or_else(derived_head_dim)
        .unwrap_or(0);

    Some(ModelContextInfo {
        max_context,
        block_count,
        head_count_kv,
        key_length,
        value_length,
        thinking: parse_thinking(json),
    })
}

#[tauri::command]
async fn get_model_context_info(
    base_url: String,
    model: String,
) -> Result<Option<ModelContextInfo>, String> {
    validate_localhost(&base_url)?;
    validate_model_name(&model)?;
    let url = format!("{}/api/show", base_url.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .post(&url)
        .json(&serde_json::json!({ "name": model }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Ok(None);
    }
    let json: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    Ok(parse_context_info(&json))
}

/// Streamed output. The final message carries Ollama's own `prompt_eval_count`,
/// which is the only exact measure of how much of the conversation the model
/// actually saw — the app previously had no way to know it had been truncated.
///
/// `rename_all` renames only the variant tags; `rename_all_fields` is what makes
/// `prompt_tokens` arrive as the `promptTokens` the window reads. Without it the
/// counts came through as undefined and the memory meter read "NaN".
#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum StreamEvent {
    Token { value: String },
    /// The model is thinking: working in words the answer does not include.
    Thinking,
    /// `eval_nanos` is the time spent writing `eval_tokens`, thinking included
    /// and reading the prompt not, which is what makes it the reply's speed.
    Done { prompt_tokens: u64, eval_tokens: u64, eval_nanos: u64 },
}

/// Generations that can still be stopped, by the id the caller gave them.
///
/// Aborting used to be a front-end fiction: the AbortController stopped tokens
/// being *delivered*, but nothing told the backend, so this loop read the
/// response to the end and Ollama kept generating — occupying the GPU for a
/// reply nobody would ever see, and doing it again if the user sent something
/// else in the meantime.
#[derive(Default)]
struct ActiveStreams(std::sync::Mutex<std::collections::HashMap<String, std::sync::Arc<tokio::sync::Notify>>>);

#[tauri::command]
fn cancel_chat(state: tauri::State<ActiveStreams>, stream_id: String) {
    if let Ok(streams) = state.0.lock() {
        if let Some(notify) = streams.get(&stream_id) {
            // notify_one, not notify_waiters: a cancel that arrives before the
            // loop starts waiting must still be seen rather than dropped.
            notify.notify_one();
        }
    }
}

#[tauri::command]
async fn stream_chat(
    base_url: String,
    model: String,
    messages: Vec<ChatMessage>,
    num_ctx: Option<u64>,
    think: Option<bool>,
    stream_id: String,
    state: tauri::State<'_, ActiveStreams>,
    on_token: Channel<StreamEvent>,
) -> Result<(), String> {
    validate_model_name(&model)?;
    let cancel = std::sync::Arc::new(tokio::sync::Notify::new());
    if let Ok(mut streams) = state.0.lock() {
        streams.insert(stream_id.clone(), cancel.clone());
    }
    let result = run_stream(base_url, chat_body(&model, &messages, num_ctx, think), on_token, &cancel).await;
    // Deregister on every path, including the error ones, so the map does not
    // grow for the life of the process.
    if let Ok(mut streams) = state.0.lock() {
        streams.remove(&stream_id);
    }
    result
}

/// The `/api/chat` request for one reply.
fn chat_body(model: &str, messages: &[ChatMessage], num_ctx: Option<u64>, think: Option<bool>) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": model,
        "messages": messages,
        "stream": true,
    });
    // Without this Ollama uses its own default of 4096 regardless of what the
    // model supports, and drops the middle of any longer conversation silently.
    if let Some(ctx) = num_ctx {
        body["options"] = serde_json::json!({ "num_ctx": ctx });
    }
    // Left out unless it was chosen, so a model keeps Ollama's default for it.
    if let Some(think) = think {
        body["think"] = serde_json::json!(think);
    }
    // Thinking off when a recording is attached, whatever was chosen. Writing
    // down what was said needs no reasoning, and Gemma 4 otherwise spends its
    // whole budget on hidden thought and answers with nothing at all — measured
    // at 1802 characters of reasoning and an empty reply.
    if messages.iter().any(|m| !m.images.is_empty()) {
        body["think"] = serde_json::json!(false);
    }
    body
}

async fn run_stream(
    base_url: String,
    body: serde_json::Value,
    on_token: Channel<StreamEvent>,
    cancel: &tokio::sync::Notify,
) -> Result<(), String> {
    validate_localhost(&base_url)?;
    let url = format!("{}/api/chat", base_url.trim_end_matches('/'));
    let client = reqwest::Client::new();
    // Selected against cancellation as well: loading a large model into VRAM
    // can take many seconds, and Stop has to work during that too.
    let mut res = tokio::select! {
        biased;
        _ = cancel.notified() => return Ok(()),
        sent = client.post(&url).json(&body).send() => sent.map_err(|e| {
            format!("Could not reach Ollama. Is it still running? ({e})")
        })?,
    };
    let status = res.status();
    if !status.is_success() {
        // Ollama says why in the body: a model that is not installed, or one
        // that needs more memory than is free. That is the only explanation the
        // user will get, so it is passed on rather than replaced by the code.
        let text = res.text().await.unwrap_or_default();
        return Err(ollama_error(&text).unwrap_or_else(|| format!("Ollama returned {status}.")));
    }
    let mut buffer = String::new();
    loop {
        // Returning here drops the response, which closes the connection and is
        // what actually makes Ollama stop generating — the point of the whole
        // exercise. Waiting for the next chunk first would mean a stalled or
        // slow generation ignored Stop until it produced something.
        let next = tokio::select! {
            biased;
            _ = cancel.notified() => return Ok(()),
            chunk = res.chunk() => chunk.map_err(|e| {
                format!("Lost the connection to Ollama part-way through the reply ({e}).")
            })?,
        };
        let Some(chunk) = next else { break };
        buffer.push_str(&String::from_utf8_lossy(&chunk));
        let lines: Vec<&str> = buffer.split('\n').collect();
        let remainder = lines.last().cloned().unwrap_or("").to_string();
        for line in lines[..lines.len().saturating_sub(1)].iter() {
            if send_stream_line(line, &on_token)? {
                return Ok(());
            }
        }
        buffer = remainder;
    }
    // The last line may have arrived without its newline.
    if send_stream_line(&buffer, &on_token)? {
        return Ok(());
    }
    // A reply that simply stops is a failure, not a short answer: Ollama ends
    // every reply it finishes with a `done` line.
    Err("Ollama stopped part-way through the reply without saying why.".to_string())
}

/// Ollama's own explanation in an error body or an in-stream error line.
fn ollama_error(text: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(text.trim()).ok()?;
    let error = parsed["error"].as_str()?.trim();
    (!error.is_empty()).then(|| format!("Ollama said: {error}"))
}

/// What one line of Ollama's stream asks to be sent to the window.
///
/// Err when the line is Ollama reporting a failure mid-stream — a model that
/// runs out of memory part-way says so in an `{"error": …}` line, which used to
/// be ignored, so the reply just stopped.
fn stream_line_events(line: &str) -> Result<Vec<StreamEvent>, String> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    if let Some(error) = ollama_error(trimmed) {
        return Err(error);
    }
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        return Ok(Vec::new());
    };
    let mut events = Vec::new();
    if parsed["message"]["thinking"].as_str().is_some_and(|thought| !thought.is_empty()) {
        events.push(StreamEvent::Thinking);
    }
    if let Some(content) = parsed["message"]["content"].as_str() {
        if !content.is_empty() {
            events.push(StreamEvent::Token { value: content.to_string() });
        }
    }
    if parsed["done"].as_bool().unwrap_or(false) {
        events.push(StreamEvent::Done {
            prompt_tokens: parsed["prompt_eval_count"].as_u64().unwrap_or(0),
            eval_tokens: parsed["eval_count"].as_u64().unwrap_or(0),
            eval_nanos: parsed["eval_duration"].as_u64().unwrap_or(0),
        });
    }
    Ok(events)
}

/// Send one line's events; true once the reply is done.
fn send_stream_line(line: &str, on_token: &Channel<StreamEvent>) -> Result<bool, String> {
    for event in stream_line_events(line)? {
        let done = matches!(event, StreamEvent::Done { .. });
        on_token.send(event).map_err(|e| e.to_string())?;
        if done {
            return Ok(true);
        }
    }
    Ok(false)
}

// ── Conversation storage ────────────────────────────────────────────────────
//
// Conversations used to live in localStorage, which is capped somewhere around
// 5 MB. Going over it makes setItem throw, and the write sat unguarded in an
// effect that runs on mount — so a full history tripped the error boundary on
// startup and did it again on every launch, with no way back from inside the
// app. A file in the app data directory has no such ceiling.

/// The folder `RIGMATCH_CHAT_DATA_DIR` named at startup, if it was set. Read
/// once in `run`, so no command can see a different answer than the window did.
struct ChatDataDir(Option<std::path::PathBuf>);

/// Every file Chat writes goes through here, so there is one place that decides
/// which folder it lands in.
fn store_path(app: &tauri::AppHandle, file: &str) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    let chosen = app.state::<ChatDataDir>();
    let dir = data_dir::store_dir(chosen.0.as_deref(), || app.path().app_data_dir().map_err(|e| e.to_string()))?;
    Ok(dir.join(file))
}

fn conversations_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    store_path(app, "conversations.json")
}

/// The previous save of a store, kept by `write_json_file`.
fn previous_path(path: &std::path::Path) -> std::path::PathBuf {
    path.with_extension("json.bak")
}

/// Empty, or only zero bytes and whitespace: what a crash leaves when the
/// rename reached the disk and the data did not.
fn is_blank(text: &str) -> bool {
    text.chars().all(|c| c == '\0' || c.is_whitespace())
}

/// Whether a store starts blank. Its first bytes are enough: a saved store
/// starts with `{`, and a crash leaves zero bytes from the start.
fn starts_blank(path: &std::path::Path) -> bool {
    use std::io::Read;
    let mut head = [0u8; 512];
    match std::fs::File::open(path).and_then(|mut file| file.read(&mut head)) {
        Ok(read) => head[..read].iter().all(|&b| b == 0 || b.is_ascii_whitespace()),
        Err(_) => false,
    }
}

fn read_one(path: &std::path::Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err.to_string()),
    }
}

/// The store, or its previous save when the store is missing or blank.
/// Nothing saved yet is the ordinary first-run case, not a failure.
fn read_json_file(path: &std::path::Path) -> Result<Option<String>, String> {
    match read_one(path)? {
        Some(text) if !is_blank(&text) => Ok(Some(text)),
        current => match read_one(&previous_path(path)) {
            Ok(Some(previous)) if !is_blank(&previous) => Ok(Some(previous)),
            _ => Ok(current),
        },
    }
}

/// Write beside the target, flush it to the disk, and rename it over the
/// target, so a crash or a full disk part-way through leaves a complete file.
/// `rename` replaces an existing destination on every platform Tauri targets,
/// Windows included.
///
/// Without the flush, NTFS could keep the rename and lose the data after a
/// crash or power cut, leaving history as an empty, unreadable file; saves run
/// every few seconds while a reply streams (bug scan 2026-12-15, finding 25).
/// The previous save is moved aside as `.json.bak` first, and reading falls
/// back to it; a blank store is not, so it never replaces a good backup.
/// Moving it aside is best effort: if antivirus or a sync tool holds the old
/// backup, the store is replaced directly, as before.
fn write_json_file(path: &std::path::Path, contents: &str) -> Result<(), String> {
    use std::io::Write;
    let temp = path.with_extension("json.writing");
    {
        let mut file = std::fs::File::create(&temp).map_err(|e| e.to_string())?;
        file.write_all(contents.as_bytes()).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
    }
    if !starts_blank(path) {
        let _ = std::fs::rename(path, previous_path(path));
    }
    std::fs::rename(&temp, path).map_err(|e| e.to_string())?;
    Ok(())
}

/// Copy a store file that could not be read aside, before anything can be
/// written over it, and say where the copy is.
///
/// One copy per store, replaced each time. While the original stays in place it
/// is the same file at every launch; the copy only has to outlive a choice to
/// start fresh.
fn back_up_json_file(path: &std::path::Path) -> Result<std::path::PathBuf, String> {
    let backup = path.with_extension("unreadable.json");
    std::fs::copy(path, &backup).map_err(|e| e.to_string())?;
    Ok(backup)
}

#[tauri::command]
fn read_conversations(app: tauri::AppHandle) -> Result<Option<String>, String> {
    read_json_file(&conversations_path(&app)?)
}

#[tauri::command]
fn back_up_conversations(app: tauri::AppHandle) -> Result<String, String> {
    back_up_json_file(&conversations_path(&app)?).map(|path| path.display().to_string())
}

#[tauri::command]
fn write_conversations(app: tauri::AppHandle, contents: String) -> Result<(), String> {
    write_json_file(&conversations_path(&app)?, &contents)
}

/// Standing memory lives beside the conversations rather than inside them: it
/// belongs to the user, not to any one thread, and keeping it separate means
/// clearing chat history does not silently take it too.
fn memories_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    store_path(app, "memories.json")
}

#[tauri::command]
fn read_memories(app: tauri::AppHandle) -> Result<Option<String>, String> {
    read_json_file(&memories_path(&app)?)
}

#[tauri::command]
fn write_memories(app: tauri::AppHandle, contents: String) -> Result<(), String> {
    write_json_file(&memories_path(&app)?, &contents)
}

#[tauri::command]
fn back_up_memories(app: tauri::AppHandle) -> Result<String, String> {
    back_up_json_file(&memories_path(&app)?).map(|path| path.display().to_string())
}

// ── Video memory ────────────────────────────────────────────────────────────
//
// Context size was chosen against a fixed 2 GiB budget because nothing here
// knew what card was fitted. That is safe on a small card and needlessly
// miserly on a large one: an RTX 4070 holds llama3.2:3b at 32K entirely on the
// GPU (measured at 5.98 GB) while the fixed budget stopped it at 16K.

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VramInfo {
    pub total_bytes: u64,
    /// True when the pool is system RAM shared with the CPU (Apple Silicon).
    /// The whole thing is never safely available, so the caller reserves more.
    pub unified: bool,
}

/// Parse `nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits`.
///
/// Real captured output on this machine, both forms — `nounits` is not honored
/// by every driver version, so the unit-bearing one has to parse too:
///   "12282"
///   "12282 MiB"
fn parse_nvidia_total_mb(output: &str) -> Option<u64> {
    output
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with('#'))
        .and_then(|line| line.split_whitespace().next())
        .and_then(|number| number.trim_end_matches(',').parse::<u64>().ok())
        .filter(|mb| *mb > 0)
}

fn nvidia_total_bytes() -> Option<u64> {
    let mut command = std::process::Command::new("nvidia-smi");
    command.args(["--query-gpu=memory.total", "--format=csv,noheader,nounits"]);
    // Without this the probe flashes a console window on Windows every launch.
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let output = command.output().ok()?;
    if !output.status.success() {
        return None;
    }
    parse_nvidia_total_mb(&String::from_utf8_lossy(&output.stdout)).map(|mb| mb * 1024 * 1024)
}

#[tauri::command]
fn get_vram_info(state: tauri::State<SysInfoState>) -> Option<VramInfo> {
    // Apple Silicon has no separate pool to query — the GPU draws on system
    // RAM, so that is the honest number, flagged so the caller reserves more.
    #[cfg(target_os = "macos")]
    {
        let mut sys = state.0.lock().ok()?;
        sys.refresh_memory();
        return Some(VramInfo { total_bytes: sys.total_memory(), unified: true });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = &state;
        // No NVIDIA card, or no driver tools: the caller keeps its fixed budget
        // rather than guessing at a number it cannot check.
        nvidia_total_bytes().map(|total_bytes| VramInfo { total_bytes, unified: false })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStats {
    pub cpu_percent: f32,
    pub ram_used_gb: f32,
    pub ram_total_gb: f32,
}

struct SysInfoState(std::sync::Mutex<System>);

#[tauri::command]
fn get_system_stats(state: tauri::State<SysInfoState>) -> SystemStats {
    let mut sys = state.0.lock().unwrap();
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    SystemStats {
        cpu_percent: sys.global_cpu_usage(),
        ram_used_gb: sys.used_memory() as f32 / 1_073_741_824.0,
        ram_total_gb: sys.total_memory() as f32 / 1_073_741_824.0,
    }
}

#[tauri::command]
async fn get_ollama_vram(base_url: String) -> Option<f32> {
    validate_localhost(&base_url).ok()?;
    let url = format!("{}/api/ps", base_url.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(2))
        .build()
        .ok()?;
    let json: serde_json::Value = client.get(&url).send().await.ok()?.json().await.ok()?;
    let models = json["models"].as_array()?;
    let total_bytes: u64 = models.iter()
        .filter_map(|m| m["size_vram"].as_u64())
        .sum();
    if total_bytes == 0 { return None; }
    Some(total_bytes as f32 / 1_073_741_824.0)
}

/// Whether Ollama has this model in memory right now, or None when it cannot
/// say. Asked as a message is sent, so the window can say the first answer
/// waits on a load: on a slow drive that is minutes of "typing…" otherwise.
#[tauri::command]
async fn ollama_model_loaded(base_url: String, model: String) -> Option<bool> {
    validate_localhost(&base_url).ok()?;
    let url = format!("{}/api/ps", base_url.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(2))
        .build()
        .ok()?;
    let json: serde_json::Value = client.get(&url).send().await.ok()?.json().await.ok()?;
    ps_lists_model(&json, &model)
}

fn ps_lists_model(ps: &serde_json::Value, model: &str) -> Option<bool> {
    let models = ps["models"].as_array()?;
    Some(models.iter().any(|m| m["name"].as_str() == Some(model) || m["model"].as_str() == Some(model)))
}

/// Where RigMatch's bridge listens. RigMatch reads RIGMATCH_BRIDGE_PORT when it
/// starts, so a copy started on another port for testing can be reached; every
/// installed copy uses the default.
fn bridge_url(path: &str) -> String {
    let port = std::env::var("RIGMATCH_BRIDGE_PORT")
        .ok()
        .and_then(|value| value.trim().parse::<u16>().ok())
        .unwrap_or(11435);
    format!("http://127.0.0.1:{port}{path}")
}

/// A job id as RigMatch hands them out, "gen-" and digits. Anything else is
/// refused before it reaches a URL, so an id can never walk to another route.
fn valid_job_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

#[tauri::command]
async fn get_rig_scores() -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(2))
        .build()
        .map_err(|e| e.to_string())?;
    // The other three bridge calls set this; this one did not, and so it was
    // relying on the bridge letting an Origin-less request through. That
    // leniency is now the documented exception rather than the rule, and this
    // call should not be the reason it has to stay.
    let res = client
        .get(bridge_url(""))
        .header("Origin", "tauri://localhost")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    res.json::<serde_json::Value>().await.map_err(|e| e.to_string())
}

/// Ask RigMatch to generate a picture, and report on one already asked for.
///
/// The generating is RigMatch's job. It already owns the ComfyUI transport, the
/// graph, the checkpoint filtering and the abort path, all tested; a second
/// implementation here would be a second thing to keep correct, and it would
/// drift.
///
/// Origin is set deliberately. The bridge only accepts the two WebView origins,
/// and this is one of them — a Rust client sends no Origin unless told to, and
/// borrowing the WebView's identity is more honest than relying on the header
/// being absent.
#[tauri::command]
async fn start_rig_generation(
    prompt: String,
    kind: Option<String>,
    model: Option<String>,
) -> Result<serde_json::Value, String> {
    // A picture, a clip or a sound; RigMatch refuses anything else. Naming none
    // asks for a picture, as every Chat before this one did.
    let kind = kind.unwrap_or_else(|| "image".to_string());
    // Which of the models RigMatch offered to use. Naming none leaves the
    // choice to RigMatch, which takes the one it ranked first.
    let model = model.unwrap_or_default();
    let client = reqwest::Client::builder()
        // Longer than the scores fetch: this only starts the work, but RigMatch
        // has to reach its renderer before it can answer.
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .post(bridge_url("/generate"))
        .header("Origin", "tauri://localhost")
        .json(&serde_json::json!({ "prompt": prompt, "kind": kind, "model": model }))
        .send()
        .await
        .map_err(|_| "RigMatch is not running, so it cannot generate anything.".to_string())?;

    let status = res.status();
    let body = res.json::<serde_json::Value>().await.unwrap_or(serde_json::Value::Null);
    if !status.is_success() {
        // Pass RigMatch's own words through rather than inventing a message: it
        // knows whether ComfyUI is missing, busy, or simply has no checkpoint
        // that can draw.
        let reason = body
            .get("error")
            .and_then(|e| e.as_str())
            .unwrap_or("RigMatch refused the request.");
        return Err(reason.to_string());
    }
    Ok(body)
}

#[tauri::command]
async fn get_rig_generation(id: String) -> Result<serde_json::Value, String> {
    if !valid_job_id(&id) {
        return Err("Not a RigMatch job.".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .get(bridge_url(&format!("/generate/{id}")))
        .header("Origin", "tauri://localhost")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    res.json::<serde_json::Value>().await.map_err(|e| e.to_string())
}

/// Fetch the bytes of a picture RigMatch made, for showing in the transcript.
///
/// RigMatch reads its own file and hands over base64. The companion never
/// touches the filesystem for this: a "turn any path into base64" command is a
/// file-read primitive with a chat window attached, however carefully guarded.
#[tauri::command]
async fn get_rig_generation_image(id: String) -> Result<serde_json::Value, String> {
    if !valid_job_id(&id) {
        return Err("Not a RigMatch job.".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .get(bridge_url(&format!("/generate/{id}/image")))
        .header("Origin", "tauri://localhost")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    res.json::<serde_json::Value>().await.map_err(|e| e.to_string())
}

/// Fetch a clip or a sound RigMatch made, the way a picture is fetched: RigMatch
/// reads its own file and hands over base64, typed by what the file is.
#[tauri::command]
async fn get_rig_generation_media(id: String) -> Result<serde_json::Value, String> {
    if !valid_job_id(&id) {
        return Err("Not a RigMatch job.".to_string());
    }
    let client = reqwest::Client::builder()
        // A clip is megabytes, where a picture is kilobytes.
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .get(bridge_url(&format!("/generate/{id}/media")))
        .header("Origin", "tauri://localhost")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    res.json::<serde_json::Value>().await.map_err(|e| e.to_string())
}

/// Ask RigMatch to stop something this window started.
#[tauri::command]
async fn stop_rig_generation(id: String) -> Result<(), String> {
    if !valid_job_id(&id) {
        return Err("Not a RigMatch job.".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?;
    client
        .post(bridge_url(&format!("/generate/{id}/stop")))
        .header("Origin", "tauri://localhost")
        .send()
        .await
        .map_err(|_| "RigMatch is not running, so there is nothing to stop.".to_string())?;
    Ok(())
}

/// Ask RigMatch to test a model — its own test, run in its own window.
///
/// What comes back is whether it started. The run itself takes minutes and is
/// watched in RigMatch, where the status bar and Activity already show it.
#[tauri::command]
async fn test_rig_model(kind: String, model: String) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .post(bridge_url("/test"))
        .header("Origin", "tauri://localhost")
        .json(&serde_json::json!({ "kind": kind, "model": model }))
        .send()
        .await
        .map_err(|_| "RigMatch is not running, so it cannot test anything.".to_string())?;

    let status = res.status();
    let body = res.json::<serde_json::Value>().await.unwrap_or(serde_json::Value::Null);
    if !status.is_success() {
        // RigMatch's own words: it knows whether ComfyUI is busy, the model is
        // not one it can test, or nothing is installed to test it with.
        let reason = body
            .get("error")
            .and_then(|e| e.as_str())
            .unwrap_or("RigMatch could not start that test.");
        return Err(reason.to_string());
    }
    Ok(body)
}

/// What "Back to RigMatch" says when there is no RigMatch to open.
const RIGMATCH_NOT_FOUND: &str =
    "RigMatch was not found on this computer. Open it from your apps, or install it from rigmatch.ai.";

/// Where RigMatch may be, for Chat at `exe`, in the order to try: beside the
/// companions folder RigMatch ships Chat in, then where its installer puts it
/// when Chat was installed on its own. `home` is LOCALAPPDATA on Windows.
/// A Mac asks the system instead (open_rigmatch_ai).
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn rigmatch_candidates(exe: &std::path::Path, home: Option<&std::path::Path>) -> Vec<std::path::PathBuf> {
    let name = if cfg!(windows) { "RigMatch.exe" } else { "rigmatch" };
    let mut candidates = Vec::new();
    // <root>/companions/rigmatch-chat  →  <root>/RigMatch.exe (or rigmatch)
    if let Some(root) = exe.parent().and_then(|companions| companions.parent()) {
        candidates.push(root.join(name));
    }
    if cfg!(windows) {
        if let Some(local) = home {
            candidates.push(local.join("Programs").join("RigMatch").join(name));
        }
    } else {
        candidates.push(std::path::PathBuf::from("/opt/RigMatch").join(name));
    }
    candidates
}

/// "Back to RigMatch". It did nothing on a Mac or on Linux, or with Chat
/// installed on its own, and the page swallowed the error.
#[tauri::command]
fn open_rigmatch_ai() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        // The system finds RigMatch.app by its bundle id wherever it was put,
        // and brings it forward if it is already open.
        let opened = std::process::Command::new("open")
            .args(["-b", "ai.rigmatch.app"])
            .status()
            .map(|status| status.success())
            .unwrap_or(false);
        if opened {
            return Ok(());
        }
        return Err(RIGMATCH_NOT_FOUND.to_string());
    }
    #[cfg(not(target_os = "macos"))]
    {
        // RigMatch's AppImage passes its own path to what it starts. Chat's own
        // AppImage would too, and that one is not RigMatch.
        #[cfg(unix)]
        if let Some(image) = std::env::var_os("APPIMAGE").map(std::path::PathBuf::from) {
            let is_chat = image
                .file_name()
                .map(|name| name.to_string_lossy().to_lowercase().contains("chat"))
                .unwrap_or(true);
            if !is_chat && image.exists() {
                std::process::Command::new(&image).spawn().map_err(|e| e.to_string())?;
                return Ok(());
            }
        }
        let exe_path = std::env::current_exe().map_err(|e| e.to_string())?;
        let home = std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from);
        for candidate in rigmatch_candidates(&exe_path, home.as_deref()) {
            if candidate.is_file() {
                std::process::Command::new(&candidate).spawn().map_err(|e| e.to_string())?;
                return Ok(());
            }
        }
        Err(RIGMATCH_NOT_FOUND.to_string())
    }
}

/// Odysseus: a separate, open-source AI workspace that can use the same Ollama.
/// Both addresses are fixed here rather than passed in, so the page can never
/// ask Chat to open or fetch anything else.
const ODYSSEUS_SITE: &str = "https://odysseus-dev.github.io/odysseus";
const ODYSSEUS_LOCAL: &str = "http://localhost:7000";

/// The system's own browser. `window.open` from the page would open the site
/// inside a bare webview window, or nothing at all on Linux.
fn open_in_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let program = "explorer";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let program = "xdg-open";
    let mut child = std::process::Command::new(program)
        .arg(url)
        .spawn()
        .map_err(|e| e.to_string())?;
    // Reaped off the main thread so a Unix opener does not linger as a zombie.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[tauri::command]
fn open_odysseus(local: bool) -> Result<(), String> {
    open_in_browser(if local { ODYSSEUS_LOCAL } else { ODYSSEUS_SITE })
}

/// A link from an answer, checked before it reaches the browser: http and
/// https only, so a model's answer cannot have the system open a file or start
/// some other handler.
fn web_link(link: &str) -> Result<String, String> {
    let parsed = url::Url::parse(link).map_err(|_| format!("Not a web address: {link}"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(format!("Not a web address: {link}"));
    }
    Ok(parsed.to_string())
}

/// A link in an answer, opened in the system's browser. Followed inside Chat's
/// own window it replaced Chat with the page, with no way back to the chat.
#[tauri::command]
fn open_link(url: String) -> Result<(), String> {
    open_in_browser(&web_link(&url)?)
}

/// Whether Odysseus is answering on its default port. macOS's AirPlay receiver
/// listens on 7000 too, so the page has to say it is Odysseus.
#[tauri::command]
async fn odysseus_running() -> bool {
    let Ok(client) = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(800))
        .build()
    else {
        return false;
    };
    match client.get("http://127.0.0.1:7000/").send().await {
        Ok(response) => response
            .text()
            .await
            .map(|body| body.contains("Odysseus"))
            .unwrap_or(false),
        Err(_) => false,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // WebKitGTK (the Linux webview backing Tauri) segfaults inside
    // libnvidia-eglcore during GL context teardown on NVIDIA proprietary
    // drivers, especially on Wayland. Disabling the DMABUF renderer avoids the
    // crash. Must be set before any webview is created, and only if the user
    // hasn't already chosen a value.
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }

    // A test that sets RIGMATCH_CHAT_DATA_DIR believes it cannot reach the real
    // chat history, so a value that cannot be used stops the launch here, before
    // any window or file exists, rather than falling back to the real folder.
    let chosen_dir = match data_dir::prepare(std::env::var_os(data_dir::ENV_VAR).as_deref()) {
        Ok(dir) => dir,
        Err(why) => {
            eprintln!("RigMatch Chat did not start: {why}. It does not fall back to your real chat folder; fix the value or unset it.");
            std::process::exit(2);
        }
    };

    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    // Tauri builds the config's windows itself, before `setup`, with the web
    // profile (where the page keeps its settings) in the per-user default place.
    // `open_windows` builds them instead: once this is known to be the only Chat
    // on the folder, and with the profile inside it under an override.
    for window in &mut context.config_mut().app.windows {
        window.create = false;
    }

    tauri::Builder::default()
        .manage(ChatDataDir(chosen_dir.clone()))
        .manage(SysInfoState(std::sync::Mutex::new(System::new())))
        .manage(ActiveStreams::default())
        .setup(move |app| {
            use tauri::Manager;
            // A folder that cannot be made is reported by the first save, as before.
            if let Some(dir) = store_path(app.handle(), "instance.lock").ok().as_deref().and_then(std::path::Path::parent) {
                match instance::claim(dir, std::time::Duration::from_secs(10)) {
                    instance::Claim::Shown => std::process::exit(0),
                    instance::Claim::First(holder) => {
                        let handle = app.handle().clone();
                        if let Err(why) = holder.listen(move || show_window(&handle)) {
                            eprintln!("A second RigMatch Chat will not be able to show this one: {why}");
                        }
                        // Held until the process ends.
                        app.manage(holder);
                    }
                }
            }
            open_windows(app, chosen_dir.as_deref())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_ollama_version,
            list_ollama_models,
            get_model_context_info,
            stream_chat,
            cancel_chat,
            read_conversations,
            write_conversations,
            back_up_conversations,
            read_memories,
            write_memories,
            back_up_memories,
            open_rigmatch_ai,
            get_system_stats,
            get_rig_scores,
            start_rig_generation,
            get_rig_generation,
            get_rig_generation_image,
            get_rig_generation_media,
            stop_rig_generation,
            test_rig_model,
            get_ollama_vram,
            ollama_model_loaded,
            get_vram_info,
            open_odysseus,
            odysseus_running,
            open_link,
        ])
        .run(context)
        .expect("error while running RigMatch Chat");
}

/// Bring Chat's window to the front. False when it has already closed.
fn show_window(app: &tauri::AppHandle) -> bool {
    use tauri::Manager;
    let Some(window) = app.webview_windows().into_values().next() else {
        return false;
    };
    let _ = window.unminimize();
    let _ = window.show();
    window.set_focus().is_ok()
}

/// Build the windows the config describes, with the web profile inside `dir` when one was named.
fn open_windows(app: &tauri::App, dir: Option<&std::path::Path>) -> tauri::Result<()> {
    for config in app.config().app.windows.clone() {
        let window = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?;
        let Some(dir) = dir else {
            window.build()?;
            continue;
        };
        let window = window.data_directory(dir.join("webview"));
        // WKWebView has no folder to point at, so a Mac run keeps its web data
        // in a store that is never written down instead.
        let window = if cfg!(target_os = "macos") { window.incognito(true) } else { window };
        window.build()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn rigmatch_is_looked_for_beside_the_companions_folder_first() {
        let root = std::path::Path::new("install-root");
        let exe = root.join("companions").join("rigmatch-chat");
        let found = super::rigmatch_candidates(&exe, Some(std::path::Path::new("local")));
        let name = if cfg!(windows) { "RigMatch.exe" } else { "rigmatch" };
        assert_eq!(found[0], root.join(name));
        if cfg!(windows) {
            assert_eq!(found[1], std::path::Path::new("local").join("Programs").join("RigMatch").join(name));
        }
    }

    use super::*;

    #[test]
    fn only_web_addresses_go_to_the_browser() {
        assert_eq!(web_link("https://ollama.com/library").unwrap(), "https://ollama.com/library");
        assert!(web_link("http://example.com/a?b=c&d=e").is_ok());
        assert!(web_link("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(web_link("javascript:alert(1)").is_err());
        assert!(web_link("ms-settings:").is_err());
        assert!(web_link("not a link").is_err());
    }

    /// Shapes taken from a live Ollama 0.32.7, not invented — each one is here
    /// because it broke a simpler version of the parser.
    #[test]
    fn reads_a_plain_grouped_query_model() {
        let json = serde_json::json!({ "model_info": {
            "llama.context_length": 131072,
            "llama.block_count": 28,
            "llama.attention.head_count": 24,
            "llama.attention.head_count_kv": 8,
            "llama.attention.key_length": 128,
            "llama.attention.value_length": 128,
            "llama.embedding_length": 3072,
        }});
        let info = parse_context_info(&json).expect("llama should parse");
        assert_eq!(info.max_context, 131072);
        assert_eq!(info.block_count, 28);
        assert_eq!(info.head_count_kv, 8);
        assert_eq!(info.key_length, 128);
        assert_eq!(info.value_length, 128);
    }

    #[test]
    fn the_end_of_reply_counts_reach_the_window_under_the_names_it_reads() {
        // ollamaApi.ts reads event.promptTokens and event.evalTokens. Sent as
        // prompt_tokens they arrived as undefined and the meter read NaN.
        let done = serde_json::to_value(StreamEvent::Done { prompt_tokens: 812, eval_tokens: 64, eval_nanos: 1_600_000_000 }).unwrap();
        assert_eq!(done, serde_json::json!({ "type": "done", "promptTokens": 812, "evalTokens": 64, "evalNanos": 1_600_000_000u64 }));
        assert_eq!(serde_json::to_value(StreamEvent::Thinking).unwrap(), serde_json::json!({ "type": "thinking" }));
        let token = serde_json::to_value(StreamEvent::Token { value: "Hi".into() }).unwrap();
        assert_eq!(token, serde_json::json!({ "type": "token", "value": "Hi" }));
    }

    #[test]
    fn ollama_errors_reach_the_window_in_its_own_words() {
        // The body of a 404 and a 500 from Ollama 0.35, and an in-stream line.
        assert_eq!(
            ollama_error(r#"{"error":"model \"gemma4:12b\" not found, try pulling it first"}"#).as_deref(),
            Some(r#"Ollama said: model "gemma4:12b" not found, try pulling it first"#),
        );
        assert_eq!(ollama_error("Internal Server Error"), None);
        assert_eq!(ollama_error(r#"{"error":""}"#), None);
        assert_eq!(
            stream_line_events(r#"{"error":"model requires more system memory (12.1 GiB) than is available (7.9 GiB)"}"#).err().as_deref(),
            Some("Ollama said: model requires more system memory (12.1 GiB) than is available (7.9 GiB)"),
        );
    }

    #[test]
    fn stream_lines_become_tokens_then_one_done() {
        let token = stream_line_events(r#"{"message":{"role":"assistant","content":"Hi"},"done":false}"#).unwrap();
        assert!(matches!(token.as_slice(), [StreamEvent::Token { value }] if value == "Hi"));
        let done = stream_line_events(
            r#"{"message":{"role":"assistant","content":""},"done":true,"prompt_eval_count":812,"eval_count":64,"eval_duration":1600000000}"#,
        ).unwrap();
        assert!(matches!(done.as_slice(), [StreamEvent::Done { prompt_tokens: 812, eval_tokens: 64, eval_nanos: 1_600_000_000 }]));
        let thought = stream_line_events(r#"{"message":{"role":"assistant","content":"","thinking":"Let me see"},"done":false}"#).unwrap();
        assert!(matches!(thought.as_slice(), [StreamEvent::Thinking]));
        assert!(stream_line_events("   ").unwrap().is_empty());
        assert!(stream_line_events("not json").unwrap().is_empty());
    }

    #[test]
    fn thinking_is_read_from_the_values_ollama_lists_or_the_capability() {
        let read = |json: serde_json::Value| parse_thinking(&json);
        let on_off = Some(ThinkingInfo { on_by_default: true, can_stop: true });
        // Older Ollama: the capability alone.
        assert_eq!(read(serde_json::json!({ "capabilities": ["completion", "thinking"] })), on_off);
        assert_eq!(read(serde_json::json!({ "capabilities": ["completion", "tools"] })), None);
        assert_eq!(read(serde_json::json!({})), None);
        // Newer: the values `think` can take, and the one used when it is not sent.
        assert_eq!(read(serde_json::json!({ "thinking": { "values": [true, false], "default": true } })), on_off);
        assert_eq!(
            read(serde_json::json!({ "thinking": { "values": [true, false], "default": false } })),
            Some(ThinkingInfo { on_by_default: false, can_stop: true }),
        );
        assert_eq!(
            read(serde_json::json!({ "thinking": { "values": ["low", "medium", "high"], "default": "medium" } })),
            Some(ThinkingInfo { on_by_default: true, can_stop: false }),
        );
        assert_eq!(read(serde_json::json!({ "capabilities": ["thinking"], "thinking": { "values": [false] } })), None);
    }

    #[test]
    fn think_is_sent_only_when_chosen_and_never_on_with_an_attachment() {
        let message = |images: Vec<String>| ChatMessage { role: "user".into(), content: "Hi".into(), images };
        let text = [message(Vec::new())];
        assert_eq!(chat_body("qwen3:8b", &text, Some(8192), None).get("think"), None);
        assert_eq!(chat_body("qwen3:8b", &text, None, Some(false))["think"], false);
        assert_eq!(chat_body("qwen3:8b", &text, None, Some(true))["think"], true);
        assert_eq!(chat_body("gemma4:e4b", &[message(vec!["UklGRg==".into()])], None, Some(true))["think"], false);
        assert_eq!(chat_body("qwen3:8b", &text, Some(8192), None)["options"]["num_ctx"], 8192);
        assert_eq!(chat_body("qwen3:8b", &text, None, None).get("options"), None);
    }

    #[test]
    fn a_model_counts_as_loaded_only_when_api_ps_lists_it() {
        // Shape from Ollama 0.40's /api/ps.
        let ps = serde_json::json!({ "models": [
            { "name": "gemma4:12b", "model": "gemma4:12b", "size_vram": 9_000_000_000u64 },
        ]});
        assert_eq!(ps_lists_model(&ps, "gemma4:12b"), Some(true));
        assert_eq!(ps_lists_model(&ps, "llama3.2:latest"), Some(false));
        assert_eq!(ps_lists_model(&serde_json::json!({ "models": [] }), "gemma4:12b"), Some(false));
        assert_eq!(ps_lists_model(&serde_json::json!({}), "gemma4:12b"), None, "an answer it cannot read says nothing");
    }

    #[test]
    fn an_unreadable_store_is_copied_aside_byte_for_byte() {
        let dir = std::env::temp_dir().join(format!("rigmatch-chat-backup-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = dir.join("conversations.json");
        // Not valid JSON, and not UTF-8 either: the copy must not care.
        let bytes = b"{\"version\":3,\xff\xfe truncated";
        std::fs::write(&store, bytes).unwrap();

        let copy = back_up_json_file(&store).expect("copy");
        assert_eq!(copy, dir.join("conversations.unreadable.json"));
        assert_eq!(std::fs::read(&copy).unwrap(), bytes);
        assert_eq!(std::fs::read(&store).unwrap(), bytes, "the original is left in place");
        // A second launch with the same file replaces the copy rather than failing.
        assert!(back_up_json_file(&store).is_ok());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_job_id_is_refused_unless_it_is_one_rigmatch_hands_out() {
        assert!(valid_job_id("gen-1726300000000-123456"));
        assert!(!valid_job_id(""));
        assert!(!valid_job_id("../scores"));
        assert!(!valid_job_id("gen-1/stop"));
        assert!(!valid_job_id("gen-1?x=1"));
        assert!(!valid_job_id(&"a".repeat(65)));
    }

    #[test]
    fn a_null_head_count_kv_falls_back_to_the_full_head_count() {
        // granite4:3b publishes head_count_kv as JSON null and omits the
        // per-head widths entirely. Reading null as 0 would make the KV cache
        // look free and hand out a context far larger than the card can hold.
        let json = serde_json::json!({ "model_info": {
            "granite.context_length": 131072,
            "granite.block_count": 40,
            "granite.attention.head_count": 40,
            "granite.attention.head_count_kv": serde_json::Value::Null,
            "granite.embedding_length": 2560,
        }});
        let info = parse_context_info(&json).expect("granite should parse");
        assert_eq!(info.head_count_kv, 40, "null must not be read as zero");
        // 2560 embedding / 40 heads = 64 per head, derived rather than assumed.
        assert_eq!(info.key_length, 64);
        assert_eq!(info.value_length, 64);
    }

    #[test]
    fn nested_sub_architectures_do_not_shadow_the_text_model() {
        // deepseek-ocr carries vision and SAM towers alongside the text model.
        // Matching on suffix alone can pick a tower's block_count; the text
        // model is the shallowest key.
        let json = serde_json::json!({ "model_info": {
            "deepseekocr.context_length": 8192,
            "deepseekocr.block_count": 12,
            "deepseekocr.attention.head_count": 10,
            "deepseekocr.attention.head_count_kv": 10,
            "deepseekocr.embedding_length": 1280,
            "deepseekocr.sam.block_count": 12,
            "deepseekocr.sam.embedding_length": 768,
            "deepseekocr.vision.block_count": 24,
            "deepseekocr.vision.embedding_length": 1024,
        }});
        let info = parse_context_info(&json).expect("deepseek-ocr should parse");
        assert_eq!(info.block_count, 12, "took a vision tower's depth");
        assert_eq!(info.key_length, 128, "1280 / 10 heads, not the vision width");
    }

    #[test]
    fn a_sub_architecture_sorting_first_still_loses_to_the_top_level() {
        // Depth, not map order, is what decides — a nested key whose segment
        // sorts before the field name would otherwise win.
        let json = serde_json::json!({ "model_info": {
            "arch.block_count": 32,
            "arch.aaa.block_count": 99,
            "arch.context_length": 4096,
        }});
        assert_eq!(parse_context_info(&json).unwrap().block_count, 32);
    }

    #[test]
    fn a_model_without_a_declared_context_is_left_alone() {
        // No context_length means we cannot size anything; the caller keeps
        // Ollama's default rather than guessing.
        let json = serde_json::json!({ "model_info": { "arch.block_count": 32 } });
        assert!(parse_context_info(&json).is_none());
        assert!(parse_context_info(&serde_json::json!({})).is_none());
    }

    #[test]
    fn a_missing_store_reads_as_empty_not_as_an_error() {
        let dir = std::env::temp_dir().join("rigmatch-store-missing");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("conversations.json");
        assert_eq!(read_json_file(&path).unwrap(), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn writing_replaces_an_existing_store_and_leaves_no_temp_behind() {
        // Rename-over-existing is platform specific; this is the behavior the
        // atomic write depends on, so it gets checked rather than assumed.
        let dir = std::env::temp_dir().join("rigmatch-store-replace");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("conversations.json");

        write_json_file(&path, "{\"version\":1,\"conversations\":{}}").unwrap();
        assert_eq!(read_json_file(&path).unwrap().unwrap(), "{\"version\":1,\"conversations\":{}}");

        write_json_file(&path, "second").unwrap();
        assert_eq!(read_json_file(&path).unwrap().unwrap(), "second");

        // The scratch file must not survive a successful write.
        assert!(!path.with_extension("json.writing").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn each_save_keeps_the_one_before_it() {
        let dir = std::env::temp_dir().join("rigmatch-store-previous");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("conversations.json");

        write_json_file(&path, "first").unwrap();
        assert!(!previous_path(&path).exists(), "nothing to keep on the first save");
        write_json_file(&path, "second").unwrap();
        write_json_file(&path, "third").unwrap();
        assert_eq!(read_json_file(&path).unwrap().unwrap(), "third");
        assert_eq!(std::fs::read_to_string(previous_path(&path)).unwrap(), "second");
        assert!(!path.with_extension("json.writing").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_store_a_crash_left_blank_reads_as_the_save_before_it() {
        // Bug scan 2026-12-15, finding 25: the rename survived a crash and the
        // data did not, so history read back as zero bytes.
        let dir = std::env::temp_dir().join("rigmatch-store-blank");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("conversations.json");
        std::fs::write(previous_path(&path), "{\"version\":1}").unwrap();

        for damaged in ["", "\0\0\0\0", " \n"] {
            std::fs::write(&path, damaged).unwrap();
            assert_eq!(read_json_file(&path).unwrap().unwrap(), "{\"version\":1}", "{damaged:?}");
        }
        // Missing: a crash between moving the old save aside and the new
        // one into place.
        std::fs::remove_file(&path).unwrap();
        assert_eq!(read_json_file(&path).unwrap().unwrap(), "{\"version\":1}");

        // The next save replaces the blank store and keeps the good backup.
        std::fs::write(&path, "\0\0\0\0").unwrap();
        write_json_file(&path, "{\"version\":2}").unwrap();
        assert_eq!(read_json_file(&path).unwrap().unwrap(), "{\"version\":2}");
        assert_eq!(std::fs::read_to_string(previous_path(&path)).unwrap(), "{\"version\":1}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_readable_store_wins_over_its_previous_save() {
        let dir = std::env::temp_dir().join("rigmatch-store-current");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("conversations.json");
        std::fs::write(previous_path(&path), "older").unwrap();
        // Unparseable but not blank: the window's own unreadable-file flow
        // decides, and backs it up first.
        std::fs::write(&path, "{\"version\":1,\"conv").unwrap();
        assert_eq!(read_json_file(&path).unwrap().unwrap(), "{\"version\":1,\"conv");
        // Blank with no previous save reads as it is, not as an error.
        std::fs::write(&path, "").unwrap();
        std::fs::remove_file(previous_path(&path)).unwrap();
        assert_eq!(read_json_file(&path).unwrap().unwrap(), "");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_held_backup_does_not_stop_the_save() {
        // Stands in for antivirus holding the old .bak: a directory there
        // makes moving the store aside fail.
        let dir = std::env::temp_dir().join("rigmatch-store-held-backup");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("conversations.json");
        write_json_file(&path, "first").unwrap();
        std::fs::create_dir_all(previous_path(&path).join("held")).unwrap();
        write_json_file(&path, "second").unwrap();
        assert_eq!(read_json_file(&path).unwrap().unwrap(), "second");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_failed_write_leaves_the_previous_store_readable() {
        // The temp file is what a partial write damages; the real one is only
        // replaced once the bytes are down.
        let dir = std::env::temp_dir().join("rigmatch-store-durable");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("conversations.json");
        write_json_file(&path, "good").unwrap();

        // A directory where the scratch file needs to go makes the write fail.
        let temp = path.with_extension("json.writing");
        std::fs::create_dir_all(&temp).unwrap();
        assert!(write_json_file(&path, "bad").is_err());
        assert_eq!(read_json_file(&path).unwrap().unwrap(), "good");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_cancel_that_lands_before_the_wait_is_not_lost() {
        // The select! only starts waiting once the request is in flight, so a
        // Stop pressed in that window must still be seen. notify_one leaves a
        // permit behind; notify_waiters would have dropped it on the floor and
        // the generation would have run to completion anyway.
        let notify = tokio::sync::Notify::new();
        notify.notify_one();
        tokio::time::timeout(std::time::Duration::from_millis(500), notify.notified())
            .await
            .expect("a cancel sent before the wait began was lost");
    }

    #[test]
    fn canceling_an_unknown_stream_is_harmless() {
        // Stop can arrive after a reply has already finished and deregistered.
        let streams = ActiveStreams::default();
        let notify = std::sync::Arc::new(tokio::sync::Notify::new());
        streams.0.lock().unwrap().insert("live".into(), notify);
        {
            let map = streams.0.lock().unwrap();
            assert!(map.get("gone").is_none());
            assert!(map.get("live").is_some());
        }
        streams.0.lock().unwrap().remove("live");
        assert!(streams.0.lock().unwrap().is_empty(), "finished streams must not accumulate");
    }

    #[test]
    fn nvidia_total_parses_both_output_forms() {
        // Captured from the RTX 4070 on this machine. `nounits` is not honored
        // by every driver version, so the unit-bearing form has to parse too.
        assert_eq!(parse_nvidia_total_mb("12282"), Some(12282));
        assert_eq!(parse_nvidia_total_mb("12282 MiB"), Some(12282));
        assert_eq!(parse_nvidia_total_mb("12282 MiB
"), Some(12282));
        // Multi-GPU: the first card is the one Ollama uses by default.
        assert_eq!(parse_nvidia_total_mb("12282
24564"), Some(12282));
    }

    #[test]
    fn nvidia_total_refuses_anything_it_cannot_read() {
        // Better to keep the fixed budget than to size a KV cache against a
        // number that came out of an error message.
        assert_eq!(parse_nvidia_total_mb(""), None);
        assert_eq!(parse_nvidia_total_mb("

"), None);
        assert_eq!(parse_nvidia_total_mb("NVIDIA-SMI has failed"), None);
        assert_eq!(parse_nvidia_total_mb("[N/A]"), None);
        assert_eq!(parse_nvidia_total_mb("0"), None, "a zero total would divide badly");
    }
}
