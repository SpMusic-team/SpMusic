#[tauri::command]
pub(crate) async fn audio_share(
    window: tauri::WebviewWindow,
    paths: Vec<String>,
    title: String,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        tauri::async_runtime::spawn_blocking(move || native::share(window, paths, title))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, paths, title);
        Err("系统分享目前仅支持 Windows".into())
    }
}

#[cfg(target_os = "windows")]
mod native {
    use crate::audio::{
        info::authorized,
        network::{canonical_url, is_stream},
    };
    use std::{cell::RefCell, path::PathBuf, sync::mpsc};
    use tauri::Manager;
    use windows::{
        core::{factory, Interface, HSTRING},
        ApplicationModel::DataTransfer::{
            DataPackage, DataRequestedEventArgs, DataTransferManager,
        },
        Foundation::{Collections::IIterable, EventRegistrationToken, TypedEventHandler, Uri},
        Storage::{IStorageItem, StorageFile},
        Win32::{
            Foundation::HWND,
            System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
            UI::Shell::IDataTransferManagerInterop,
        },
    };

    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            // Paired with the successful RoInitialize on this worker.
            unsafe { RoUninitialize() }
        }
    }

    fn prepare(
        paths: Vec<String>,
        title: &str,
        resolve: impl Fn(&str) -> Result<PathBuf, String>,
    ) -> Result<DataPackage, String> {
        if paths.is_empty() {
            return Err("请选择要分享的歌曲".into());
        }
        let package = DataPackage::new().map_err(native_error)?;
        let title = if title.trim().is_empty() {
            "SpMusic"
        } else {
            title
        };
        package
            .Properties()
            .and_then(|p| p.SetTitle(&title.into()))
            .map_err(native_error)?;
        let mut items = Vec::new();
        let mut links = Vec::new();
        for input in paths {
            if is_stream(&input) {
                links.push(canonical_url(&input).map_err(|e| e.message)?);
            } else {
                let path = resolve(&input)?;
                let path = path.to_string_lossy();
                // StorageFile expects a drive or UNC path, without the Win32 verbatim prefix.
                let path = if let Some(unc) = path.strip_prefix(r"\\?\UNC\") {
                    format!(r"\\{unc}")
                } else {
                    path.strip_prefix(r"\\?\").unwrap_or(&path).to_owned()
                };
                let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path))
                    .and_then(|op| op.get())
                    .map_err(native_error)?;
                items.push(Some(file.cast::<IStorageItem>().map_err(native_error)?));
            }
        }
        if !items.is_empty() {
            let files = IIterable::<IStorageItem>::try_from(items).map_err(native_error)?;
            package
                .SetStorageItems(&files, true)
                .map_err(native_error)?;
        }
        if let [url] = links.as_slice() {
            let uri = Uri::CreateUri(&HSTRING::from(url.as_str())).map_err(native_error)?;
            package.SetWebLink(&uri).map_err(native_error)?;
        }
        if !links.is_empty() {
            package
                .SetText(&HSTRING::from(links.join("\r\n")))
                .map_err(native_error)?;
        }
        Ok(package)
    }

    fn native_error(e: windows::core::Error) -> String {
        format!("Windows 分享失败：{e}")
    }

    // DataRequested can arrive after ShowShareUIForWindow returns. Keep a single
    // subscription on the UI thread and revoke it before the next invocation.
    thread_local! {
        static ACTIVE: RefCell<Option<(DataTransferManager, EventRegistrationToken)>> = const { RefCell::new(None) };
    }

    fn show(hwnd: HWND, package: DataPackage) -> windows::core::Result<()> {
        if let Some((previous, token)) = ACTIVE.take() {
            previous.RemoveDataRequested(token)?;
        }
        let interop: IDataTransferManagerInterop = factory::<DataTransferManager, _>()?;
        // Both calls use the calling WebviewWindow's top-level handle on its UI thread.
        let manager: DataTransferManager = unsafe { interop.GetForWindow(hwnd)? };
        let mut pending = Some(package);
        let handler = TypedEventHandler::<DataTransferManager, DataRequestedEventArgs>::new(
            move |_, args| {
                if let Some(args) = args {
                    let request = args.Request()?;
                    if let Some(package) = pending.take() {
                        if let Err(error) = request.SetData(&package) {
                            tracing::warn!(%error, "Windows share request failed");
                            request.FailWithDisplayText(&"无法分享所选歌曲".into())?;
                        }
                    }
                }
                Ok(())
            },
        );
        let token = manager.DataRequested(&handler)?;
        if let Err(e) = unsafe { interop.ShowShareUIForWindow(hwnd) } {
            let _ = manager.RemoveDataRequested(token);
            return Err(e);
        }
        ACTIVE.set(Some((manager, token)));
        Ok(())
    }

    pub(super) fn share(
        window: tauri::WebviewWindow,
        paths: Vec<String>,
        title: String,
    ) -> Result<(), String> {
        // StorageFile async operations are awaited off the window thread.
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(native_error)?;
        let _apartment = Apartment;
        let package = prepare(paths, &title, |path| authorized(window.app_handle(), path))?;
        let (tx, rx) = mpsc::channel();
        let owner = window.clone();
        window
            .run_on_main_thread(move || {
                let result = owner
                    .hwnd()
                    .map_err(|e| e.to_string())
                    .and_then(|hwnd| show(HWND(hwnd.0 as isize), package).map_err(native_error));
                let _ = tx.send(result);
            })
            .map_err(|e| e.to_string())?;
        rx.recv().map_err(|_| "分享窗口已关闭".to_string())?
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn windows_share_package_contains_files_or_links_without_sending() {
            unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.unwrap();
            let _apartment = Apartment;
            let url = "https://example.org/radio?Key=AbC";
            let package = prepare(vec![url.into()], "Radio", |_| unreachable!()).unwrap();
            let view = package.GetView().unwrap();
            assert_eq!(
                view.GetWebLinkAsync()
                    .unwrap()
                    .get()
                    .unwrap()
                    .AbsoluteUri()
                    .unwrap(),
                url
            );
            assert_eq!(view.GetTextAsync().unwrap().get().unwrap(), url);
            assert!(prepare(
                vec!["https://user:pass@example.org/".into()],
                "",
                |_| unreachable!()
            )
            .is_err());
            assert!(prepare(vec!["unknown.mp3".into()], "", |_| Err("unknown".into())).is_err());
            let file =
                std::env::temp_dir().join(format!("spmusic-share-{}.wav", std::process::id()));
            std::fs::write(&file, b"test").unwrap();
            let package = prepare(vec!["fixture".into()], "Fixture", |_| {
                Ok(file.canonicalize().unwrap())
            })
            .unwrap();
            let files = package
                .GetView()
                .unwrap()
                .GetStorageItemsAsync()
                .unwrap()
                .get()
                .unwrap();
            assert_eq!(files.Size().unwrap(), 1);
            assert_eq!(
                files.GetAt(0).unwrap().Path().unwrap().to_string(),
                file.to_string_lossy()
            );
            std::fs::remove_file(file).unwrap();
        }
    }
}
