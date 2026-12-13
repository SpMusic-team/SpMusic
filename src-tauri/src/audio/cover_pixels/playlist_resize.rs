//! RGB8 playlist downsampling. Keep image's Lanczos3 sampling positions,
//! summation order and rounding so existing thumbnails remain interchangeable.
use image::{RgbImage, RgbaImage};

/// Ask the Windows JPEG codec for a reduced frame. Never charge a full-size
/// fallback against a reduced reservation. The caller retries separately.
#[cfg(windows)]
pub(super) fn native_scaled_jpeg(
    bytes: &[u8],
    size: (u32, u32),
    edge: u32,
) -> Option<(RgbImage, super::FrameReservation<'static>)> {
    use windows::core::Interface;
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICJpegDecoder, GUID_WICPixelFormat24bppBGR, IWICBitmapDecoder,
        IWICBitmapSourceTransform, WICBitmapTransformRotate0, WICDecodeMetadataCacheOnDemand,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    };
    use windows::Win32::UI::Shell::SHCreateMemStream;

    let longest = size.0.max(size.1);
    if !matches!(edge, 128 | 256)
        || !(edge * 4..=4096).contains(&longest)
        || bytes.len() > 2 * 1024 * 1024
        || !bytes.starts_with(&[0xff, 0xd8])
        || !bytes.ends_with(&[0xff, 0xd9])
    {
        return None;
    }
    let mut header = jpeg_decoder::Decoder::new(bytes);
    header.read_info().ok()?;
    let info = header.info()?;
    if (u32::from(info.width), u32::from(info.height)) != size
        || info.coding_process != jpeg_decoder::CodingProcess::DctSequential
        || info.pixel_format != jpeg_decoder::PixelFormat::RGB24
    {
        return None;
    }
    let divisor = if longest >= edge * 16 {
        8
    } else if longest >= edge * 8 {
        4
    } else {
        2
    };
    let expected = (size.0.div_ceil(divisor), size.1.div_ceil(divisor));
    let length = expected.0.checked_mul(expected.1)?.checked_mul(3)?;
    // Include space for the compressed copy used by SHCreateMemStream.
    let mut reservation = super::PLAYLIST_FRAME_GATE
        .get_or_init(super::FrameBudget::default)
        .acquire(u64::from(length) + bytes.len() as u64);

    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            // SAFETY: one matching successful initialization on this worker.
            unsafe { CoUninitialize() }
        }
    }
    // SAFETY: all COM objects remain on this worker and drop before the
    // apartment. Use only the system JPEG codec and a bounded memory stream.
    // CopyPixels receives the negotiated 24-bit stride and an exact-size buffer.
    let pixels = unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
        let _apartment = Apartment;
        let stream = SHCreateMemStream(Some(bytes))?;
        let decoder: IWICBitmapDecoder =
            CoCreateInstance(&CLSID_WICJpegDecoder, None, CLSCTX_INPROC_SERVER).ok()?;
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
        if (w, h) != expected || format != GUID_WICPixelFormat24bppBGR {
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
        for pixel in pixels.chunks_exact_mut(3) {
            pixel.swap(0, 2);
        }
        RgbImage::from_raw(w, h, pixels)?
    };
    reservation.reduce_to(u64::from(length));
    Some((pixels, reservation))
}

/// Match thumbnail_exact for integer RGBA blocks without keeping the source
/// frame resident alongside the result. Call only after source validation.
pub(super) fn reduce_rgba_png(
    bytes: &[u8],
    size: (u32, u32),
    pre: (u32, u32),
) -> Option<RgbaImage> {
    let factor = size.0.checked_div(pre.0)?;
    if !(2..=32).contains(&factor)
        || (pre.0.checked_mul(factor)?, pre.1.checked_mul(factor)?) != size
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
        || info.color_type != png::ColorType::Rgba
        || info.bit_depth != png::BitDepth::Eight
    {
        return None;
    }

    let count = factor * factor;
    let mut reduced = RgbaImage::new(pre.0, pre.1);
    let mut sums = vec![[0u32; 4]; pre.0 as usize];
    for output in reduced.rows_mut() {
        sums.fill([count / 2; 4]);
        for _ in 0..factor {
            let row = reader.next_row().ok()??;
            if row.data().len() != size.0 as usize * 4 {
                return None;
            }
            for (sum, block) in sums
                .iter_mut()
                .zip(row.data().chunks_exact(factor as usize * 4))
            {
                for pixel in block.chunks_exact(4) {
                    for (channel, value) in sum.iter_mut().zip(pixel) {
                        *channel += u32::from(*value);
                    }
                }
            }
        }
        for (pixel, sum) in output.zip(&sums) {
            pixel.0 = sum.map(|channel| (channel / count) as u8);
        }
    }
    reader.finish().ok()?;
    Some(reduced)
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

pub(super) fn resize(source: &RgbImage, width: u32, height: u32) -> RgbImage {
    let columns = spans(source.width(), width);
    let stride = source.width() as usize * 3;
    // Accumulate contiguous source rows, then consume each float row immediately.
    let mut row = vec![0.0f32; stride];
    let mut output = RgbImage::new(width, height);
    for (dest, vertical) in output.rows_mut().zip(spans(source.height(), height)) {
        row.fill(0.0);
        let rows = source.as_raw()[vertical.start * stride..].chunks_exact(stride);
        for (pixels, weight) in rows.zip(vertical.weights) {
            for (value, &byte) in row.iter_mut().zip(pixels) {
                *value += f32::from(byte) * weight;
            }
        }
        for (pixel, span) in dest.zip(&columns) {
            let mut rgb = [0.0f32; 3];
            let samples = row[span.start * 3..].chunks_exact(3);
            for (sample, &weight) in samples.zip(&span.weights) {
                for channel in 0..3 {
                    rgb[channel] += sample[channel] * weight;
                }
            }
            pixel.0 = rgb.map(|value| value.round() as u8);
        }
    }
    output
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
fn playlist_rgb_matches_reference_bytes() {
    for (w, h, tw, th) in [
        (1, 511, 1, 128),
        (511, 1, 128, 1),
        (47, 43, 46, 42),
        (517, 733, 181, 256),
        (1024, 1024, 256, 256),
    ] {
        let source = RgbImage::from_fn(w, h, |x, y| {
            let hash = (y * w + x).wrapping_mul(2654435761);
            image::Rgb([hash as u8, (hash >> 12) as u8, (hash >> 24) as u8])
        });
        let reference = image::imageops::resize(&source, tw, th, image::imageops::Lanczos3);
        assert!(resize(&source, tw, th) == reference, "{w}x{h}");
    }
}
