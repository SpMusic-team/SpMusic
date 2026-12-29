//! RGB8 playlist downsampling. Keep image's Lanczos3 sampling positions,
//! summation order and rounding so existing thumbnails remain interchangeable.
use image::{RgbImage, RgbaImage};

/// Scan JPEG markers without allocating or running jpeg-decoder's full header
/// parser. Accepts only 8-bit 3-component baseline sequential DCT (SOF0) frames
/// whose dimensions match `expected_size`.
fn is_sequential_rgb24_jpeg(bytes: &[u8], expected_size: (u32, u32)) -> bool {
    if bytes.len() < 4 || bytes[0] != 0xff || bytes[1] != 0xd8 {
        return false;
    }
    let mut i = 2usize;
    while i < bytes.len() {
        // Find marker prefix 0xFF and skip fill bytes.
        if bytes[i] != 0xff {
            return false;
        }
        while i < bytes.len() && bytes[i] == 0xff {
            i += 1;
        }
        if i >= bytes.len() {
            return false;
        }
        let marker = bytes[i];
        i += 1;
        match marker {
            // Standalone markers with no length field.
            0x01 | 0xd0..=0xd7 => continue,
            // EOI or SOS before SOF0.
            0xd9 | 0xda => return false,
            // Start of Frame markers: only accept SOF0 (0xC0).
            0xc0 => {
                if i + 8 > bytes.len() {
                    return false;
                }
                let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
                let precision = bytes[i + 2];
                let height = u32::from(u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]));
                let width = u32::from(u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]));
                let components = bytes[i + 7];
                return seg_len >= 8 + usize::from(components) * 3
                    && i + seg_len <= bytes.len()
                    && precision == 8
                    && components == 3
                    && (width, height) == expected_size;
            }
            0xc1..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf => return false,
            // Stuffed zero or invalid marker.
            0x00 => return false,
            // Any other segment carries a 2-byte big-endian length including itself.
            _ => {
                if i + 2 > bytes.len() {
                    return false;
                }
                let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
                if seg_len < 2 || i + seg_len > bytes.len() {
                    return false;
                }
                i += seg_len;
            }
        }
    }
    false
}

#[cfg(windows)]
mod wic_com {
    use windows::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED,
    };

    struct ComApartment(bool);

    impl Drop for ComApartment {
        fn drop(&mut self) {
            if self.0 {
                // SAFETY: balances the single successful CoInitializeEx on this thread.
                unsafe { CoUninitialize() }
            }
        }
    }

    thread_local! {
        static MTA_GUARD: ComApartment = {
            // SAFETY: initializes COM MTA once per worker thread and uninitializes on exit.
            // RPC_E_CHANGED_MODE (or any failure) leaves the thread untouched and returns false.
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            ComApartment(hr.is_ok())
        };
    }

    pub(super) fn ensure_mta() -> bool {
        MTA_GUARD.with(|guard| guard.0)
    }

    pub(super) fn imaging_factory() -> Option<windows::Win32::Graphics::Imaging::IWICImagingFactory> {
        use windows::Win32::Graphics::Imaging::{CLSID_WICImagingFactory, IWICImagingFactory};
        use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
        if !ensure_mta() {
            return None;
        }
        thread_local! {
            static FACTORY: Option<IWICImagingFactory> = unsafe {
                CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER).ok()
            };
        }
        FACTORY.with(|f| f.clone())
    }
}

/// Fast pre-check for baseline SOF0 RGB24 JPEGs without EXIF orientation.
/// Returns `Some((width, height))` only when no APP1 `Exif\0\0` segment exists,
/// so callers can bypass `image::ImageReader` safely without losing rotation.
#[cfg(windows)]
pub(super) fn probe_sequential_rgb24_jpeg_no_exif(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 4 || bytes[0] != 0xff || bytes[1] != 0xd8 {
        return None;
    }
    let mut i = 2usize;
    let mut dims: Option<(u32, u32)> = None;
    while i < bytes.len() {
        if bytes[i] != 0xff {
            return None;
        }
        while i < bytes.len() && bytes[i] == 0xff {
            i += 1;
        }
        if i >= bytes.len() {
            return None;
        }
        let marker = bytes[i];
        i += 1;
        match marker {
            0x01 | 0xd0..=0xd7 => continue,
            0xd9 | 0xda => return dims,
            0xc0 => {
                if i + 8 > bytes.len() {
                    return None;
                }
                let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
                let precision = bytes[i + 2];
                let height = u32::from(u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]));
                let width = u32::from(u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]));
                let components = bytes[i + 7];
                if seg_len < 8 + usize::from(components) * 3
                    || i + seg_len > bytes.len()
                    || precision != 8
                    || components != 3
                    || width == 0
                    || height == 0
                {
                    return None;
                }
                dims = Some((width, height));
                i += seg_len;
            }
            0xc1..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf | 0x00 => return None,
            0xe1 => {
                if i + 2 > bytes.len() {
                    return None;
                }
                let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
                if seg_len < 2 || i + seg_len > bytes.len() {
                    return None;
                }
                // Any EXIF APP1 falls back to ImageReader for exact orientation handling.
                if seg_len >= 8 && &bytes[i + 2..i + 8] == b"Exif\0\0" {
                    return None;
                }
                i += seg_len;
            }
            _ => {
                if i + 2 > bytes.len() {
                    return None;
                }
                let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
                if seg_len < 2 || i + seg_len > bytes.len() {
                    return None;
                }
                i += seg_len;
            }
        }
    }
    None
}

/// Ask the Windows JPEG codec for a reduced frame. Never charge a full-size
/// fallback against a reduced reservation. The caller retries separately.
#[cfg(windows)]
pub(super) fn native_scaled_jpeg(
    bytes: &[u8],
    size: (u32, u32),
    edge: u32,
) -> Option<(RgbImage, bool, super::FrameReservation<'static>)> {
    native_scaled_jpeg_inner(bytes, size, edge, false)
}

#[cfg(windows)]
pub(super) fn native_scaled_jpeg_preverified(
    bytes: &[u8],
    size: (u32, u32),
    edge: u32,
) -> Option<(RgbImage, bool, super::FrameReservation<'static>)> {
    native_scaled_jpeg_inner(bytes, size, edge, true)
}

#[cfg(windows)]
fn native_scaled_jpeg_inner(
    bytes: &[u8],
    size: (u32, u32),
    edge: u32,
    preverified: bool,
) -> Option<(RgbImage, bool, super::FrameReservation<'static>)> {
    use windows::core::Interface;
    use windows::Win32::Graphics::Imaging::{
        GUID_ContainerFormatJpeg, GUID_WICPixelFormat24bppBGR, GUID_WICPixelFormat24bppRGB,
        IWICBitmapDecoder, IWICBitmapSourceTransform, WICBitmapTransformRotate0,
        WICDecodeMetadataCacheOnDemand,
    };

    let longest = size.0.max(size.1);
    if !matches!(edge, 128 | 256)
        || !(edge * 2..=super::MAX_SOURCE_EDGE).contains(&longest)
        || bytes.len() > 2 * 1024 * 1024
        || (!preverified && (!bytes.starts_with(&[0xff, 0xd8]) || !bytes.ends_with(&[0xff, 0xd9])))
    {
        return None;
    }
    if !preverified && !is_sequential_rgb24_jpeg(bytes, size) {
        return None;
    }
    let divisor = if longest >= edge * 8 {
        8
    } else if longest >= edge * 4 {
        4
    } else {
        2
    };
    let expected = (size.0.div_ceil(divisor), size.1.div_ceil(divisor));
    let length = expected.0.checked_mul(expected.1)?.checked_mul(3)?;
    // Above the original WIC range, preserve the portable decoder's
    // sampling density. It asks for at least 4x the destination edge
    // and only runs for frames of at least 16 MiB.
    if longest > 4096
        && (expected.0.max(expected.1) < edge * 4
            || u64::from(size.0) * u64::from(size.1) * 3 < 16 * 1024 * 1024)
    {
        return None;
    }
    // Large baseline JPEGs may use the same bounded 1/8 IDCT as the
    // portable path. The decoder must agree on the exact reduced size
    // before CopyPixels; never request a full-size WIC frame here.
    if expected.0.max(expected.1) > 2048 || u64::from(length) > super::PLAYLIST_LIGHT_FRAME_BUDGET {
        return None;
    }
    let factory = wic_com::imaging_factory()?;
    // Acquire on the light gate; IWICStream::InitializeFromMemory avoids copying `bytes`.
    let mut reservation = super::PLAYLIST_LIGHT_FRAME_GATE
        .get_or_init(super::FrameBudget::default)
        .acquire_light(u64::from(length));

    // SAFETY: COM MTA is initialized for the lifetime of this worker thread.
    // `stream` borrows `bytes` strictly for the duration of this synchronous call
    // and all COM objects drop before returning.
    let (pixels, is_bgr) = unsafe {
        let stream = factory.CreateStream().ok()?;
        stream.InitializeFromMemory(bytes).ok()?;
        let decoder: IWICBitmapDecoder = factory
            .CreateDecoder(&GUID_ContainerFormatJpeg, std::ptr::null())
            .ok()?;
        decoder
            .Initialize(&stream, WICDecodeMetadataCacheOnDemand)
            .ok()?;
        let frame = decoder.GetFrame(0).ok()?;
        let (mut w, mut h) = (0, 0);
        frame.GetSize(&mut w, &mut h).ok()?;
        if (w, h) != size || frame.GetPixelFormat().ok()? != GUID_WICPixelFormat24bppBGR {
            return None;
        }
        let transform: IWICBitmapSourceTransform = frame.cast().ok()?;
        (w, h) = expected;
        transform.GetClosestSize(&mut w, &mut h).ok()?;
        let mut format = GUID_WICPixelFormat24bppBGR;
        transform.GetClosestPixelFormat(&mut format).ok()?;
        let is_bgr = if format == GUID_WICPixelFormat24bppBGR {
            true
        } else if format == GUID_WICPixelFormat24bppRGB {
            false
        } else {
            return None;
        };
        if (w, h) != expected {
            return None;
        }
        let mut pixels = vec![0; length as usize];
        transform
            .CopyPixels(
                std::ptr::null(),
                w,
                h,
                &format,
                WICBitmapTransformRotate0,
                w * 3,
                &mut pixels,
            )
            .ok()?;
        (RgbImage::from_raw(w, h, pixels)?, is_bgr)
    };
    reservation.reduce_to(u64::from(length));
    Some((pixels, is_bgr, reservation))
}

/// Encode an RGB8 or BGR8 playlist thumbnail with the Windows native WIC JPEG encoder.
/// Falls back to `None` if COM/WIC fails so the caller can use `image`'s encoder.
#[cfg(all(windows, test))]
pub(super) fn native_encode_jpeg(rgb: &RgbImage, quality: u8) -> Option<Vec<u8>> {
    native_encode_jpeg_with_order(rgb, quality, false)
}

#[cfg(windows)]
pub(super) fn native_encode_jpeg_with_order(
    pixels: &RgbImage,
    quality: u8,
    is_bgr: bool,
) -> Option<Vec<u8>> {
    use windows::core::{w, PWSTR, VARIANT};
    use windows::Win32::Graphics::Imaging::{
        GUID_ContainerFormatJpeg, GUID_WICPixelFormat24bppBGR, GUID_WICPixelFormat24bppRGB,
        IWICBitmapEncoder, IWICBitmapFrameEncode, WICBitmapEncoderNoCache,
        WICJpegYCrCbSubsampling444,
    };
    use windows::Win32::System::Com::StructuredStorage::{IPropertyBag2, PROPBAG2};
    use windows::Win32::System::Com::{
        STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET,
    };
    use windows::Win32::UI::Shell::SHCreateMemStream;

    let (w, h) = pixels.dimensions();
    if w == 0 || h == 0 || w > 4096 || h > 4096 {
        return None;
    }
    let stride = w.checked_mul(3)?;
    let byte_len = stride.checked_mul(h)? as usize;
    if pixels.as_raw().len() != byte_len {
        return None;
    }
    let factory = wic_com::imaging_factory()?;
    let quality_f32 = (f32::from(quality.clamp(1, 100))) / 100.0;

    // SAFETY: COM MTA is initialized for this worker thread; all interfaces
    // and buffers live only on this thread for the duration of this call.
    let encoded = unsafe {
        let stream = SHCreateMemStream(None)?;
        let encoder: IWICBitmapEncoder = factory
            .CreateEncoder(&GUID_ContainerFormatJpeg, std::ptr::null())
            .ok()?;
        encoder
            .Initialize(&stream, WICBitmapEncoderNoCache)
            .ok()?;
        let mut frame: Option<IWICBitmapFrameEncode> = None;
        let mut bag: Option<IPropertyBag2> = None;
        encoder.CreateNewFrame(&mut frame, &mut bag).ok()?;
        let frame = frame?;
        let bag = bag?;
        let mut options = [PROPBAG2::default(), PROPBAG2::default()];
        options[0].pstrName = PWSTR::from_raw(w!("ImageQuality").as_ptr().cast_mut());
        options[1].pstrName = PWSTR::from_raw(w!("JpegYCrCbSubsampling").as_ptr().cast_mut());
        let values = [
            VARIANT::from(quality_f32),
            VARIANT::from(WICJpegYCrCbSubsampling444.0 as u8),
        ];
        bag.Write(2, options.as_ptr(), values.as_ptr()).ok()?;
        frame.Initialize(&bag).ok()?;
        frame.SetSize(w, h).ok()?;
        let mut format = if is_bgr {
            GUID_WICPixelFormat24bppBGR
        } else {
            GUID_WICPixelFormat24bppRGB
        };
        frame.SetPixelFormat(&mut format).ok()?;
        let input_matches = (is_bgr && format == GUID_WICPixelFormat24bppBGR)
            || (!is_bgr && format == GUID_WICPixelFormat24bppRGB);
        if input_matches {
            frame.WritePixels(h, stride, pixels.as_raw()).ok()?;
        } else if format == GUID_WICPixelFormat24bppBGR || format == GUID_WICPixelFormat24bppRGB {
            let mut swapped = pixels.as_raw().clone();
            for pixel in swapped.chunks_exact_mut(3) {
                pixel.swap(0, 2);
            }
            frame.WritePixels(h, stride, &swapped).ok()?;
        } else {
            return None;
        }
        frame.Commit().ok()?;
        encoder.Commit().ok()?;

        let mut stat = STATSTG::default();
        stream.Stat(&mut stat, STATFLAG_NONAME).ok()?;
        let len = usize::try_from(stat.cbSize).ok()?;
        if len < 4 || len > 16 * 1024 * 1024 {
            return None;
        }
        let mut pos = 0u64;
        stream.Seek(0, STREAM_SEEK_SET, Some(&mut pos)).ok()?;
        let mut out = vec![0u8; len];
        let mut read = 0u32;
        stream
            .Read(
                out.as_mut_ptr().cast(),
                u32::try_from(len).ok()?,
                Some(&mut read),
            )
            .ok()
            .ok()?;
        if read as usize != len {
            return None;
        }
        out
    };
    if !encoded.starts_with(&[0xff, 0xd8]) || !encoded.ends_with(&[0xff, 0xd9]) {
        return None;
    }
    Some(encoded)
}

/// Match thumbnail_exact for integer RGBA or RGB blocks without keeping the
/// source frame resident alongside the result. Call only after source validation.
fn reduce_png_blocks<const CHANNELS: usize>(
    reader: &mut png::Reader<std::io::Cursor<&[u8]>>,
    size: (u32, u32),
    pre: (u32, u32),
    factor: u32,
) -> Option<Vec<u8>> {
    let width = pre.0 as usize;
    let factor_usize = factor as usize;
    let out_len = width.checked_mul(pre.1 as usize)?.checked_mul(CHANNELS)?;
    // Complete 2x2 blocks have a constant divisor and no edge taps. Keep
    // just the first scanline while the PNG reader produces its partner.
    // Straight RGB(A) channels use the same half-up rounding as below.
    if factor == 2 && size == (pre.0 * 2, pre.1 * 2) {
        let stride = width * CHANNELS;
        let mut first = vec![0u8; stride * 2];
        let mut reduced = vec![0u8; out_len];
        for dest in reduced.chunks_exact_mut(stride) {
            let row = reader.next_row().ok()??;
            if row.data().len() != first.len() {
                return None;
            }
            first.copy_from_slice(row.data());
            let second = reader.next_row().ok()??;
            if second.data().len() != first.len() {
                return None;
            }
            for ((out, top), bottom) in dest
                .chunks_exact_mut(CHANNELS)
                .zip(first.chunks_exact(2 * CHANNELS))
                .zip(second.data().chunks_exact(2 * CHANNELS))
            {
                for c in 0..CHANNELS {
                    let sum = u16::from(top[c])
                        + u16::from(top[c + CHANNELS])
                        + u16::from(bottom[c])
                        + u16::from(bottom[c + CHANNELS]);
                    out[c] = ((sum + 2) / 4) as u8;
                }
            }
        }
        reader.finish().ok()?;
        return Some(reduced);
    }
    let mut reduced = Vec::with_capacity(out_len);
    let mut sums = vec![[0u32; CHANNELS]; width];
    let expected_row_len = size.0 as usize * CHANNELS;
    let mut rows_remaining = size.1 as usize;
    for _ in 0..pre.1 {
        let block_h = rows_remaining.min(factor_usize);
        rows_remaining -= block_h;
        sums.fill([0u32; CHANNELS]);
        for _ in 0..block_h {
            let row = reader.next_row().ok()??;
            if row.data().len() != expected_row_len {
                return None;
            }
            for (sum, block) in sums
                .iter_mut()
                .zip(row.data().chunks(factor_usize * CHANNELS))
            {
                for pixel in block.chunks_exact(CHANNELS) {
                    for (channel, value) in sum.iter_mut().zip(pixel) {
                        *channel += u32::from(*value);
                    }
                }
            }
        }
        for (x, sum) in sums.iter().enumerate() {
            let block_w = if x + 1 == width {
                size.0 as usize - x * factor_usize
            } else {
                factor_usize
            };
            let count = (block_w * block_h) as u32;
            for channel in sum {
                reduced.push(((channel + count / 2) / count) as u8);
            }
        }
    }
    reader.finish().ok()?;
    Some(reduced)
}

pub(super) fn reduce_png(
    bytes: &[u8],
    size: (u32, u32),
    pre: (u32, u32),
) -> Option<image::DynamicImage> {
    let factor = size.0.div_ceil(pre.0);
    if !(2..=32).contains(&factor)
        || (size.0.div_ceil(factor), size.1.div_ceil(factor)) != pre
    {
        return None;
    }
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_limits(png::Limits { bytes: 8 << 20 });
    let mut reader = decoder.read_info().ok()?;
    let info = reader.info();
    if (info.width, info.height) != size
        || info.interlaced
        || info.animation_control.is_some()
        || info.bit_depth != png::BitDepth::Eight
    {
        return None;
    }
    match info.color_type {
        png::ColorType::Rgba => {
            let raw = reduce_png_blocks::<4>(&mut reader, size, pre, factor)?;
            RgbaImage::from_raw(pre.0, pre.1, raw).map(image::DynamicImage::ImageRgba8)
        }
        png::ColorType::Rgb => {
            let raw = reduce_png_blocks::<3>(&mut reader, size, pre, factor)?;
            RgbImage::from_raw(pre.0, pre.1, raw).map(image::DynamicImage::ImageRgb8)
        }
        _ => None,
    }
}

/// Match thumbnail_exact for integer RGBA blocks without keeping the source
/// frame resident alongside the result. Call only after source validation.
#[cfg(test)]
pub(super) fn reduce_rgba_png(
    bytes: &[u8],
    size: (u32, u32),
    pre: (u32, u32),
) -> Option<RgbaImage> {
    match reduce_png(bytes, size, pre)? {
        image::DynamicImage::ImageRgba8(image) => Some(image),
        _ => None,
    }
}

/// Use reduced IDCT only after the normal header and allocation checks.
/// Keep progressive JPEGs on the original decoder: they buffer coefficients
/// for the whole frame even when the requested output is small.
pub(super) fn scaled_jpeg(bytes: &[u8], size: (u32, u32), edge: u32) -> Option<RgbImage> {
    let target = edge.checked_mul(4)?;
    if !bytes.starts_with(&[0xff, 0xd8]) || size.0.max(size.1) < target * 2 {
        return None;
    }
    let mut decoder = jpeg_decoder::Decoder::new(bytes);
    decoder.set_max_decoding_buffer_size(super::MAX_DECODE_BYTES as usize);
    decoder.read_info().ok()?;
    let info = decoder.info()?;
    if (u32::from(info.width), u32::from(info.height)) != size
        || info.pixel_format != jpeg_decoder::PixelFormat::RGB24
        || info.coding_process != jpeg_decoder::CodingProcess::DctSequential
    {
        return None;
    }
    let target = u16::try_from(target).ok()?;
    let (w, h) = decoder.scale(target, target).ok()?;
    if w.max(h) < target || w >= info.width && h >= info.height {
        return None;
    }
    if u64::from(size.0) * u64::from(size.1) > super::MAX_SOURCE_PIXELS {
        const REDUCED_LIMIT: usize = 6 * 1024 * 1024;
        if w.max(h) > 2048 || u64::from(w) * u64::from(h) * 3 > REDUCED_LIMIT as u64 {
            return None;
        }
        decoder.set_max_decoding_buffer_size(REDUCED_LIMIT);
    }
    RgbImage::from_raw(w.into(), h.into(), decoder.decode().ok()?)
}

// Exact integer blocks only. Non-integral edge blocks retain image's
// fractional boundary rules via thumbnail_exact in the caller.
pub(super) fn reduce_rgb(source: &RgbImage, width: u32, height: u32) -> Option<RgbImage> {
    match (source.width(), source.height()) {
        size if size == (width * 2, height * 2) => Some(blocks::<2>(source, width, height)),
        size if size == (width * 3, height * 3) => Some(blocks::<3>(source, width, height)),
        _ => None,
    }
}

fn blocks<const N: usize>(source: &RgbImage, width: u32, height: u32) -> RgbImage {
    let stride = source.width() as usize * 3;
    let count = (N * N) as u16;
    let mut output = RgbImage::new(width, height);
    for (dest, rows) in output
        .rows_mut()
        .zip(source.as_raw().chunks_exact(stride * N))
    {
        for (x, pixel) in dest.enumerate() {
            let mut sums = [count / 2; 3];
            for y in 0..N {
                let start = y * stride + x * N * 3;
                for i in 0..N {
                    for channel in 0..3 {
                        sums[channel] += u16::from(rows[start + i * 3 + channel]);
                    }
                }
            }
            pixel.0 = sums.map(|sum| (sum / count) as u8);
        }
    }
    output
}

#[test]
fn integer_reduction_matches_reference_bytes() {
    let source = RgbImage::from_fn(372, 354, |x, y| {
        image::Rgb([(x * y) as u8, (x + y) as u8, 255])
    });
    for n in [2, 3] {
        let (w, h) = (372 / n, 354 / n);
        assert!(reduce_rgb(&source, w, h).unwrap() == image::imageops::thumbnail(&source, w, h));
    }
    assert!(reduce_rgb(&source, 187, 177).is_none());
}

fn sinc(x: f32) -> f32 {
    if x == 0.0 {
        return 1.0;
    }
    let angle = x * std::f32::consts::PI;
    angle.sin() / angle
}

struct Span {
    start: usize,
    weights: Vec<f32>,
}

fn spans(source: u32, target: u32) -> Vec<Span> {
    let ratio = source as f32 / target as f32;
    let scale = ratio.max(1.0);
    let radius = 3.0 * scale;
    (0..target)
        .map(|index| {
            let center = (index as f32 + 0.5) * ratio;
            let start = (center - radius).floor().max(0.0) as usize;
            let end = ((center + radius).ceil() as usize).min(source as usize);
            let mut weights: Vec<_> = (start..end)
                .map(|i| {
                    let distance = (i as f32 - (center - 0.5)) / scale;
                    if distance.abs() < 3.0 {
                        sinc(distance) * sinc(distance / 3.0)
                    } else {
                        0.0
                    }
                })
                .collect();
            let sum: f32 = weights.iter().sum();
            for weight in &mut weights {
                *weight /= sum;
            }
            Span { start, weights }
        })
        .collect()
}

#[inline]
fn rounded_channel(value: f32) -> u8 {
    // The cast saturates out-of-range Lanczos overshoot. Widen before adding
    // the half unit: in f32 the predecessor of 0.5 would round up to 1.
    (f64::from(value) + 0.5) as u8
}

// The Lanczos passes only need a monotonically advancing band of source rows.
trait RgbRows {
    fn dimensions(&self) -> (u32, u32);
    fn band(&mut self, start: usize, count: usize) -> Option<&[u8]>;
}

impl RgbRows for &RgbImage {
    fn dimensions(&self) -> (u32, u32) {
        RgbImage::dimensions(self)
    }

    fn band(&mut self, start: usize, count: usize) -> Option<&[u8]> {
        let stride = self.width() as usize * 3;
        self.as_raw().get(start * stride..(start + count) * stride)
    }
}

#[cfg(windows)]
struct JpegRows {
    frame: windows::Win32::Graphics::Imaging::IWICBitmapFrameDecode,
    size: (u32, u32),
    first: usize,
    end: usize,
    pixels: Vec<u8>,
}

#[cfg(windows)]
impl RgbRows for JpegRows {
    fn dimensions(&self) -> (u32, u32) {
        self.size
    }

    fn band(&mut self, start: usize, count: usize) -> Option<&[u8]> {
        use windows::Win32::Graphics::Imaging::WICRect;

        let stride = self.size.0 as usize * 3;
        let needed = start + count;
        if start < self.first || needed > self.size.1 as usize {
            return None;
        }
        if needed > self.end {
            // Reuse the overlapping filter taps and batch sequential reads.
            let keep = self.end.saturating_sub(start) * stride;
            if keep > 0 {
                self.pixels.copy_within((start - self.first) * stride.., 0);
            }
            let next = self.end.max(start);
            let end = needed.max(next + 32).min(self.size.1 as usize);
            self.pixels.resize((end - start) * stride, 0);
            let rect = WICRect {
                X: 0,
                Y: next as i32,
                Width: self.size.0 as i32,
                Height: (end - next) as i32,
            };
            // SAFETY: the frame is live on its COM thread. The destination
            // contains exactly rect.Height rows of 24-bit BGR.
            unsafe {
                self.frame.CopyPixels(&rect, stride as u32, &mut self.pixels[keep..]).ok()?;
            }
            self.first = start;
            self.end = end;
        }
        let offset = (start - self.first) * stride;
        self.pixels.get(offset..offset + count * stride)
    }
}

/// Stream baseline player JPEGs without reducing the source resolution.
/// WIC failure (including a short read) falls back to the regular decoder.
#[cfg(windows)]
pub(super) fn stream_player_jpeg(
    bytes: &[u8],
    size: (u32, u32),
    target: (u32, u32),
) -> Option<RgbImage> {
    use windows::Win32::Graphics::Imaging::{
        GUID_ContainerFormatJpeg, GUID_WICPixelFormat24bppBGR, IWICBitmapDecoder,
        WICDecodeMetadataCacheOnDemand,
    };
    if !bytes.ends_with(&[0xff, 0xd9]) || !is_sequential_rgb24_jpeg(bytes, size) {
        return None;
    }
    let factory = wic_com::imaging_factory()?;
    // SAFETY: bytes outlive the stream, decoder and frame. The factory
    // initialized COM on this thread and nothing escapes the synchronous call.
    let mut image = unsafe {
        let stream = factory.CreateStream().ok()?;
        stream.InitializeFromMemory(bytes).ok()?;
        let decoder: IWICBitmapDecoder = factory
            .CreateDecoder(&GUID_ContainerFormatJpeg, std::ptr::null()).ok()?;
        decoder.Initialize(&stream, WICDecodeMetadataCacheOnDemand).ok()?;
        let frame = decoder.GetFrame(0).ok()?;
        let (mut w, mut h) = (0, 0);
        frame.GetSize(&mut w, &mut h).ok()?;
        if (w, h) != size || frame.GetPixelFormat().ok()? != GUID_WICPixelFormat24bppBGR {
            return None;
        }
        let rows = JpegRows { frame, size, first: 0, end: 0, pixels: Vec::new() };
        resize_source(rows, target.0, target.1)?
    };
    for pixel in image.as_mut().chunks_exact_mut(3) {
        pixel.swap(0, 2);
    }
    Some(image)
}

pub(super) fn resize(source: &RgbImage, width: u32, height: u32) -> RgbImage {
    resize_source(source, width, height).expect("in-memory RGB image has all rows")
}

fn resize_source(source: impl RgbRows, width: u32, height: u32) -> Option<RgbImage> {
    #[cfg(target_arch = "x86_64")]
    if std::is_x86_feature_detected!("avx2") {
        // SAFETY: the runtime check covers the CPU and OS vector state.
        return unsafe { resize_avx2(source, width, height) };
    }
    resize_rgb(source, width, height)
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2")]
unsafe fn accum_row_avx2(dst: &mut [f32], src: &[u8], weight: f32) {
    use std::arch::x86_64::*;

    let len = dst.len().min(src.len());
    let w = _mm256_set1_ps(weight);
    let mut i = 0usize;
    while i + 8 <= len {
        // SAFETY: i + 8 <= len guarantees 8 readable bytes in src and 8 f32s in dst.
        let bytes = _mm_loadl_epi64(src.as_ptr().add(i).cast());
        let ints = _mm256_cvtepu8_epi32(bytes);
        let floats = _mm256_cvtepi32_ps(ints);
        // Separate mul and add (no FMA) to stay bit-exact with scalar accumulation.
        let prod = _mm256_mul_ps(floats, w);
        let acc = _mm256_loadu_ps(dst.as_ptr().add(i));
        _mm256_storeu_ps(dst.as_mut_ptr().add(i), _mm256_add_ps(acc, prod));
        i += 8;
    }
    while i < len {
        dst[i] += f32::from(src[i]) * weight;
        i += 1;
    }
}

#[inline(always)]
fn accum_row_scalar(dst: &mut [f32], src: &[u8], weight: f32) {
    for (value, &byte) in dst.iter_mut().zip(src) {
        *value += f32::from(byte) * weight;
    }
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2")]
fn resize_avx2(source: impl RgbRows, width: u32, height: u32) -> Option<RgbImage> {
    use std::arch::x86_64::*;

    resize_rows(
        source,
        width,
        height,
        |dst, src, weight| {
            // SAFETY: caller ensured AVX2 feature detection passed.
            unsafe { accum_row_avx2(dst, src, weight) }
        },
        |samples, weights| {
            // One lane per channel. Discard the fourth lane and keep the same
            // tap order and separate multiply/add as the scalar Lanczos path.
            let mut rgb = _mm_setzero_ps();
            for (i, &weight) in weights.iter().enumerate() {
                // SAFETY: resize_rows passes exactly 3 * weights.len() + 1
                // floats. The last unaligned load ends at the padding lane.
                let sample = unsafe { _mm_loadu_ps(samples.as_ptr().add(i * 3)) };
                rgb = _mm_add_ps(rgb, _mm_mul_ps(sample, _mm_set1_ps(weight)));
            }
            // Match rounded_channel, including overshoot. Widen before adding
            // 0.5 and saturate the signed results when packing to bytes.
            let wide = _mm256_cvtps_pd(rgb);
            let rounded = _mm256_cvttpd_epi32(_mm256_add_pd(wide, _mm256_set1_pd(0.5)));
            let words = _mm_packs_epi32(rounded, rounded);
            let bytes = _mm_cvtsi128_si32(_mm_packus_epi16(words, words)).to_le_bytes();
            [bytes[0], bytes[1], bytes[2]]
        },
    )
}

fn resize_rgb(source: impl RgbRows, width: u32, height: u32) -> Option<RgbImage> {
    resize_rows(source, width, height, accum_row_scalar, |samples, weights| {
        let mut rgb = [0.0f32; 3];
        for (sample, &weight) in samples.chunks_exact(3).zip(weights) {
            for channel in 0..3 {
                rgb[channel] += sample[channel] * weight;
            }
        }
        rgb.map(rounded_channel)
    })
}

// Compile the same ordered sums for both targets. AVX2 can widen a row of
// RGB bytes in parallel without reassociating the taps of any one channel.
#[inline(always)]
fn resize_rows(
    mut source: impl RgbRows,
    width: u32,
    height: u32,
    vertical_accum: impl Fn(&mut [f32], &[u8], f32),
    horizontal: impl Fn(&[f32], &[f32]) -> [u8; 3],
) -> Option<RgbImage> {
    let (source_width, source_height) = source.dimensions();
    let columns = spans(source_width, width);
    // Square covers have identical sample positions and weights on both axes.
    let distinct_rows = (source_width != source_height || width != height)
        .then(|| spans(source_height, height));
    let vertical_spans = distinct_rows.as_ref().unwrap_or(&columns);
    let stride = source_width as usize * 3;
    // Accumulate contiguous source rows, then consume each float row immediately.
    // Pad the final RGB triplet for a four-lane load at the right edge.
    let mut row = vec![0.0f32; stride + 1];
    let mut output = RgbImage::new(width, height);
    for (dest, vertical) in output.rows_mut().zip(vertical_spans) {
        row.fill(0.0);
        let rows = source.band(vertical.start, vertical.weights.len())?.chunks_exact(stride);
        for (pixels, &weight) in rows.zip(&vertical.weights) {
            vertical_accum(&mut row[..stride], pixels, weight);
        }
        for (pixel, span) in dest.zip(&columns) {
            let start = span.start * 3;
            let samples = &row[start..start + span.weights.len() * 3 + 1];
            pixel.0 = horizontal(samples, &span.weights);
        }
    }
    Some(output)
}

#[test]
fn streaming_png_half_scale_rounds_ties_and_preserves_saturated_channels() {
    // Two full 2x2 blocks. Include color under zero alpha and a 1020 sum.
    let source = RgbaImage::from_fn(4, 2, |x, y| {
        image::Rgba([255, y as u8, (x % 2 + y) as u8, if x < 2 { 0 } else { 255 }])
    });
    let mut bytes = std::io::Cursor::new(Vec::new());
    source.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
    let output = reduce_rgba_png(bytes.get_ref(), (4, 2), (2, 1)).unwrap();
    assert_eq!(output.as_raw(), &[255, 1, 1, 0, 255, 1, 1, 255]);
}

#[test]
fn streaming_png_matches_thumbnail_exact_including_alpha() {
    for factor in [2, 3, 4, 7] {
        let size = (37 * factor, 29 * factor);
        let pixels = RgbaImage::from_fn(size.0, size.1, |x, y| {
            image::Rgba([x as u8, y as u8, (x ^ y) as u8, (x * 13 + y * 7) as u8])
        });
        let source = image::DynamicImage::ImageRgba8(pixels);
        let mut bytes = std::io::Cursor::new(Vec::new());
        source
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        let bytes = bytes.into_inner();
        let output = reduce_rgba_png(&bytes, size, (37, 29)).unwrap();
        assert!(output == source.thumbnail_exact(37, 29).into_rgba8());
        assert!(reduce_rgba_png(&bytes, size, (36, 29)).is_none());
        assert!(reduce_rgba_png(&bytes[..bytes.len() / 2], size, (37, 29)).is_none());
    }
}

#[test]
fn streaming_rgb_png_matches_thumbnail_exact() {
    for factor in [2, 3] {
        let size = (37 * factor, 29 * factor);
        let pixels = RgbImage::from_fn(size.0, size.1, |x, y| {
            image::Rgb([x as u8, y as u8, (x ^ y) as u8])
        });
        let source = image::DynamicImage::ImageRgb8(pixels);
        let mut bytes = std::io::Cursor::new(Vec::new());
        source
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        let bytes = bytes.into_inner();
        let image::DynamicImage::ImageRgb8(output) = reduce_png(&bytes, size, (37, 29)).unwrap()
        else {
            panic!("expected Rgb8 output");
        };
        assert!(output == source.thumbnail_exact(37, 29).into_rgb8());
        assert!(reduce_png(&bytes, size, (36, 29)).is_none());
        assert!(reduce_png(&bytes[..bytes.len() / 2], size, (37, 29)).is_none());
    }
}

#[test]
fn streaming_png_handles_odd_dimensions_without_cropping() {
    let size = (75u32, 59u32);
    let expected_pre = (38u32, 30u32);

    let rgba = image::DynamicImage::ImageRgba8(RgbaImage::from_fn(size.0, size.1, |x, y| {
        if x == size.0 - 1 && y == size.1 - 1 {
            image::Rgba([200, 100, 50, 250])
        } else {
            image::Rgba([40, 80, 120, 200])
        }
    }));
    let mut rgba_bytes = std::io::Cursor::new(Vec::new());
    rgba.write_to(&mut rgba_bytes, image::ImageFormat::Png).unwrap();
    let image::DynamicImage::ImageRgba8(reduced_rgba) =
        reduce_png(&rgba_bytes.into_inner(), size, expected_pre).unwrap()
    else {
        panic!("expected Rgba8 output");
    };
    assert_eq!(reduced_rgba.dimensions(), expected_pre);
    assert_eq!(reduced_rgba.get_pixel(0, 0).0, [40, 80, 120, 200]);
    assert_eq!(
        reduced_rgba.get_pixel(expected_pre.0 - 1, expected_pre.1 - 1).0,
        [200, 100, 50, 250]
    );

    let rgb = image::DynamicImage::ImageRgb8(RgbImage::from_fn(size.0, size.1, |x, _y| {
        if x == size.0 - 1 {
            image::Rgb([180, 60, 90])
        } else {
            image::Rgb([20, 40, 60])
        }
    }));
    let mut rgb_bytes = std::io::Cursor::new(Vec::new());
    rgb.write_to(&mut rgb_bytes, image::ImageFormat::Png).unwrap();
    let image::DynamicImage::ImageRgb8(reduced_rgb) =
        reduce_png(&rgb_bytes.into_inner(), size, expected_pre).unwrap()
    else {
        panic!("expected Rgb8 output");
    };
    assert_eq!(reduced_rgb.dimensions(), expected_pre);
    assert_eq!(reduced_rgb.get_pixel(0, 0).0, [20, 40, 60]);
    assert_eq!(
        reduced_rgb.get_pixel(expected_pre.0 - 1, expected_pre.1 - 1).0,
        [180, 60, 90]
    );
}

#[test]
fn channel_rounding_matches_saturating_reference_at_all_byte_boundaries() {
    for byte in 0..=255 {
        let half = byte as f32 + 0.5;
        for bits in half.to_bits() - 1..=half.to_bits() + 1 {
            let value = f32::from_bits(bits);
            assert_eq!(rounded_channel(value), value.round() as u8, "{value}");
        }
    }
    for value in [
        -100.5,
        -0.5,
        320.5,
        f32::NAN,
        f32::INFINITY,
        f32::NEG_INFINITY,
    ] {
        assert_eq!(rounded_channel(value), value.round() as u8);
    }
}

#[test]
fn playlist_rgb_handles_edge_taps_and_saturated_channels() {
    for (w, h, tw, th) in [
        (1, 7, 1, 1),
        (9, 1, 1, 1),
        (2, 3, 1, 2),
        (9, 11, 7, 8),
        (127, 65, 101, 51),
        (513, 385, 256, 192),
    ] {
        let source = RgbImage::from_fn(w, h, |x, y| {
            let edge = if x < w / 2 { 0 } else { 255 };
            let stripe = if y % 3 == 0 { 255 } else { 0 };
            image::Rgb([edge, stripe, 255 - edge])
        });
        let expected = resize_rgb(&source, tw, th).unwrap();
        assert_eq!(resize(&source, tw, th).as_raw(), expected.as_raw());
    }
}

pub(super) fn resize_rgba(source: &RgbaImage, width: u32, height: u32) -> RgbaImage {
    #[cfg(target_arch = "x86_64")]
    if std::is_x86_feature_detected!("avx2") {
        // SAFETY: the runtime check covers the CPU and OS vector state.
        return unsafe { resize_rgba_avx2(source, width, height) };
    }
    resize_rgba_scalar(source, width, height)
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2")]
fn resize_rgba_avx2(source: &RgbaImage, width: u32, height: u32) -> RgbaImage {
    use std::arch::x86_64::*;

    resize_rgba_rows(
        source,
        width,
        height,
        |dst, src, weight| {
            // SAFETY: caller ensured AVX2 feature detection passed.
            unsafe { accum_row_avx2(dst, src, weight) }
        },
        |samples, weights| {
            let mut rgba = _mm_setzero_ps();
            for (i, &weight) in weights.iter().enumerate() {
                // SAFETY: resize_rgba_rows passes exactly 4 * weights.len() floats.
                let sample = unsafe { _mm_loadu_ps(samples.as_ptr().add(i * 4)) };
                rgba = _mm_add_ps(rgba, _mm_mul_ps(sample, _mm_set1_ps(weight)));
            }
            let wide = _mm256_cvtps_pd(rgba);
            let rounded = _mm256_cvttpd_epi32(_mm256_add_pd(wide, _mm256_set1_pd(0.5)));
            let words = _mm_packs_epi32(rounded, rounded);
            _mm_cvtsi128_si32(_mm_packus_epi16(words, words)).to_le_bytes()
        },
    )
}

fn resize_rgba_scalar(source: &RgbaImage, width: u32, height: u32) -> RgbaImage {
    resize_rgba_rows(
        source,
        width,
        height,
        accum_row_scalar,
        |samples, weights| {
            let mut rgba = [0.0f32; 4];
            for (sample, &weight) in samples.chunks_exact(4).zip(weights) {
                for channel in 0..4 {
                    rgba[channel] += sample[channel] * weight;
                }
            }
            rgba.map(rounded_channel)
        },
    )
}

#[inline(always)]
fn resize_rgba_rows(
    source: &RgbaImage,
    width: u32,
    height: u32,
    vertical_accum: impl Fn(&mut [f32], &[u8], f32),
    horizontal: impl Fn(&[f32], &[f32]) -> [u8; 4],
) -> RgbaImage {
    let columns = spans(source.width(), width);
    let distinct_rows = (source.width() != source.height() || width != height)
        .then(|| spans(source.height(), height));
    let vertical_spans = distinct_rows.as_ref().unwrap_or(&columns);
    let stride = source.width() as usize * 4;
    let mut row = vec![0.0f32; stride];
    let mut output = RgbaImage::new(width, height);
    for (dest, vertical) in output.rows_mut().zip(vertical_spans) {
        row.fill(0.0);
        let rows = source.as_raw()[vertical.start * stride..].chunks_exact(stride);
        for (pixels, &weight) in rows.zip(&vertical.weights) {
            vertical_accum(&mut row, pixels, weight);
        }
        for (pixel, span) in dest.zip(&columns) {
            let start = span.start * 4;
            let samples = &row[start..start + span.weights.len() * 4];
            pixel.0 = horizontal(samples, &span.weights);
        }
    }
    output
}

#[test]
fn playlist_rgba_matches_reference_bytes() {
    for (w, h, tw, th) in [
        (1, 511, 1, 128),
        (75, 75, 47, 43),
        (517, 733, 181, 256),
        (768, 768, 256, 256),
        (1000, 1000, 256, 256),
    ] {
        let source = RgbaImage::from_fn(w, h, |x, y| {
            let hash = (y * w + x).wrapping_mul(2654435761);
            image::Rgba([
                hash as u8,
                (hash >> 8) as u8,
                (hash >> 16) as u8,
                (hash >> 24) as u8,
            ])
        });
        let reference = image::imageops::resize(&source, tw, th, image::imageops::Lanczos3);
        assert!(resize_rgba_scalar(&source, tw, th) == reference, "portable rgba {w}x{h}");
        assert!(resize_rgba(&source, tw, th) == reference, "dispatched rgba {w}x{h}");
    }
}

#[test]
fn playlist_rgb_matches_reference_bytes() {
    for (w, h, tw, th) in [
        (1, 511, 1, 128),
        (511, 1, 128, 1),
        (47, 43, 46, 42),
        (75, 75, 47, 43),
        (75, 71, 43, 43),
        (517, 733, 181, 256),
        (750, 750, 256, 256),
        (1023, 681, 256, 170),
        (1024, 1024, 256, 256),
    ] {
        let source = RgbImage::from_fn(w, h, |x, y| {
            let hash = (y * w + x).wrapping_mul(2654435761);
            image::Rgb([hash as u8, (hash >> 12) as u8, (hash >> 24) as u8])
        });
        let reference = image::imageops::resize(&source, tw, th, image::imageops::Lanczos3);
        assert!(resize_rgb(&source, tw, th).unwrap() == reference, "portable {w}x{h}");
        assert!(resize(&source, tw, th) == reference, "dispatched {w}x{h}");
    }
}

#[test]
fn jpeg_sof0_scanner_filters_valid_progressive_grayscale_and_malformed() {
    let source = RgbImage::from_fn(64, 48, |x, y| {
        image::Rgb([(x * 3) as u8, (y * 5) as u8, ((x + y) * 2) as u8])
    });
    let mut rgb_jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut rgb_jpeg, 82)
        .encode_image(&source)
        .unwrap();
    assert!(is_sequential_rgb24_jpeg(&rgb_jpeg, (64, 48)));
    assert!(!is_sequential_rgb24_jpeg(&rgb_jpeg, (64, 49)));
    assert!(!is_sequential_rgb24_jpeg(&rgb_jpeg[..12], (64, 48)));

    // Grayscale baseline JPEG (components == 1) must be rejected.
    let gray = image::GrayImage::from_fn(64, 48, |x, y| image::Luma([(x + y) as u8]));
    let mut gray_jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut gray_jpeg, 82)
        .encode_image(&gray)
        .unwrap();
    assert!(!is_sequential_rgb24_jpeg(&gray_jpeg, (64, 48)));

    // Minimal progressive SOF2 (0xFF 0xC2) frame must be rejected.
    let mut sof2 = vec![0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
    sof2.extend_from_slice(&[0xff, 0xc2, 0x00, 0x11, 0x08, 0x00, 0x30, 0x00, 0x40, 0x03]);
    sof2.extend_from_slice(&[0; 9]);
    sof2.extend_from_slice(&[0xff, 0xd9]);
    assert!(!is_sequential_rgb24_jpeg(&sof2, (64, 48)));
    assert!(!is_sequential_rgb24_jpeg(&[0xff, 0xd8, 0xff, 0xff, 0xc0, 0x00, 0x05], (64, 48)));
    assert!(!is_sequential_rgb24_jpeg(&[0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0xff, 0xd9], (64, 48)));
}

#[cfg(test)]
fn jpeg_sof0_sampling_factors(bytes: &[u8]) -> Option<[u8; 3]> {
    if bytes.len() < 4 || bytes[0] != 0xff || bytes[1] != 0xd8 {
        return None;
    }
    let mut i = 2usize;
    while i < bytes.len() {
        if bytes[i] != 0xff {
            return None;
        }
        while i < bytes.len() && bytes[i] == 0xff {
            i += 1;
        }
        if i >= bytes.len() {
            return None;
        }
        let marker = bytes[i];
        i += 1;
        match marker {
            0x01 | 0xd0..=0xd7 => continue,
            0xd9 | 0xda | 0x00 => return None,
            0xc0 => {
                if i + 17 > bytes.len() {
                    return None;
                }
                let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
                let components = bytes[i + 7];
                if seg_len < 17 || i + seg_len > bytes.len() || components != 3 {
                    return None;
                }
                return Some([bytes[i + 9], bytes[i + 12], bytes[i + 15]]);
            }
            _ => {
                if i + 2 > bytes.len() {
                    return None;
                }
                let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
                if seg_len < 2 || i + seg_len > bytes.len() {
                    return None;
                }
                i += seg_len;
            }
        }
    }
    None
}

#[cfg(windows)]
#[test]
fn native_wic_jpeg_encoder_matches_dimensions_quality_and_size() {
    let source = RgbImage::from_fn(256, 256, |x, y| {
        let r = x as u8;
        let g = y as u8;
        let b = ((x / 4 + y / 4) * 3) as u8;
        image::Rgb([r, g, b])
    });
    let wic_bytes = native_encode_jpeg(&source, 82).expect("WIC JPEG encoder should succeed");
    assert!(wic_bytes.starts_with(&[0xff, 0xd8]) && wic_bytes.ends_with(&[0xff, 0xd9]));
    assert!(
        wic_bytes.len() < 128 * 1024,
        "unexpectedly large WIC JPEG: {} bytes",
        wic_bytes.len()
    );
    let mut ref_bytes = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut ref_bytes, 82)
        .encode_image(&source)
        .expect("reference image JPEG encoder should succeed");
    assert_eq!(
        jpeg_sof0_sampling_factors(&wic_bytes),
        Some([0x11, 0x11, 0x11]),
        "WIC JPEG must preserve 4:4:4 chroma subsampling"
    );
    assert_eq!(
        jpeg_sof0_sampling_factors(&wic_bytes),
        jpeg_sof0_sampling_factors(&ref_bytes),
        "WIC JPEG sampling factors must match reference image encoder"
    );
    let decoded = image::load_from_memory_with_format(&wic_bytes, image::ImageFormat::Jpeg)
        .expect("WIC JPEG must decode cleanly")
        .into_rgb8();
    assert_eq!(decoded.dimensions(), (256, 256));
    let mut abs_sum = 0u64;
    let mut sq_sum = 0u64;
    for (a, b) in source.as_raw().iter().zip(decoded.as_raw().iter()) {
        let d = (*a as i32 - *b as i32).unsigned_abs();
        abs_sum += u64::from(d);
        sq_sum += u64::from(d) * u64::from(d);
    }
    let count = source.as_raw().len() as f64;
    let mae = abs_sum as f64 / count;
    let mse = sq_sum as f64 / count;
    let psnr = 10.0 * (255.0_f64 * 255.0 / mse.max(1e-6)).log10();
    assert!(mae < 4.0, "WIC JPEG MAE too high: {mae:.2}");
    assert!(psnr > 32.0, "WIC JPEG PSNR too low: {psnr:.2} dB");

    // High-contrast 1px red/blue stripes amplify any chroma subsampling loss.
    let stripes = RgbImage::from_fn(256, 256, |x, y| {
        if (x + y) % 2 == 0 {
            image::Rgb([240, 20, 20])
        } else {
            image::Rgb([20, 20, 240])
        }
    });
    let wic_stripes = native_encode_jpeg(&stripes, 82).expect("WIC stripes encode");
    assert_eq!(jpeg_sof0_sampling_factors(&wic_stripes), Some([0x11, 0x11, 0x11]));
    let mut ref_stripes = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut ref_stripes, 82)
        .encode_image(&stripes)
        .expect("ref stripes encode");
    let psnr_vs_src = |encoded: &[u8]| {
        let dec = image::load_from_memory_with_format(encoded, image::ImageFormat::Jpeg)
            .unwrap()
            .into_rgb8();
        let sq: u64 = stripes
            .as_raw()
            .iter()
            .zip(dec.as_raw().iter())
            .map(|(a, b)| {
                let d = (*a as i32 - *b as i32).unsigned_abs();
                u64::from(d) * u64::from(d)
            })
            .sum();
        let mse = sq as f64 / stripes.as_raw().len() as f64;
        10.0 * (255.0_f64 * 255.0 / mse.max(1e-6)).log10()
    };
    let wic_psnr = psnr_vs_src(&wic_stripes);
    let ref_psnr = psnr_vs_src(&ref_stripes);
    assert!(
        wic_psnr + 2.0 >= ref_psnr,
        "WIC 4:4:4 chroma PSNR regressed vs image encoder: wic={wic_psnr:.2} dB, ref={ref_psnr:.2} dB"
    );
}

#[cfg(windows)]
#[test]
fn probe_sequential_rgb24_jpeg_no_exif_filters_exif_progressive_and_grayscale() {
    let source = RgbImage::from_fn(64, 48, |x, y| {
        image::Rgb([(x * 3) as u8, (y * 5) as u8, ((x + y) * 2) as u8])
    });
    let mut rgb_jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut rgb_jpeg, 82)
        .encode_image(&source)
        .unwrap();
    assert_eq!(probe_sequential_rgb24_jpeg_no_exif(&rgb_jpeg), Some((64, 48)));

    // Inject APP1 Exif\0\0 segment right after SOI -> must return None.
    let mut with_exif = vec![0xff, 0xd8, 0xff, 0xe1, 0x00, 0x0a];
    with_exif.extend_from_slice(b"Exif\0\0\x00\x00");
    with_exif.extend_from_slice(&rgb_jpeg[2..]);
    assert_eq!(probe_sequential_rgb24_jpeg_no_exif(&with_exif), None);

    // Non-Exif APP1 (e.g. XMP) must still be accepted.
    let mut with_non_exif_app1 = vec![0xff, 0xd8, 0xff, 0xe1, 0x00, 0x0a];
    with_non_exif_app1.extend_from_slice(b"http://x");
    with_non_exif_app1.extend_from_slice(&rgb_jpeg[2..]);
    assert_eq!(probe_sequential_rgb24_jpeg_no_exif(&with_non_exif_app1), Some((64, 48)));

    // Grayscale baseline JPEG must be rejected.
    let gray = image::GrayImage::from_fn(64, 48, |x, y| image::Luma([(x + y) as u8]));
    let mut gray_jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut gray_jpeg, 82)
        .encode_image(&gray)
        .unwrap();
    assert_eq!(probe_sequential_rgb24_jpeg_no_exif(&gray_jpeg), None);

    // Progressive SOF2 frame must be rejected.
    let mut sof2 = vec![0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
    sof2.extend_from_slice(&[0xff, 0xc2, 0x00, 0x11, 0x08, 0x00, 0x30, 0x00, 0x40, 0x03]);
    sof2.extend_from_slice(&[0; 9]);
    sof2.extend_from_slice(&[0xff, 0xd9]);
    assert_eq!(probe_sequential_rgb24_jpeg_no_exif(&sof2), None);
}

#[cfg(windows)]
#[test]
fn native_scaled_jpeg_bgr_pipeline_preserves_channels_and_444() {
    for (dim, expected_div) in [(512u32, 2u32), (1024, 4), (2048, 8)] {
        let source = RgbImage::from_fn(dim, dim, |x, _y| {
            if x < dim / 2 {
                image::Rgb([230, 30, 40])
            } else {
                image::Rgb([30, 40, 230])
            }
        });
        let mut jpeg_bytes = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg_bytes, 90)
            .encode_image(&source)
            .expect("encode test JPEG");
        assert_eq!(
            probe_sequential_rgb24_jpeg_no_exif(&jpeg_bytes),
            Some((dim, dim)),
            "dim={dim}"
        );
        let (scaled, is_bgr, _reservation) =
            native_scaled_jpeg_preverified(&jpeg_bytes, (dim, dim), 256)
                .expect("native_scaled_jpeg_preverified should succeed");
        assert_eq!(
            scaled.dimensions(),
            (dim / expected_div, dim / expected_div),
            "unexpected IDCT scaled size for dim={dim}"
        );
        let resized = resize(&scaled, 256, 256);
        let encoded = native_encode_jpeg_with_order(&resized, 82, is_bgr)
            .expect("native_encode_jpeg_with_order should succeed");
        assert_eq!(
            jpeg_sof0_sampling_factors(&encoded),
            Some([0x11, 0x11, 0x11]),
            "dim={dim} must emit 4:4:4 JPEG"
        );
        let decoded = image::load_from_memory_with_format(&encoded, image::ImageFormat::Jpeg)
            .expect("decode WIC output")
            .into_rgb8();
        let left = decoded.get_pixel(64, 128).0;
        let right = decoded.get_pixel(192, 128).0;
        assert!(
            left[0] > 180 && left[2] < 80,
            "dim={dim} is_bgr={is_bgr} left pixel lost red/swapped channels: {left:?}"
        );
        assert!(
            right[2] > 180 && right[0] < 80,
            "dim={dim} is_bgr={is_bgr} right pixel lost blue/swapped channels: {right:?}"
        );
    }
}
