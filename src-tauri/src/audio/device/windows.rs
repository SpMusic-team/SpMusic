use std::{
    sync::{
        atomic::{AtomicBool, Ordering}, Arc,
        mpsc::{self, Sender},
        Mutex,
    },
    thread,
};

use ::windows::{
    core::{implement, GUID, HSTRING, PCWSTR},
    Win32::{
        Devices::DeviceAndDriverInstallation::{
            CM_Get_Device_IDW, CM_Get_Parent, CM_Locate_DevNodeW, CR_SUCCESS, CM_LOCATE_DEVNODE_NORMAL,
        },
        Media::Audio::{
            eRender, EDataFlow, ERole, IMMDeviceEnumerator, IMMNotificationClient,
            IMMNotificationClient_Impl, MMDeviceEnumerator, DEVICE_STATE, DEVICE_STATE_ACTIVE,
            Headphones, Headset, PKEY_AudioEndpoint_FormFactor,
        },
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
            COINIT_MULTITHREADED, STGM_READ,
        },
        UI::Shell::PropertiesSystem::PROPERTYKEY,
    },
};

use super::{AudioDeviceEvent, AudioDeviceWatcherHandle, Endpoint, EndpointKind, EndpointSnapshot};

#[implement(IMMNotificationClient)]
struct WindowsAudioDeviceNotificationClient {
    tx: Sender<AudioDeviceEvent>,
    default_output_device_id: Mutex<Option<String>>,
    rebind: Arc<AtomicBool>,
}

impl WindowsAudioDeviceNotificationClient {
    fn notify(&self, event: AudioDeviceEvent, event_type: &'static str) {
        tracing::info!(
            operation = "audio.device.changed",
            backend = "windows",
            event_type,
            "received Windows audio device event",
        );
        self.rebind.store(true, Ordering::Release);
        if self.tx.send(event).is_err() {
            tracing::warn!(
                operation = "audio.device.changed",
                backend = "windows",
                event_type,
                "audio device event receiver closed",
            );
        }
    }

    fn update_default_output_device(&self, device_id: Option<String>) -> bool {
        let mut current = self
            .default_output_device_id
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if *current == device_id {
            return false;
        }

        *current = device_id;
        true
    }

    fn mark_default_output_unavailable(&self, device_id: &str) -> bool {
        let mut current = self
            .default_output_device_id
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if current.as_deref() != Some(device_id) {
            return false;
        }

        *current = None;
        true
    }
}

#[allow(non_snake_case)]
impl IMMNotificationClient_Impl for WindowsAudioDeviceNotificationClient {
    fn OnDeviceStateChanged(
        &self,
        pwstrdeviceid: &PCWSTR,
        dwnewstate: DEVICE_STATE,
    ) -> windows::core::Result<()> {
        let _ = self.tx.send(AudioDeviceEvent::EndpointListChanged);
        if dwnewstate == DEVICE_STATE_ACTIVE {
            tracing::trace!(
                operation = "audio.device.changed",
                backend = "windows",
                event_type = "state_changed",
                "ignored active audio endpoint state",
            );
            return Ok(());
        }

        if let Some(device_id) = borrowed_device_id(pwstrdeviceid) {
            if self.mark_default_output_unavailable(&device_id) {
                self.notify(
                    AudioDeviceEvent::DefaultOutputUnavailable,
                    "default_output_unavailable",
                );
            } else {
                tracing::trace!(
                    operation = "audio.device.changed",
                    backend = "windows",
                    event_type = "state_changed",
                    "ignored state change for a non-default audio endpoint",
                );
            }
        }
        Ok(())
    }

    fn OnDeviceAdded(&self, _pwstrdeviceid: &PCWSTR) -> windows::core::Result<()> {
        let _ = self.tx.send(AudioDeviceEvent::EndpointListChanged);
        // A newly enumerated endpoint does not affect the stream unless Windows also
        // promotes it to the default eRender/eConsole endpoint. That promotion has
        // its own OnDefaultDeviceChanged callback.
        tracing::trace!(
            operation = "audio.device.changed",
            backend = "windows",
            event_type = "added",
            "ignored audio endpoint addition",
        );
        Ok(())
    }

    fn OnDeviceRemoved(&self, pwstrdeviceid: &PCWSTR) -> windows::core::Result<()> {
        let _ = self.tx.send(AudioDeviceEvent::EndpointListChanged);
        if let Some(device_id) = borrowed_device_id(pwstrdeviceid) {
            if self.mark_default_output_unavailable(&device_id) {
                self.notify(
                    AudioDeviceEvent::DefaultOutputUnavailable,
                    "default_output_removed",
                );
            } else {
                tracing::trace!(
                    operation = "audio.device.changed",
                    backend = "windows",
                    event_type = "removed",
                    "ignored removal of a non-default audio endpoint",
                );
            }
        }
        Ok(())
    }

    fn OnDefaultDeviceChanged(
        &self,
        flow: EDataFlow,
        role: ERole,
        pwstrdefaultdeviceid: &PCWSTR,
    ) -> windows::core::Result<()> {
        // CPAL's WASAPI backend opens the eRender/eConsole endpoint. Windows emits
        // one callback per ERole, so accepting every render role would process one
        // physical switch multiple times and communications-only changes would
        // unnecessarily interrupt music playback.
        if flow == eRender && role == ::windows::Win32::Media::Audio::eConsole {
            let device_id = borrowed_device_id(pwstrdefaultdeviceid);
            if self.update_default_output_device(device_id) {
                self.notify(
                    AudioDeviceEvent::DefaultOutputChanged,
                    "default_output_changed",
                );
            } else {
                tracing::trace!(
                    operation = "audio.device.changed",
                    backend = "windows",
                    event_type = "default_output_changed",
                    "ignored duplicate default output callback",
                );
            }
        } else {
            tracing::trace!(
                operation = "audio.device.changed",
                backend = "windows",
                event_type = "default_device_changed",
                "ignored default device callback outside eRender/eConsole",
            );
        }
        Ok(())
    }

    fn OnPropertyValueChanged(
        &self,
        _pwstrdeviceid: &PCWSTR,
        _key: &PROPERTYKEY,
    ) -> windows::core::Result<()> {
        // Endpoint properties and system/device volume can change while the
        // underlying output stream remains valid. Treating these notifications as
        // device interruptions causes visible, incorrect playback pauses.
        tracing::trace!(
            operation = "audio.device.changed",
            backend = "windows",
            event_type = "property_changed",
            "ignored audio endpoint property change",
        );
        Ok(())
    }
}

fn borrowed_device_id(device_id: &PCWSTR) -> Option<String> {
    if device_id.is_null() {
        return None;
    }

    // SAFETY: IMMNotificationClient guarantees that the callback's device ID is
    // a valid null-terminated string for the duration of the callback.
    unsafe { device_id.to_string().ok() }
}

unsafe fn current_default_output_device_id(enumerator: &IMMDeviceEnumerator) -> Option<String> {
    let device = enumerator
        .GetDefaultAudioEndpoint(eRender, ::windows::Win32::Media::Audio::eConsole)
        .ok()?;
    let device_id = device.GetId().ok()?;
    let result = device_id.to_string().ok();
    CoTaskMemFree(Some(device_id.as_ptr().cast()));
    result
}

fn transport(instance_id: &str) -> Option<EndpointKind> {
    let mut node = 0;
    let id = HSTRING::from(instance_id);
    unsafe {
        if CM_Locate_DevNodeW(&mut node, &id, CM_LOCATE_DEVNODE_NORMAL) != CR_SUCCESS {
            return None;
        }
        for _ in 0..32 {
            let mut buffer = [0; 512];
            if CM_Get_Device_IDW(node, &mut buffer, 0) != CR_SUCCESS {
                return None;
            }
            let id = String::from_utf16_lossy(buffer.split(|value| *value == 0).next()?);
            let bus = id.split('\\').next()?;
            if bus.starts_with("BTH") || bus.starts_with("BLUETOOTH") {
                return Some(EndpointKind::Bluetooth);
            }
            if bus == "USB" {
                return Some(EndpointKind::Usb);
            }
            let mut parent = 0;
            if CM_Get_Parent(&mut parent, node, 0) != CR_SUCCESS {
                break;
            }
            node = parent;
        }
    }
    None
}

unsafe fn read_endpoints(enumerator: &IMMDeviceEnumerator) -> windows::core::Result<EndpointSnapshot> {
    const FRIENDLY_NAME: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0),
        pid: 14,
    };
    const INSTANCE_ID: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0x78c34fc8_104a_4aca_9ea4_524d52996e57),
        pid: 256,
    };
    let devices = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
    let mut active = Vec::new();
    for index in 0..devices.GetCount()? {
        let device = devices.Item(index)?;
        let pointer = device.GetId()?;
        let id = pointer.to_string();
        CoTaskMemFree(Some(pointer.as_ptr().cast()));
        let id = id?;
        let store = device.OpenPropertyStore(STGM_READ)?;
        let name = store.GetValue(&FRIENDLY_NAME).map(|v| v.to_string()).unwrap_or_default();
        let instance_id = store.GetValue(&INSTANCE_ID).map(|v| v.to_string())
            .unwrap_or_else(|_| format!(r"SWD\MMDEVAPI\{id}"));
        let form = store.GetValue(&PKEY_AudioEndpoint_FormFactor).ok()
            .and_then(|value| u32::try_from(&value).ok());
        let kind = transport(&instance_id).unwrap_or_else(|| {
            if form == Some(Headphones.0 as u32) || form == Some(Headset.0 as u32) {
                EndpointKind::Wired
            } else {
                EndpointKind::Other
            }
        });
        active.push(Endpoint { id, name, kind });
    }
    Ok(EndpointSnapshot { default_id: current_default_output_device_id(enumerator), active })
}

pub(in crate::audio) fn endpoint_snapshot() -> Option<EndpointSnapshot> {
    unsafe {
        if let Err(error) = CoInitializeEx(None, COINIT_MULTITHREADED).ok() {
            tracing::warn!(%error, "audio endpoint classification COM initialization failed");
            return None;
        }
        let result = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
            .and_then(|enumerator| read_endpoints(&enumerator));
        CoUninitialize();
        result.map_err(|error| tracing::warn!(%error, "failed to read active audio endpoints")).ok()
    }
}

pub(super) fn start_audio_device_watcher(
    tx: Sender<AudioDeviceEvent>,
    runtime: Sender<crate::audio::runtime::AudioRuntimeRequest>,
) -> Result<AudioDeviceWatcherHandle, String> {
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let join_handle = thread::spawn(move || {
        tracing::info!(
            operation = "audio.device.watcher.run",
            backend = "windows",
            "Windows audio device watcher thread starting",
        );
        let init_result = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok() }
            .map_err(|error| format!("CoInitializeEx failed: {error}"));

        if let Err(error) = init_result {
            tracing::warn!(
                operation = "audio.device.watcher.run",
                backend = "windows",
                error = %error,
                "Windows audio device watcher COM init failed",
            );
            let _ = ready_tx.send(Err(error));
            return;
        }

        let run_result = (|| unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|error| {
                    format!("CoCreateInstance(MMDeviceEnumerator) failed: {error}")
                })?;
            let default_output_device_id = current_default_output_device_id(&enumerator);
            if let Ok(snapshot) = read_endpoints(&enumerator) {
                let _ = tx.send(AudioDeviceEvent::EndpointBaseline(snapshot));
            }
            let rebind = Arc::new(AtomicBool::new(false));
            let callback: IMMNotificationClient = WindowsAudioDeviceNotificationClient {
                tx,
                rebind: rebind.clone(),
                default_output_device_id: Mutex::new(default_output_device_id),
            }
            .into();

            enumerator
                .RegisterEndpointNotificationCallback(&callback)
                .map_err(|error| format!("RegisterEndpointNotificationCallback failed: {error}"))?;
            tracing::info!(
                operation = "audio.device.watcher.run",
                backend = "windows",
                "Windows audio device watcher registered",
            );
            let _ = ready_tx.send(Ok(()));

            let register = || super::calls::CallWatcher::register(&enumerator, runtime.clone())
                .map_err(|error| tracing::warn!(%error, "communication notifications unavailable")).ok();
            let mut watcher = register();
            while let Err(mpsc::RecvTimeoutError::Timeout) = stop_rx.recv_timeout(std::time::Duration::from_secs(1)) {
                if rebind.swap(false, Ordering::AcqRel) {
                    drop(watcher);
                    let _ = runtime.send(crate::audio::runtime::AudioRuntimeRequest::Interrupt(
                        crate::audio::interruption::Event::Calling(false)));
                    watcher = register();
                }
            }
            drop(watcher);

            if let Err(error) = enumerator.UnregisterEndpointNotificationCallback(&callback) {
                tracing::warn!(
                    operation = "audio.device.watcher.run",
                    backend = "windows",
                    error = %error,
                    "failed to unregister Windows audio device watcher",
                );
            }

            Ok::<(), String>(())
        })();

        if let Err(error) = run_result {
            tracing::warn!(
                operation = "audio.device.watcher.run",
                backend = "windows",
                error = %error,
                "Windows audio device watcher failed",
            );
            let _ = ready_tx.send(Err(error));
        }

        unsafe {
            CoUninitialize();
        }
        tracing::info!(
            operation = "audio.device.watcher.run",
            backend = "windows",
            "Windows audio device watcher thread stopped",
        );
    });

    match ready_rx.recv() {
        Ok(Ok(())) => Ok(AudioDeviceWatcherHandle::new(stop_tx, join_handle)),
        Ok(Err(error)) => {
            let _ = stop_tx.send(());
            let _ = join_handle.join();
            Err(error)
        }
        Err(error) => {
            let _ = stop_tx.send(());
            let _ = join_handle.join();
            Err(format!(
                "Windows audio device watcher failed to initialize: {error}"
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn notification_client(
        initial_device_id: Option<&str>,
    ) -> WindowsAudioDeviceNotificationClient {
        let (tx, _rx) = mpsc::channel();
        WindowsAudioDeviceNotificationClient {
            tx,
            rebind: Arc::new(AtomicBool::new(false)),
            default_output_device_id: Mutex::new(initial_device_id.map(str::to_owned)),
        }
    }

    #[test]
    fn default_output_tracker_suppresses_duplicate_role_notifications() {
        let client = notification_client(Some("device-a"));

        assert!(!client.update_default_output_device(Some("device-a".to_string())));
        assert!(client.update_default_output_device(Some("device-b".to_string())));
        assert!(!client.update_default_output_device(Some("device-b".to_string())));
    }

    #[test]
    fn endpoint_unavailability_only_matches_the_current_default_output() {
        let client = notification_client(Some("default-output"));

        assert!(!client.mark_default_output_unavailable("microphone"));
        assert!(!client.mark_default_output_unavailable("other-output"));
        assert!(client.mark_default_output_unavailable("default-output"));
        assert!(!client.mark_default_output_unavailable("default-output"));
    }
}
