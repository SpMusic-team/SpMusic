//! A single in-flight cache writer. The decoder reads a separate file handle;
//! only the writer can publish the verified final pathname.
use super::*;
use std::{
    io::{self as stdio, Read, Seek, SeekFrom},
    sync::{
        atomic::{AtomicU8, Ordering},
        Arc,
    },
    time::Duration,
};
use symphonia::core::io::MediaSource;
static ACTIVE: Mutex<Option<Arc<Transfer>>> = Mutex::new(None);
const BUFFER: u64 = 256 * 1024;
pub(crate) struct Transfer {
    path: PathBuf,
    input: Mutex<Option<fs::File>>,
    state: AtomicU8,
}
pub(crate) fn active(path: &Path) -> Option<Arc<Transfer>> {
    ACTIVE
        .lock()
        .ok()?
        .as_ref()
        .filter(|v| v.path == path)
        .cloned()
}
impl Transfer {
    pub(super) fn new(path: &Path) -> Arc<Self> {
        Arc::new(Self {
            path: path.into(),
            input: Mutex::new(None),
            state: AtomicU8::new(0),
        })
    }
    pub(super) fn attach(self: &Arc<Self>, file: fs::File) {
        *self.input.lock().unwrap() = Some(file);
        *ACTIVE.lock().unwrap() = Some(self.clone());
    }
    pub(super) fn buffered(&self) -> bool {
        self.input
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|f| f.metadata().is_ok_and(|m| m.len() >= BUFFER))
    }
    pub(super) fn finish(&self, ok: bool) {
        self.state.store(if ok { 1 } else { 2 }, Ordering::Release);
        let mut current = ACTIVE.lock().unwrap();
        if current
            .as_ref()
            .is_some_and(|v| std::ptr::eq(v.as_ref(), self))
        {
            *current = None;
        }
    }
    pub(crate) fn wait(&self) {
        while self.state.load(Ordering::Acquire) == 0 {
            std::thread::sleep(Duration::from_millis(25))
        }
    }
    pub(crate) fn reader(
        self: &Arc<Self>,
        status: Arc<audio::network::StreamStatus>,
    ) -> Option<Box<dyn MediaSource>> {
        let file = self.input.lock().ok()?.take()?;
        Some(Box::new(Reader {
            file,
            transfer: self.clone(),
            status,
        }))
    }
}
struct Reader {
    file: fs::File,
    transfer: Arc<Transfer>,
    status: Arc<audio::network::StreamStatus>,
}
impl Read for Reader {
    fn read(&mut self, buf: &mut [u8]) -> stdio::Result<usize> {
        if buf.is_empty() {
            return Ok(0);
        }
        loop {
            let state = self.transfer.state.load(Ordering::Acquire);
            if self.status.cancelled() || state == 2 {
                self.status.fail("外部音频传输中断");
                return Err(stdio::Error::other("source unavailable"));
            }
            let n = self.file.read(buf)?;
            if n > 0 || state == 1 {
                self.status.received(n);
                return Ok(n);
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}
impl Seek for Reader {
    fn seek(&mut self, _: SeekFrom) -> stdio::Result<u64> {
        Err(stdio::ErrorKind::Unsupported.into())
    }
}
impl MediaSource for Reader {
    fn is_seekable(&self) -> bool {
        false
    }
    fn byte_len(&self) -> Option<u64> {
        None
    }
}
