//! Windows x64 ASIO host. The driver owns two non-interleaved output buffers.
//! Registry discovery never activates a driver. COM and teardown stay on one thread.
use super::{
    exclusive::Control,
    preferences::{record, Settings},
    render::{Mode, Pipeline, Result},
};
use std::{
    ffi::c_void as Void,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst},
        mpsc, Arc, Mutex,
    },
    thread,
    time::Duration,
};
use windows::{
    core::{GUID, HSTRING},
    Win32::System::Com::CLSIDFromString,
};
use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
pub(super) fn drivers() -> Vec<String> {
    if !cfg!(target_arch = "x86_64") {
        return vec![];
    }
    let Ok(root) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey("SOFTWARE\\ASIO") else {
        return vec![];
    };
    root.enum_keys()
        .flatten()
        .filter(|k| {
            root.open_subkey(k)
                .and_then(|d| d.get_value::<String, _>("CLSID"))
                .is_ok()
        })
        .collect()
}
type Ptr = *mut Void;
type Action = unsafe extern "system" fn(Ptr) -> i32;
type Pair = unsafe extern "system" fn(Ptr, *mut i32, *mut i32) -> i32;
#[repr(C)]
struct VTable {
    query: usize,
    add_ref: usize,
    release: unsafe extern "system" fn(Ptr) -> u32,
    init: unsafe extern "system" fn(Ptr, Ptr) -> i32,
    name: usize,
    version: usize,
    error: usize,
    start: Action,
    stop: Action,
    channels: Pair,
    latencies: Pair,
    sizes: unsafe extern "system" fn(Ptr, *mut i32, *mut i32, *mut i32, *mut i32) -> i32,
    can_rate: unsafe extern "system" fn(Ptr, f64) -> i32,
    get_rate: unsafe extern "system" fn(Ptr, *mut f64) -> i32,
    set_rate: unsafe extern "system" fn(Ptr, f64) -> i32,
    clocks: usize,
    clock: usize,
    position: usize,
    channel: unsafe extern "system" fn(Ptr, *mut Channel) -> i32,
    create: unsafe extern "system" fn(Ptr, *mut Buffer, i32, i32, *mut Callbacks) -> i32,
    dispose: Action,
    panel: usize,
    future: unsafe extern "system" fn(Ptr, i32, Ptr) -> i32,
    output_ready: Action,
}
#[repr(C, packed(4))]
struct Channel {
    id: i32,
    input: i32,
    active: i32,
    group: i32,
    kind: i32,
    name: [u8; 32],
}
#[repr(C, packed(4))]
struct Buffer {
    input: i32,
    id: i32,
    data: [*mut u8; 2],
}
#[repr(C, packed(4))]
struct Callbacks {
    switch: extern "C" fn(i32, i32),
    rate: extern "C" fn(f64),
    message: extern "C" fn(i32, i32, Ptr, Ptr) -> i32,
    time: usize,
}
#[link(name = "ole32")]
extern "system" {
    fn CoCreateInstance(
        clsid: *const GUID,
        outer: Ptr,
        context: u32,
        iid: *const GUID,
        out: *mut Ptr,
    ) -> i32;
}
struct Driver {
    ptr: Ptr,
    created: bool,
    running: bool,
    dsd: bool,
}
impl Driver {
    fn table(&self) -> &VTable {
        // The class ID is also the IASIO interface ID; the first word is the COM vtable.
        unsafe { &**(self.ptr as *const *const VTable) }
    }
    fn start(&mut self) -> Result<()> {
        check(unsafe { (self.table().start)(self.ptr) }, "启动")?;
        self.running = true;
        Ok(())
    }
    fn stop(&mut self) -> Result<()> {
        if self.running {
            check(unsafe { (self.table().stop)(self.ptr) }, "停止")?;
            self.running = false;
        }
        Ok(())
    }
}
impl Drop for Driver {
    fn drop(&mut self) {
        let _ = self.stop();
        *BRIDGE.lock().unwrap_or_else(|e| e.into_inner()) = None;
        unsafe {
            let table = self.table();
            if self.created {
                (table.dispose)(self.ptr);
            }
            if self.dsd {
                let mut pcm = [0i32; 128];
                (table.future)(self.ptr, 0x23111961, pcm.as_mut_ptr().cast());
            }
            (table.release)(self.ptr);
        }
    }
}
fn check(code: i32, op: &str) -> Result<()> {
    if code != 0 {
        return Err(format!("ASIO {op}失败 ({code})").into());
    }
    Ok(())
}
#[derive(Default)]
struct Progress {
    fault: AtomicBool,
    consumed: AtomicUsize,
    ended: AtomicBool,
}
struct Block {
    channels: [Vec<u8>; 2],
    last: bool,
}
struct Bridge {
    // Only valid between createBuffers and disposeBuffers. Access serialized by BRIDGE.
    addresses: [[usize; 2]; 2],
    length: usize,
    fill: u8,
    ready: mpsc::Receiver<Block>,
    retired: mpsc::SyncSender<Block>,
    progress: Arc<Progress>,
}
static BRIDGE: Mutex<Option<Bridge>> = Mutex::new(None);
static SESSION: Mutex<()> = Mutex::new(());
static RESET: AtomicBool = AtomicBool::new(false);
extern "C" fn switched(index: i32, _: i32) {
    let Ok(mut slot) = BRIDGE.lock() else { return };
    let Some(b) = slot.as_mut() else { return };
    if !(0..=1).contains(&index) {
        b.progress.fault.store(true, SeqCst);
        return;
    }
    let block = b.ready.try_recv().ok();
    for ch in 0..2 {
        let dst = b.addresses[ch][index as usize] as *mut u8;
        // The ASIO buffer index selects a buffer writable only during this callback.
        unsafe {
            if let Some(data) = &block {
                std::ptr::copy_nonoverlapping(data.channels[ch].as_ptr(), dst, b.length);
            } else {
                std::ptr::write_bytes(dst, b.fill, b.length);
            }
        }
    }
    if let Some(block) = block {
        if block.last {
            b.progress.ended.store(true, SeqCst);
        }
        b.progress.consumed.fetch_add(1, SeqCst);
        let _ = b.retired.try_send(block);
    } else if !b.progress.ended.load(SeqCst) {
        b.progress.fault.store(true, SeqCst)
    }
}
extern "C" fn rate_changed(_: f64) {
    RESET.store(true, SeqCst)
}
extern "C" fn message(selector: i32, value: i32, _: Ptr, _: Ptr) -> i32 {
    match selector {
        1 => i32::from(matches!(value, 2..=6)),
        2 => 2,
        3..=6 => {
            RESET.store(true, SeqCst);
            1
        }
        _ => 0,
    }
}
fn write_sample(out: &mut [u8], kind: i32, value: i32) {
    match kind {
        32 => out[0] = ((value >> 24) as u8).reverse_bits(),
        33 => out[0] = (value >> 24) as u8,
        0..=2 => out.copy_from_slice(&value.to_be_bytes()[..out.len()]),
        _ => out.copy_from_slice(&value.to_le_bytes()[4 - out.len()..]),
    }
}
pub(super) fn render(
    pipeline: &mut Pipeline,
    prefs: &Settings,
    state: &Control,
    signal: &mpsc::Sender<std::result::Result<(), String>>,
) -> Result<()> {
    let _session = SESSION.try_lock().map_err(|_| "已有 ASIO 会话")?;
    let name = prefs.text(&format!("{}/ASIO 驱动", prefs.profile()), "");
    if !drivers().iter().any(|s| s == name) {
        return Err("未找到已选择的 64 位 ASIO 驱动".into());
    }
    let key = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(format!("SOFTWARE\\ASIO\\{name}"))?;
    let clsid: String = key.get_value("CLSID")?;
    let id = unsafe { CLSIDFromString(&HSTRING::from(clsid))? };
    let mut ptr = std::ptr::null_mut();
    if unsafe { CoCreateInstance(&id, std::ptr::null_mut(), 1, &id, &mut ptr) } < 0 || ptr.is_null()
    {
        return Err("无法加载 ASIO 驱动".into());
    }
    // Buffer descriptors and callbacks must outlive Driver::drop.
    let mut buffers = [0, 1].map(|id| Buffer {
        input: 0,
        id,
        data: [std::ptr::null_mut(); 2],
    });
    let mut callbacks = Callbacks {
        switch: switched,
        rate: rate_changed,
        message,
        time: 0,
    };
    let mut driver = Driver {
        ptr,
        created: false,
        running: false,
        dsd: false,
    };
    let spec = state.shared.spec;
    let native = spec.mode == Mode::Native;
    let rate = spec.rate as f64 * if native { 8. } else { 1. };
    let mut kinds = [0; 2];
    let mut frames = 0;
    let mut latency = 0;
    unsafe {
        if (driver.table().init)(ptr, std::ptr::null_mut()) == 0 {
            return Err("ASIO 初始化失败".into());
        }
        let mut format = [0i32; 128];
        format[0] = i32::from(native);
        let future = driver.table().future;
        let set = future(ptr, 0x23111961, format.as_mut_ptr().cast());
        if native && set != 0x3f4847a0 {
            return Err("驱动拒绝原生 DSD 模式".into());
        }
        driver.dsd = native;
        format[0] = -1;
        let read = future(ptr, 0x23111983, format.as_mut_ptr().cast());
        if (native && read != 0x3f4847a0) || (read == 0x3f4847a0 && format[0] != i32::from(native))
        {
            return Err("ASIO 格式回读不匹配".into());
        }
        let v = driver.table();
        let (mut inputs, mut outputs) = (0, 0);
        check((v.channels)(ptr, &mut inputs, &mut outputs), "查询通道")?;
        if outputs < 2 {
            return Err("驱动缺少双声道输出".into());
        }
        check((v.can_rate)(ptr, rate), "检测采样率")?;
        let mut current = 0.;
        check((v.get_rate)(ptr, &mut current), "读取采样率")?;
        if current != rate {
            check((v.set_rate)(ptr, rate), "设置采样率")?;
        }
        check((v.get_rate)(ptr, &mut current), "确认采样率")?;
        if current != rate {
            return Err("ASIO 采样率不匹配".into());
        }
        let (mut min, mut max, mut step) = (0, 0, 0);
        check(
            (v.sizes)(ptr, &mut min, &mut max, &mut frames, &mut step),
            "读取缓冲区",
        )?;
        if !(1..=262144).contains(&frames) {
            return Err("ASIO 缓冲区长度异常".into());
        }
        for (id, k) in kinds.iter_mut().enumerate() {
            let mut ch = Channel {
                id: id as i32,
                input: 0,
                active: 0,
                group: 0,
                kind: -1,
                name: [0; 32],
            };
            check((v.channel)(ptr, &mut ch), "查询格式")?;
            *k = ch.kind;
        }
        if kinds[0] != kinds[1] {
            return Err("左右输出格式不一致".into());
        }
        check(
            (v.create)(ptr, buffers.as_mut_ptr(), 2, frames, &mut callbacks),
            "创建缓冲区",
        )?;
        driver.created = true;
        let mut input_delay = 0;
        (driver.table().latencies)(ptr, &mut input_delay, &mut latency);
    }
    let kind = kinds[0];
    let bytes = match kind {
        32 | 33 if native => 1,
        0 | 16 if !native => 2,
        1 | 17 if !native => 3,
        2 | 18 if !native => 4,
        _ => return Err(format!("ASIO 严格模式不支持样本类型 {kind}").into()),
    };
    if bytes * 8 < spec.bits as usize {
        return Err("ASIO 位深不足，禁止降位".into());
    }
    let limit = prefs.text(&prefs.key("采样位数"), "自动");
    if !native && limit != "自动" && limit != format!("{} bit", bytes * 8) {
        return Err("ASIO 样本容器与指定位深不一致".into());
    }
    let frames = frames as usize;
    let length = frames * bytes;
    let addresses = buffers.each_ref().map(|b| b.data.map(|p| p as usize));
    if addresses.iter().flatten().any(|&p| p == 0) {
        return Err("ASIO 返回空缓冲区".into());
    }
    let (tx, rx) = mpsc::sync_channel(16);
    let (back, retired) = mpsc::sync_channel(16);
    let progress = Arc::new(Progress::default());
    RESET.store(false, SeqCst);
    *BRIDGE.lock().unwrap() = Some(Bridge {
        addresses,
        length,
        fill: if native { 0x69 } else { 0 },
        ready: rx,
        retired: back,
        progress: progress.clone(),
    });
    let mut submitted = 0;
    let mut announced = false;
    let mut cursor = 0;
    let mut eof = false;
    let mut drained = None;
    let depth = (spec.rate as usize / frames / 25).clamp(3, 16);
    while !state.stop.load(SeqCst) {
        if RESET.load(SeqCst) || progress.fault.load(SeqCst) {
            return Err("ASIO 缓冲耗尽或设备要求重置，已停止".into());
        }
        let pending = submitted - progress.consumed.load(SeqCst);
        if !eof && pending < depth {
            let mut block = retired.try_recv().unwrap_or_else(|_| Block {
                channels: [vec![0; length], vec![0; length]],
                last: false,
            });
            for i in 0..frames {
                if cursor == pipeline.words.len() {
                    if !pipeline.next((bytes * 8) as u16, (pending * frames + i) as u32)? {
                        for channel in &mut block.channels {
                            channel[i * bytes..].fill(if native { 0x69 } else { 0 });
                        }
                        block.last = true;
                        eof = true;
                        break;
                    }
                    cursor = 0;
                }
                for ch in 0..2 {
                    write_sample(
                        &mut block.channels[ch][i * bytes..(i + 1) * bytes],
                        kind,
                        pipeline.words[cursor + ch],
                    )
                }
                cursor += 2;
            }
            tx.send(block).map_err(|_| "ASIO 输出已关闭")?;
            submitted += 1;
            continue;
        }
        if !announced {
            record(format!(
                "ASIO · {name} · {rate} Hz · {:?} · {frames} 帧",
                spec.mode
            ));
            signal.send(Ok(()))?;
            announced = true
        }
        if state.playing.load(SeqCst) {
            if !driver.running {
                driver.start()?
            }
            if progress.ended.load(SeqCst) {
                let start = drained.get_or_insert_with(std::time::Instant::now);
                if start.elapsed().as_secs_f64()
                    > (latency.max(0) as usize + 2 * frames) as f64 / spec.rate as f64
                {
                    break;
                }
            }
        } else {
            driver.stop()?;
        }
        thread::sleep(Duration::from_micros(500));
    }
    driver.stop()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn callback_copies_only_selected_halves_and_flags_underrun() {
        let _guard = SESSION.lock().unwrap();
        let mut buffers = [[[0u8; 3]; 2]; 2];
        let addresses = buffers
            .each_mut()
            .map(|pair| pair.each_mut().map(|buf| buf.as_mut_ptr() as usize));
        let (tx, ready) = mpsc::sync_channel(2);
        let (retired, rx) = mpsc::sync_channel(2);
        let progress = Arc::new(Progress::default());
        tx.send(Block {
            channels: [vec![1, 2, 3], vec![4, 5, 6]],
            last: false,
        })
        .unwrap();
        *BRIDGE.lock().unwrap() = Some(Bridge {
            addresses,
            length: 3,
            fill: 0x69,
            ready,
            retired,
            progress: progress.clone(),
        });
        switched(1, 0);
        let consumed = progress.consumed.load(SeqCst);
        switched(0, 0);
        *BRIDGE.lock().unwrap() = None;
        assert_eq!(consumed, 1);
        assert!(rx.try_recv().is_ok());
        assert_eq!(buffers, [[[0x69; 3], [1, 2, 3]], [[0x69; 3], [4, 5, 6]]]);
        assert!(progress.fault.load(SeqCst));
    }
    #[test]
    fn planar_samples_preserve_order_and_bit_significance() {
        for (kind, want) in [
            (32, vec![0x82u8.reverse_bits()]),
            (33, vec![0x82]),
            (1, vec![0x82, 2, 3]),
            (17, vec![3, 2, 0x82]),
            (18, vec![4, 3, 2, 0x82]),
        ] {
            let mut out = vec![0; want.len()];
            write_sample(&mut out, kind, 0x82020304u32 as i32);
            assert_eq!(out, want);
        }
    }
}
