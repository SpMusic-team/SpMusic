use std::{
    io::{self, BufRead, Write},
    process::ExitCode,
};

use app_lib::ai_control::{
    client::{call_rpc, load_runtime_descriptor, load_saved_token, settings_snapshot_for_mcp, ClientOptions},
    mcp,
    protocol::RpcError,
};
use serde_json::{json, Map, Value};

#[derive(Debug, Default)]
struct GlobalFlags {
    json: bool,
    pretty: bool,
    url: Option<String>,
    token: Option<String>,
    auto_launch: Option<bool>,
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run_cli(&args) {
        Ok(code) => ExitCode::from(code as u8),
        Err(error) => {
            let err_json = json!({
                "ok": false,
                "error": {
                    "code": error.code,
                    "message": error.message
                }
            });
            let as_json = args.iter().any(|arg| arg == "--json");
            if as_json {
                eprintln!("{}", err_json);
            } else {
                eprintln!("[{}] {}", error.code, error.message);
            }
            ExitCode::from(error.exit_code() as u8)
        }
    }
}

fn run_cli(raw_args: &[String]) -> Result<i32, RpcError> {
    let (flags, rest) = parse_global_flags(raw_args)?;
    let options = ClientOptions {
        url_override: flags.url.clone(),
        token_override: flags.token.clone(),
        auto_launch: flags.auto_launch,
    };

    if rest.is_empty() || matches!(rest[0].as_str(), "-h" | "--help" | "help") {
        print_help();
        return Ok(0);
    }
    if matches!(rest[0].as_str(), "-V" | "--version" | "version") {
        println!("spm {}", env!("CARGO_PKG_VERSION"));
        return Ok(0);
    }

    let cmd = rest[0].as_str();
    let tail = &rest[1..];

    if cmd == "mcp" {
        return run_mcp_stdio(&options);
    }
    if cmd == "config" {
        return run_config_command(tail);
    }

    let (action, params) = parse_command(cmd, tail)?;
    let data = call_rpc(&options, &action, params, "cli")?;
    print_output(&data, &flags);
    Ok(0)
}

fn parse_global_flags(args: &[String]) -> Result<(GlobalFlags, Vec<String>), RpcError> {
    let mut flags = GlobalFlags::default();
    let mut rest = Vec::with_capacity(args.len());
    let mut idx = 0;
    while idx < args.len() {
        match args[idx].as_str() {
            "--json" => flags.json = true,
            "--pretty" => {
                flags.json = true;
                flags.pretty = true;
            }
            "--launch" => flags.auto_launch = Some(true),
            "--no-launch" => flags.auto_launch = Some(false),
            "--url" => {
                idx += 1;
                let value = args
                    .get(idx)
                    .ok_or_else(|| RpcError::invalid_params("--url 缺少参数值"))?;
                flags.url = Some(value.clone());
            }
            "--token" => {
                idx += 1;
                let value = args
                    .get(idx)
                    .ok_or_else(|| RpcError::invalid_params("--token 缺少参数值"))?;
                flags.token = Some(value.clone());
            }
            other => rest.push(other.to_string()),
        }
        idx += 1;
    }
    Ok((flags, rest))
}

fn parse_command(cmd: &str, args: &[String]) -> Result<(String, Value), RpcError> {
    match cmd {
        "status" => Ok(("status.get".into(), json!({}))),
        "capabilities" => Ok(("capabilities.get".into(), json!({}))),
        "pause" => Ok(("playback.pause".into(), json!({}))),
        "toggle" => Ok(("playback.toggle".into(), json!({}))),
        "stop" => Ok(("playback.stop".into(), json!({}))),
        "next" => Ok(("playback.next".into(), json!({}))),
        "prev" | "previous" => Ok(("playback.previous".into(), json!({}))),

        "play" => {
            let mut params = Map::new();
            for arg in args {
                if arg == "--restart" {
                    params.insert("restart".into(), json!(true));
                } else if !arg.starts_with('-') && !params.contains_key("path") {
                    params.insert("path".into(), json!(arg));
                } else {
                    return Err(RpcError::invalid_params(format!("未知 play 参数：{arg}")));
                }
            }
            Ok(("playback.play".into(), Value::Object(params)))
        }

        "seek" => {
            let raw = args
                .first()
                .ok_or_else(|| RpcError::invalid_params("用法：spm seek <秒|1:30|90s|90000ms>"))?;
            let ms = parse_duration_ms(raw)?;
            Ok(("playback.seek".into(), json!({ "positionMs": ms })))
        }

        "volume" => {
            let raw = args
                .first()
                .ok_or_else(|| RpcError::invalid_params("用法：spm volume <0..100 或 0..1>"))?;
            let num: f64 = raw
                .parse()
                .map_err(|_| RpcError::invalid_params(format!("无效音量值：{raw}")))?;
            let normalized = if num > 1.0 { num / 100.0 } else { num };
            Ok((
                "playback.volume".into(),
                json!({ "volume": normalized.clamp(0.0, 1.0) }),
            ))
        }

        "search" => {
            let query = args
                .first()
                .ok_or_else(|| RpcError::invalid_params("用法：spm search <关键词> [--limit N]"))?;
            let limit = find_flag_value(args, "--limit")
                .and_then(|value| value.parse::<u64>().ok())
                .unwrap_or(20);
            Ok(("library.search".into(), json!({ "query": query, "limit": limit })))
        }

        "tracks" => {
            let limit = find_flag_value(args, "--limit")
                .and_then(|value| value.parse::<u64>().ok())
                .unwrap_or(50);
            let offset = find_flag_value(args, "--offset")
                .and_then(|value| value.parse::<u64>().ok())
                .unwrap_or(0);
            Ok((
                "library.tracks".into(),
                json!({ "limit": limit, "offset": offset }),
            ))
        }

        "play-track" => {
            let mut params = Map::new();
            for pair in args.chunks(2) {
                let [flag, value] = pair else {
                    return Err(RpcError::invalid_params("播放目标缺少参数值"));
                };
                let key = match flag.as_str() {
                    "--path" => "path",
                    "--id" => "id",
                    "--scope" => "scope",
                    _ => return Err(RpcError::invalid_params("未知 play-track 参数")),
                };
                if value.trim().is_empty() || value.starts_with("--") || params.contains_key(key) {
                    return Err(RpcError::invalid_params("播放目标为空或参数重复"));
                }
                params.insert(key.into(), json!(value));
            }
            if params.contains_key("id") == params.contains_key("path") {
                return Err(RpcError::invalid_params(
                    "用法：spm play-track (--path <路径> | --id <ID>) [--scope <scope>]",
                ));
            }
            Ok(("queue.play_track".into(), Value::Object(params)))
        }

        "queue" => {
            let sub = args.first().map(String::as_str).unwrap_or("list");
            match sub {
                "list" | "get" => Ok(("queue.get".into(), json!({}))),
                "clear" => Ok(("queue.clear".into(), json!({}))),
                "add" => {
                    let position = find_flag_value(args, "--position").unwrap_or("end");
                    let paths = collect_positional(&args[1..], &["--position"]);
                    if paths.is_empty() {
                        return Err(RpcError::invalid_params(
                            "用法：spm queue add <path...> [--position next|end]",
                        ));
                    }
                    Ok((
                        "queue.add".into(),
                        json!({ "paths": paths, "position": position }),
                    ))
                }
                "mode" => {
                    let mut params = Map::new();
                    if let Some(shuffle) = find_flag_value(args, "--shuffle") {
                        params.insert("shuffle".into(), json!(shuffle));
                    }
                    if let Some(repeat) = find_flag_value(args, "--repeat") {
                        params.insert("repeat".into(), json!(repeat));
                    }
                    if params.is_empty() {
                        return Err(RpcError::invalid_params(
                            "用法：spm queue mode [--shuffle off|songs|all|cycle] [--repeat off|all|one|cycle]",
                        ));
                    }
                    Ok(("queue.mode".into(), Value::Object(params)))
                }
                _ => Err(RpcError::invalid_params(format!("未知 queue 子命令：{sub}"))),
            }
        }

        "playlist" => {
            let sub = args.first().map(String::as_str).unwrap_or("list");
            match sub {
                "list" => Ok(("library.playlists.list".into(), json!({}))),
                "play" => {
                    let mut params = Map::new();
                    if let Some(source) = find_flag_value(args, "--source") {
                        params.insert("sourcePath".into(), json!(source));
                    } else if let Some(name) = args.get(1).filter(|s| !s.starts_with('-')) {
                        params.insert("name".into(), json!(name));
                    }
                    if params.is_empty() {
                        return Err(RpcError::invalid_params(
                            "用法：spm playlist play (<名称> | --source <路径>)",
                        ));
                    }
                    Ok(("library.playlists.play".into(), Value::Object(params)))
                }
                "add" => {
                    let source = find_flag_value(args, "--source")
                        .ok_or_else(|| RpcError::invalid_params("缺少 --source <歌单路径>"))?;
                    let track_paths = collect_positional(&args[1..], &["--source"]);
                    if track_paths.is_empty() {
                        return Err(RpcError::invalid_params("缺少要添加的歌曲路径"));
                    }
                    Ok((
                        "library.playlists.add_tracks".into(),
                        json!({ "sourcePath": source, "trackPaths": track_paths }),
                    ))
                }
                "delete" => {
                    let paths = collect_positional(&args[1..], &[]);
                    if paths.is_empty() {
                        return Err(RpcError::invalid_params("用法：spm playlist delete <sourcePath...>"));
                    }
                    Ok(("library.playlists.delete".into(), json!({ "sourcePaths": paths })))
                }
                _ => Err(RpcError::invalid_params(format!("未知 playlist 子命令：{sub}"))),
            }
        }

        "stream" => {
            let sub = args.first().map(String::as_str).unwrap_or("list");
            match sub {
                "list" => Ok(("library.streams.list".into(), json!({}))),
                "add" => {
                    let url = args
                        .get(1)
                        .filter(|s| !s.starts_with('-'))
                        .ok_or_else(|| RpcError::invalid_params("用法：spm stream add <url> [--title 名称]"))?;
                    let mut params = json!({ "url": url });
                    if let Some(title) = find_flag_value(args, "--title") {
                        params["title"] = json!(title);
                    }
                    Ok(("library.streams.add".into(), params))
                }
                "remove" => {
                    let ids = collect_positional(&args[1..], &[]);
                    if ids.is_empty() {
                        return Err(RpcError::invalid_params("用法：spm stream remove <id...>"));
                    }
                    Ok(("library.streams.remove".into(), json!({ "ids": ids })))
                }
                _ => Err(RpcError::invalid_params(format!("未知 stream 子命令：{sub}"))),
            }
        }

        "folder" => {
            let sub = args.first().map(String::as_str).unwrap_or("list");
            match sub {
                "list" => Ok(("library.folders.list".into(), json!({}))),
                "add" => {
                    let path = args
                        .get(1)
                        .ok_or_else(|| RpcError::invalid_params("用法：spm folder add <路径>"))?;
                    Ok(("library.folders.add".into(), json!({ "path": path })))
                }
                "scan" => {
                    let full = args.iter().any(|item| item == "--full");
                    Ok(("library.folders.scan".into(), json!({ "full": full })))
                }
                _ => Err(RpcError::invalid_params(format!("未知 folder 子命令：{sub}"))),
            }
        }

        "info" => {
            let params = args
                .first()
                .map(|path| json!({ "path": path }))
                .unwrap_or_else(|| json!({}));
            Ok(("track.info".into(), params))
        }

        "lyrics" => {
            let params = args
                .first()
                .map(|path| json!({ "path": path }))
                .unwrap_or_else(|| json!({}));
            Ok(("track.lyrics".into(), params))
        }

        "analyze" => {
            let params = args
                .first()
                .map(|path| json!({ "path": path }))
                .unwrap_or_else(|| json!({}));
            Ok(("track.analyze".into(), params))
        }

        "rate" => {
            let mut params = Map::new();
            if let Some(path) = find_flag_value(args, "--path") {
                params.insert("path".into(), json!(path));
            }
            if let Some(id) = find_flag_value(args, "--id") {
                params.insert("id".into(), json!(id));
            }
            if let Some(stars) = find_flag_value(args, "--stars") {
                let value: u64 = stars
                    .parse()
                    .map_err(|_| RpcError::invalid_params("stars 必须是 0..5"))?;
                params.insert("stars".into(), json!(value));
            }
            if args.iter().any(|item| item == "--like") {
                params.insert("feedback".into(), json!("like"));
            } else if args.iter().any(|item| item == "--dislike") {
                params.insert("feedback".into(), json!("dislike"));
            } else if args.iter().any(|item| item == "--clear") {
                params.insert("feedback".into(), json!("none"));
                params.insert("stars".into(), json!(0));
            }
            Ok(("track.rating.set".into(), Value::Object(params)))
        }

        "eq" => {
            let sub = args.first().map(String::as_str).unwrap_or("get");
            match sub {
                "get" => Ok(("equalizer.get".into(), json!({}))),
                "set" => {
                    let mut params = Map::new();
                    if args.iter().any(|item| item == "--enable") {
                        params.insert("enabled".into(), json!(true));
                    } else if args.iter().any(|item| item == "--disable") {
                        params.insert("enabled".into(), json!(false));
                    }
                    if let Some(preset) = find_flag_value(args, "--preset") {
                        params.insert("preset".into(), json!(preset));
                    }
                    for (flag, key) in [
                        ("--gain", "gain"),
                        ("--bass", "bass"),
                        ("--treble", "treble"),
                        ("--speed", "speed"),
                    ] {
                        if let Some(raw) = find_flag_value(args, flag) {
                            let val: f64 = raw
                                .parse()
                                .map_err(|_| RpcError::invalid_params(format!("无效数值：{raw}")))?;
                            params.insert(key.into(), json!(val));
                        }
                    }
                    Ok(("equalizer.set".into(), Value::Object(params)))
                }
                _ => Err(RpcError::invalid_params(format!("未知 eq 子命令：{sub}"))),
            }
        }

        "window" => {
            let sub = args
                .first()
                .map(String::as_str)
                .ok_or_else(|| RpcError::invalid_params("用法：spm window <show|hide|toggle|lyrics-show|lyrics-hide|lyrics-toggle>"))?;
            let (target, action) = match sub {
                "show" => ("main", "show"),
                "hide" => ("main", "hide"),
                "toggle" => ("main", "toggle"),
                "lyrics-show" => ("desktopLyrics", "show"),
                "lyrics-hide" => ("desktopLyrics", "hide"),
                "lyrics-toggle" => ("desktopLyrics", "toggle"),
                _ => return Err(RpcError::invalid_params(format!("未知 window 子命令：{sub}"))),
            };
            Ok((
                "window.control".into(),
                json!({ "target": target, "action": action }),
            ))
        }

        "tags" => {
            if args.first().map(String::as_str) != Some("set") {
                return Err(RpcError::invalid_params(
                    "用法：spm tags set <path> [--title ...] [--artist ...] [--album ...] [--genre ...] [--year ...]",
                ));
            }
            let path = args
                .get(1)
                .ok_or_else(|| RpcError::invalid_params("缺少歌曲路径"))?;
            let mut changes = Map::new();
            for (flag, key) in [
                ("--title", "title"),
                ("--artist", "artist"),
                ("--album", "album"),
                ("--album-artist", "albumArtist"),
                ("--composer", "composer"),
                ("--genre", "genre"),
                ("--year", "year"),
                ("--track", "track"),
                ("--comment", "comment"),
            ] {
                if let Some(value) = find_flag_value(args, flag) {
                    changes.insert(key.into(), json!(value));
                }
            }
            if changes.is_empty() {
                return Err(RpcError::invalid_params("请至少指定一个要修改的标签字段"));
            }
            let mut params = json!({ "path": path, "changes": changes });
            if let Some(version) = find_flag_value(args, "--version") {
                params["version"] = json!(version);
            }
            Ok(("track.tags.save".into(), params))
        }

        "lyrics-embed" => {
            let path = args
                .first()
                .ok_or_else(|| RpcError::invalid_params("用法：spm lyrics-embed <path> (--text <lrc> | --file <lrc文件>)"))?;
            let lyrics = if let Some(text) = find_flag_value(args, "--text") {
                text.to_string()
            } else if let Some(file) = find_flag_value(args, "--file") {
                std::fs::read_to_string(file)
                    .map_err(|error| RpcError::invalid_params(format!("读取歌词文件失败：{error}")))?
            } else {
                return Err(RpcError::invalid_params("请指定 --text 或 --file"));
            };
            Ok(("track.lyrics.embed".into(), json!({ "path": path, "lyrics": lyrics })))
        }

        "delete" => {
            let keep = args.iter().any(|item| item == "--keep-playlist-entries");
            let paths = collect_positional(args, &[]);
            if paths.is_empty() {
                return Err(RpcError::invalid_params(
                    "用法：spm delete <path...> [--keep-playlist-entries]",
                ));
            }
            Ok((
                "library.tracks.delete".into(),
                json!({ "paths": paths, "keepPlaylistEntries": keep }),
            ))
        }

        other => Err(RpcError::invalid_params(format!("未知命令：{other}（运行 spm --help 查看用法）"))),
    }
}

fn run_mcp_stdio(options: &ClientOptions) -> Result<i32, RpcError> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut writer = io::BufWriter::new(stdout.lock());

    for line in stdin.lock().lines() {
        let line = match line {
            Ok(line) => line,
            Err(_) => break,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let message: Value = match serde_json::from_str(trimmed) {
            Ok(value) => value,
            Err(error) => {
                let err = json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": { "code": -32700, "message": format!("无效 JSON：{error}") }
                });
                let _ = writeln!(writer, "{err}");
                let _ = writer.flush();
                continue;
            }
        };

        let settings = settings_snapshot_for_mcp();
        let response = mcp::handle_json_rpc(&message, settings.as_ref(), |action, params| {
            call_rpc(options, action, params, "mcp-stdio")
        });

        if let Some(reply) = response {
            let _ = writeln!(writer, "{reply}");
            let _ = writer.flush();
        }
    }
    Ok(0)
}

fn run_config_command(args: &[String]) -> Result<i32, RpcError> {
    if args.first().map(String::as_str) != Some("print-mcp") {
        return Err(RpcError::invalid_params(
            "用法：spm config print-mcp [--client stdio|http|claude|cursor|codex|cli|dot]",
        ));
    }
    let client = find_flag_value(args, "--client").unwrap_or("stdio");
    let exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| "spm".to_string());
    if client == "dot" {
        let config = json!({
            "executable": exe,
            "statusArgs": ["--no-launch", "--json", "status"],
            "searchArgs": ["--no-launch", "--json", "search", "<关键词>", "--limit", "20"],
            "playSelectedArgs": ["--no-launch", "--json", "play-track", "--path", "<sourcePath>"],
            "pauseArgs": ["--no-launch", "--json", "pause"],
            "stdioArgs": ["--no-launch", "mcp"],
            "instructions": "仅在有本地执行能力时调用。零结果停止，多结果先确认。播放和暂停后重新查询状态。本输出不会注册 MCP。"
        });
        println!("{config}");
        return Ok(0);
    }
    let runtime = load_runtime_descriptor();
    let token = load_saved_token().unwrap_or_else(|| "<在设置中复制令牌>".to_string());
    let mcp_url = runtime
        .map(|r| r.mcp_url)
        .unwrap_or_else(|| "http://127.0.0.1:19268/mcp".to_string());

    let output = match client {
        "stdio" | "claude" | "cursor" => json!({
            "mcpServers": {
                "spmusic": {
                    "command": exe,
                    "args": ["mcp"]
                }
            }
        }),
        "http" => json!({
            "mcpServers": {
                "spmusic": {
                    "url": mcp_url,
                    "headers": {
                        "Authorization": format!("Bearer {token}")
                    }
                }
            }
        }),
        "codex" => json!({
            "command": format!("codex mcp add spmusic -- \"{exe}\" mcp"),
            "httpUrl": mcp_url
        }),
        "cli" => json!({
            "examples": [
                format!("\"{exe}\" status --json"),
                format!("\"{exe}\" search \"周杰伦\" --json"),
                format!("\"{exe}\" toggle"),
                format!("\"{exe}\" next"),
                format!("\"{exe}\" volume 60")
            ]
        }),
        _ => return Err(RpcError::invalid_params(format!("未知客户端类型：{client}"))),
    };
    println!(
        "{}",
        serde_json::to_string_pretty(&output).unwrap_or_else(|_| output.to_string())
    );
    Ok(0)
}

fn find_flag_value<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
    args.windows(2)
        .find(|pair| pair[0] == flag)
        .map(|pair| pair[1].as_str())
}

fn collect_positional(args: &[String], value_flags: &[&str]) -> Vec<String> {
    let mut out = Vec::new();
    let mut idx = 0;
    while idx < args.len() {
        let current = &args[idx];
        if value_flags.contains(&current.as_str()) {
            idx += 2;
            continue;
        }
        if current.starts_with('-') {
            idx += 1;
            continue;
        }
        out.push(current.clone());
        idx += 1;
    }
    out
}

pub fn parse_duration_ms(raw: &str) -> Result<u64, RpcError> {
    let text = raw.trim().to_ascii_lowercase();
    if let Some(ms) = text.strip_suffix("ms") {
        return ms
            .trim()
            .parse::<u64>()
            .map_err(|_| RpcError::invalid_params(format!("无效毫秒值：{raw}")));
    }
    if let Some(sec) = text.strip_suffix('s') {
        let value: f64 = sec
            .trim()
            .parse()
            .map_err(|_| RpcError::invalid_params(format!("无效秒值：{raw}")))?;
        return Ok((value.max(0.0) * 1000.0).round() as u64);
    }
    if text.contains(':') {
        let parts: Vec<&str> = text.split(':').collect();
        let mut total_sec = 0u64;
        for part in parts {
            let num = part
                .trim()
                .parse::<u64>()
                .map_err(|_| RpcError::invalid_params(format!("无效时间格式：{raw}")))?;
            total_sec = total_sec * 60 + num;
        }
        return Ok(total_sec * 1000);
    }
    let seconds: f64 = text
        .parse()
        .map_err(|_| RpcError::invalid_params(format!("无效时间值：{raw}")))?;
    Ok((seconds.max(0.0) * 1000.0).round() as u64)
}

fn print_output(data: &Value, flags: &GlobalFlags) {
    if flags.json {
        if flags.pretty {
            println!(
                "{}",
                serde_json::to_string_pretty(data).unwrap_or_else(|_| data.to_string())
            );
        } else {
            println!("{data}");
        }
    } else {
        println!(
            "{}",
            serde_json::to_string_pretty(data).unwrap_or_else(|_| data.to_string())
        );
    }
}

fn print_help() {
    println!(
        r#"spm - SpMusic 命令行与 MCP 桥接工具

用法：
  spm [全局选项] <命令> [参数]

全局选项：
  --json             输出 JSON（供脚本/Agent 使用）
  --pretty           格式化 JSON 输出
  --launch           未运行时自动启动 SpMusic
  --no-launch        未运行时不自动启动
  --url <url>        指定本地 RPC 地址
  --token <token>    指定 Bearer 令牌
  -V, --version      显示版本
  -h, --help         显示帮助

核心命令：
  status | capabilities
  play [<path|url>] [--restart] | pause | toggle | stop | next | prev
  seek <秒|1:30|90s|90000ms> | volume <0..100>
  search <关键词> [--limit N] | tracks [--limit N] [--offset N]
  play-track (--path <p> | --id <id>) [--scope <s>]
  queue [list|add <path...> [--position next|end]|clear|mode --shuffle ... --repeat ...]
  playlist [list|play <name|--source p>|add --source <p> <tracks...>|delete <sources...>]
  stream [list|add <url> [--title t]|remove <ids...>]
  folder [list|add <path>|scan [--full]]
  info [<path>] | lyrics [<path>] | analyze [<path>]
  rate [--path <p>|--id <id>] (--stars 0..5|--like|--dislike|--clear)
  eq [get|set [--enable|--disable] [--preset p] [--gain n] [--bass n] [--treble n] [--speed n]]
  window <show|hide|toggle|lyrics-show|lyrics-hide|lyrics-toggle>
  tags set <path> [--title t] [--artist a] ...       （需开启高风险权限）
  lyrics-embed <path> (--text <lrc> | --file <f>)     （需开启高风险权限）
  delete <path...> [--keep-playlist-entries]          （需开启高风险权限）

AI 集成：
  mcp                                   以 stdio 模式启动 MCP Server
  config print-mcp [--client stdio|http|claude|cursor|codex|cli|dot]
"#
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn play_track_requires_one_explicit_target() {
        for args in [
            vec![], vec!["--id", ""], vec!["--scope", "one"],
            vec!["--id", "a", "--path", "b"], vec!["--path", "a", "--path", "b"],
            vec!["--id", "x", "--unknown"],
        ] {
            let values = args.into_iter().map(String::from).collect::<Vec<_>>();
            assert_eq!(parse_command("play-track", &values).unwrap_err().code, "INVALID_PARAMS");
        }
        let (_, params) = parse_command("play-track", &["--path".into(), "A song.wav".into()]).unwrap();
        assert_eq!(params["path"], "A song.wav");
    }

    #[test]
    fn parses_durations_accurately() {
        assert_eq!(parse_duration_ms("90").unwrap(), 90_000);
        assert_eq!(parse_duration_ms("1.5s").unwrap(), 1_500);
        assert_eq!(parse_duration_ms("1:30").unwrap(), 90_000);
        assert_eq!(parse_duration_ms("1:02:03").unwrap(), 3_723_000);
        assert_eq!(parse_duration_ms("4250ms").unwrap(), 4_250);
    }

    #[test]
    fn parses_core_commands_and_flags() {
        let (flags, rest) = parse_global_flags(&[
            "--json".into(),
            "--no-launch".into(),
            "volume".into(),
            "65".into(),
        ])
        .unwrap();
        assert!(flags.json);
        assert_eq!(flags.auto_launch, Some(false));
        let (action, params) = parse_command(&rest[0], &rest[1..]).unwrap();
        assert_eq!(action, "playback.volume");
        assert!((params["volume"].as_f64().unwrap() - 0.65).abs() < 1e-6);

        let (action, params) = parse_command(
            "delete",
            &["C:\\music\\a.mp3".into(), "--keep-playlist-entries".into()],
        )
        .unwrap();
        assert_eq!(action, "library.tracks.delete");
        assert_eq!(params["keepPlaylistEntries"], true);
    }
}
