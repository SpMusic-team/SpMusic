use rodio::cpal::{
    self,
    traits::{DeviceTrait, HostTrait},
};
use serde_json::{json, Value};
use std::{
    fs,
    path::PathBuf,
    sync::{LazyLock, Mutex},
};

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Settings(Value);
impl Default for Settings {
    fn default() -> Self {
        Self(json!({}))
    }
}
static SETTINGS: LazyLock<Mutex<Settings>> = LazyLock::new(Default::default);
static HISTORY: Mutex<Vec<String>> = Mutex::new(Vec::new());
pub(super) fn record(msg: String) {
    let mut log = HISTORY.lock().unwrap();
    log.insert(0, msg);
    log.truncate(24)
}
pub(crate) fn direct_enabled() -> bool {
    current().direct()
}

pub(super) fn current() -> Settings {
    SETTINGS.lock().unwrap().clone()
}
impl Settings {
    #[cfg(test)]
    pub fn test(data: Value) -> Self {
        Self(data)
    }
    #[cfg(all(test, windows))]
    pub fn for_endpoint(name: String) -> Self {
        Self(json!({"音频输出/输出设备":"USB DAC","USB DAC/绑定设备":name}))
    }
    pub fn text<'a>(&'a self, key: &str, default: &'a str) -> &'a str {
        self.0[key].as_str().unwrap_or(default)
    }
    pub fn flag(&self, key: &str, default: bool) -> bool {
        self.0[key].as_bool().unwrap_or(default)
    }
    pub fn number(&self, key: &str, default: f64, min: f64, max: f64) -> f64 {
        self.0[key].as_f64().unwrap_or(default).clamp(min, max)
    }
    pub fn profile(&self) -> &str {
        match self.text("音频输出/输出设备", "跟随系统默认") {
            "跟随系统默认" => "系统默认",
            s => s,
        }
    }
    pub fn endpoint(&self) -> Result<&str, String> {
        if self.profile() == "系统默认" {
            return Ok("");
        }
        let name = self.text(&format!("{}/绑定设备", self.profile()), "");
        if name.is_empty() || name == "未绑定" {
            return Err(format!("请先为{}绑定播放设备", self.profile()));
        }
        Ok(name)
    }
    pub fn driver(&self) -> &str {
        self.text(&format!("{}/输出驱动", self.profile()), "自动")
    }
    pub fn key(&self, title: &str) -> String {
        format!("{}/{}/{}", self.profile(), self.driver(), title)
    }
    pub fn strict(&self) -> bool {
        if self.driver() == "WASAPI 共享" {
            return false;
        }
        self.driver() == "WASAPI 独占"
            || self.asio()
            || match self.text(&self.key("极致比特完美"), "自动") {
                "启用" => true,
                "禁用" => false,
                _ => self.flag("比特完美/极致比特完美", false),
            }
    }
    pub fn asio(&self) -> bool {
        self.driver() == "ASIO"
    }
    pub fn float64(&self) -> bool {
        !self.strict()
            && self.driver() != "WASAPI 共享"
            && self.flag("比特完美/64-bit 音频输出链路", false)
    }
    pub fn direct(&self) -> bool {
        self.strict() || self.float64() || self.asio()
    }
    pub fn native_dsd(&self) -> bool {
        self.asio() && self.text(&self.key("DSD 输出"), "关闭") == "原生 DSD"
    }
    pub fn dop_confirmed(&self) -> bool {
        let device = if self.asio() {
            self.text(&format!("{}/ASIO 驱动", self.profile()), "")
        } else {
            self.endpoint().unwrap_or("")
        };
        !device.is_empty()
            && device != "未绑定"
            && self.text(&self.key("DSD 输出"), "关闭") == "DoP"
            && self.text(&self.key("DoP 确认设备"), "") == device
    }
    pub fn gapless(&self) -> bool {
        self.direct() && self.flag("交叉淡入淡出、淡入淡出与无间隙/采样级无缝播放", true)
    }
    pub fn fade_ms(&self, name: &str, default: f64, max: f64) -> u32 {
        self.number(
            &format!("交叉淡入淡出、淡入淡出与无间隙/{name}"),
            default,
            0.,
            max,
        ) as u32
    }
    pub fn automatic(&self, cue: bool) -> u32 {
        if self.direct() || (!cue && self.fade_ms("音轨间静音", 0., 5000.) > 0) {
            return 0;
        }
        let mode = self.text(
            "交叉淡入淡出、淡入淡出与无间隙/自动前进淡入淡出",
            "无淡入淡出",
        );
        if mode == "无淡入淡出" || (cue && mode.contains("除了CUE")) {
            return 0;
        }
        self.fade_ms("交叉淡入淡出的长度", 5000., 15000.)
    }
    pub fn manual(&self) -> u32 {
        match self.text(
            "交叉淡入淡出、淡入淡出与无间隙/手动改变音轨时淡入淡出",
            "短时交叉渐隐",
        ) {
            "短时交叉渐隐" => self.fade_ms("短时手动交叉淡入淡出长度", 400., 1000.),
            "交叉淡入淡出" => self.fade_ms("交叉淡入淡出的长度", 5000., 15000.),
            _ => 0,
        }
    }
    pub fn fallback(&self) -> bool {
        !self.direct()
            && self.profile() != "系统默认"
            && self.text("音频输出高级选项/设备断开时", "暂停播放") == "切回系统默认"
    }
    pub fn device(&self) -> Result<cpal::Device, String> {
        let host = cpal::default_host();
        let name = self.endpoint()?;
        if name.is_empty() {
            return host
                .default_output_device()
                .ok_or("没有可用的默认输出设备".into());
        }
        let mut devices = host
            .output_devices()
            .map_err(|e| e.to_string())?
            .filter(|d| d.name().as_deref().ok() == Some(name));
        let Some(d) = devices.next() else {
            if self.fallback() {
                record(format!("{name} 已断开，切回系统默认"));
                return host
                    .default_output_device()
                    .ok_or("没有默认输出设备".into());
            }
            return Err(format!("设备已断开：{name}"));
        };
        if devices.next().is_some() {
            return Err("存在同名设备，请先在系统中重命名".into());
        }
        Ok(d)
    }
}
fn file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("audio-v1.json"))
}
pub(crate) fn init(app: &tauri::AppHandle) -> Result<(), String> {
    let path = file(app)?;
    if path.try_exists().map_err(|e| e.to_string())? {
        let data: Value = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        if !data.is_object() {
            return Err("音频设置文件格式错误".into());
        }
        *SETTINGS.lock().unwrap() = Settings(data)
    }
    Ok(())
}
#[tauri::command]
pub(crate) fn audio_preferences(
    app: tauri::AppHandle,
    values: Option<Value>,
) -> Result<Value, String> {
    let mut settings = SETTINGS.lock().unwrap();
    if let Some(v) = values {
        let obj = v.as_object().ok_or("无效音频配置")?;
        if obj.len() > 1024
            || obj.iter().any(|(k, x)| {
                k.len() > 256
                    || !(x.is_boolean()
                        || x.is_number()
                        || x.as_str().is_some_and(|s| s.len() < 2048))
            })
        {
            return Err("无效音频配置".into());
        }
        let path = file(&app)?;
        let tmp = path.with_extension("tmp");
        fs::create_dir_all(path.parent().unwrap())
            .and_then(|_| fs::write(&tmp, v.to_string()))
            .and_then(|_| fs::rename(tmp, path))
            .map_err(|e| e.to_string())?;
        *settings = Settings(v);
    }
    Ok(settings.0.clone())
}
// Prime only the first blocks of a local file. No persistent file handle or stale decoder.
#[tauri::command]
pub(crate) async fn audio_preload(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        let path = std::path::Path::new(&path);
        let physical = super::virtual_track::physical(path);
        super::source::validate_existing_file(physical).map_err(|e| e.message)?;
        let mut reader = std::fs::File::open(physical)
            .map_err(|e| e.to_string())?
            .take(2 * 1024 * 1024);
        std::io::copy(&mut reader, &mut std::io::sink()).map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn audio_probe_formats(endpoint: String) -> Result<Vec<String>, String> {
    #[cfg(windows)]
    {
        std::thread::spawn(move || super::exclusive::probe(&endpoint))
            .join()
            .map_err(|_| "设备检测中断".to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = endpoint;
        Err("仅 Windows 支持 WASAPI".into())
    }
}
#[tauri::command]
pub(crate) fn audio_output_info() -> Result<Value, String> {
    let host = cpal::default_host();
    let devices: Vec<_> = host
        .output_devices()
        .map_err(|e| e.to_string())?
        .filter_map(|d| d.name().ok())
        .collect();
    let default = host.default_output_device().and_then(|d| d.name().ok());
    #[cfg(windows)]
    let asio = super::asio::drivers();
    #[cfg(not(windows))]
    let asio: Vec<String> = vec![];
    Ok(
        json!({"asioDrivers":asio,"devices":devices,"default":default,"history":*HISTORY.lock().unwrap(),"exclusive":cfg!(windows)}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dop_requires_exact_binding_and_strict_precedes_float() {
        let mut p = Settings(json!({"音频输出/输出设备":"USB DAC","USB DAC/绑定设备":"TP55","USB DAC/自动/DSD 输出":"DoP","比特完美/极致比特完美":true,"比特完美/64-bit 音频输出链路":true}));
        assert!(!p.dop_confirmed() && !p.float64());
        p.0["USB DAC/自动/DoP 确认设备"] = json!("TP55");
        assert!(p.dop_confirmed());
        p.0["USB DAC/绑定设备"]=json!("another");
        assert!(!p.dop_confirmed());
    }
    #[test]
    fn strict_ignores_auto_fades_and_never_falls_back() {
        let prefs = Settings(
            json!({"比特完美/极致比特完美":true,"音频输出/输出设备":"USB DAC","音频输出高级选项/设备断开时":"切回系统默认","交叉淡入淡出、淡入淡出与无间隙/自动前进淡入淡出":"交叉淡入淡出所有歌曲"}),
        );
        assert!(prefs.strict());
        assert!(!prefs.fallback());
        assert_eq!(prefs.automatic(false), 0);
        assert!(prefs.endpoint().is_err());
    }
    #[test]
    fn profiles_are_driver_scoped() {
        let prefs = Settings(
            json!({"音频输出/输出设备":"蓝牙","蓝牙/自动/极致比特完美":"禁用","蓝牙/绑定设备":"Headset","比特完美/极致比特完美":true}),
        );
        assert!(!prefs.strict());
        assert_eq!(prefs.endpoint().unwrap(), "Headset");
        assert!(Settings(json!({"系统默认/输出驱动":"WASAPI 独占"})).strict());
    }
    #[test]
    fn replay_gain_fallback_is_bounded() {
        let path = std::path::Path::new("absent");
        let mut prefs = Settings(
            json!({"播放增益（RG）/播放增益":"应用增益","播放增益（RG）/无增益信息使用前置放大器":6.}),
        );
        let gain = super::super::metadata::configured_gain(path, &prefs, true);
        assert!((gain - 1.99526).abs() < 0.0001);
        prefs.0["播放增益（RG）/播放增益"] = json!("应用增益/根据峰值防止削波失真");
        assert_eq!(
            super::super::metadata::configured_gain(path, &prefs, true),
            1.
        );
    }
}
