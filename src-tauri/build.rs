fn main() {
    // Keep Tauri's Common Controls v6 dependency and opt the Windows host
    // into the segment heap for short-lived artwork and IPC allocations.
    let windows = tauri_build::WindowsAttributes::new().app_manifest(
        r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity
        type="win32"
        name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0"
        processorArchitecture="*"
        publicKeyToken="6595b64144ccf1df"
        language="*"
      />
    </dependentAssembly>
  </dependency>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <heapType xmlns="http://schemas.microsoft.com/SMI/2020/WindowsSettings">SegmentHeap</heapType>
    </windowsSettings>
  </application>
</assembly>"#,
    );
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to build Tauri application resources");

    // Tauri links its Windows resource only into application binaries. Integration
    // tests that construct a real runtime also need Common Controls v6; otherwise
    // TaskDialogIndirect is imported from the legacy comctl32 before tests start.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        // The desktop binaries link app_lib as an rlib. Skip unused MSVC import
        // libraries and export files whose localized creation messages rustc
        // reports as linker warnings.
        if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
            println!("cargo:rustc-link-arg=/NOIMPLIB");
            println!("cargo:rustc-link-arg=/NOEXP");
        }

        let resource =
            std::path::PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR is set by Cargo"))
                .join("resource.lib");
        assert!(
            resource.is_file(),
            "Tauri Windows resource library was not generated: {}",
            resource.display()
        );
        println!("cargo:rustc-link-arg-tests={}", resource.display());
        // Cargo's link-arg-tests covers integration tests only. The lib test
        // harness links this resource explicitly under cfg(test).
        println!(
            "cargo:rustc-link-search=native={}",
            resource.parent().unwrap().display()
        );
    }

    // Android audio output (`rodio` -> `cpal` -> `oboe`) compiles C++ code
    // statically into `libapp_lib.so`. Link NDK's static C++ runtime and ABI
    // so Android's dynamic linker resolves `__cxa_pure_virtual` and C++
    // exception/RTTI symbols cleanly at `System.loadLibrary("app_lib")`.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-lib=c++_static");
        println!("cargo:rustc-link-lib=c++abi");
    }
}
