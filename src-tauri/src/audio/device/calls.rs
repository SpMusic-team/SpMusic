use super::super::{interruption::Event, runtime::AudioRuntimeRequest};
use std::sync::mpsc::Sender;
use windows::{
    core::{implement, Interface, PCWSTR},
    Win32::{
        Media::Audio::{
            eConsole, IAudioSessionControl2, IAudioSessionManager2, IAudioVolumeDuckNotification,
            IAudioVolumeDuckNotification_Impl, IMMDeviceEnumerator,
        },
        System::Com::CLSCTX_ALL,
    },
};

#[implement(IAudioVolumeDuckNotification)]
struct Calls {
    tx: Sender<AudioRuntimeRequest>,
}

impl Calls {
    fn update(&self, active: bool) {
        let _ = self
            .tx
            .send(AudioRuntimeRequest::Interrupt(Event::Calling(active)));
    }
}

#[allow(non_snake_case)]
impl IAudioVolumeDuckNotification_Impl for Calls {
    fn OnVolumeDuckNotification(&self, _: &PCWSTR, count: u32) -> windows::core::Result<()> {
        self.update(count > 0);
        Ok(())
    }
    fn OnVolumeUnduckNotification(&self, _: &PCWSTR) -> windows::core::Result<()> {
        self.update(false);
        Ok(())
    }
}

pub(super) struct CallWatcher {
    manager: IAudioSessionManager2,
    session: IAudioSessionControl2,
    callback: IAudioVolumeDuckNotification,
}

impl CallWatcher {
    pub(super) unsafe fn register(
        enumerator: &IMMDeviceEnumerator,
        tx: Sender<AudioRuntimeRequest>,
    ) -> windows::core::Result<Self> {
        let endpoint =
            enumerator.GetDefaultAudioEndpoint(windows::Win32::Media::Audio::eRender, eConsole)?;
        let manager: IAudioSessionManager2 = endpoint.Activate(CLSCTX_ALL, None)?;
        let session: IAudioSessionControl2 = manager.GetAudioSessionControl(None, 0)?.cast()?;
        let callback: IAudioVolumeDuckNotification = Calls { tx }.into();
        manager.RegisterDuckNotification(PCWSTR::null(), &callback)?;
        // Apply the configured gain only once, independent of the Windows mixer default.
        if let Err(error) = session.SetDuckingPreference(true) {
            tracing::warn!(%error, "could not opt out of Windows default attenuation");
        }
        Ok(Self {
            manager,
            session,
            callback,
        })
    }
}

impl Drop for CallWatcher {
    fn drop(&mut self) {
        unsafe {
            let _ = self.manager.UnregisterDuckNotification(&self.callback);
            let _ = self.session.SetDuckingPreference(false);
        }
    }
}
