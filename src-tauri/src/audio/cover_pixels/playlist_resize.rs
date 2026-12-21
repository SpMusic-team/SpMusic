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

pub(super) fn resize(source: &RgbImage, width: u32, height: u32) -> RgbImage {
    #[cfg(target_arch = "x86_64")]
    if std::is_x86_feature_detected!("avx2") {
        // SAFETY: the runtime check covers the CPU and OS vector state.
        return unsafe { resize_avx2(source, width, height) };
    }
    resize_rgb(source, width, height)
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2")]
fn resize_avx2(source: &RgbImage, width: u32, height: u32) -> RgbImage {
    use std::arch::x86_64::*;

    resize_rows(source, width, height, |samples, weights| {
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
    })
}

fn resize_rgb(source: &RgbImage, width: u32, height: u32) -> RgbImage {
    resize_rows(source, width, height, |samples, weights| {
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
    source: &RgbImage,
    width: u32,
    height: u32,
    horizontal: impl Fn(&[f32], &[f32]) -> [u8; 3],
) -> RgbImage {
    let columns = spans(source.width(), width);
    // Square covers have identical sample positions and weights on both axes.
    let distinct_rows = (source.width() != source.height() || width != height)
        .then(|| spans(source.height(), height));
    let vertical_spans = distinct_rows.as_ref().unwrap_or(&columns);
    let stride = source.width() as usize * 3;
    // Accumulate contiguous source rows, then consume each float row immediately.
    // Pad the final RGB triplet for a four-lane load at the right edge.
    let mut row = vec![0.0f32; stride + 1];
    let mut output = RgbImage::new(width, height);
    for (dest, vertical) in output.rows_mut().zip(vertical_spans) {
        row.fill(0.0);
        let rows = source.as_raw()[vertical.start * stride..].chunks_exact(stride);
        for (pixels, &weight) in rows.zip(&vertical.weights) {
            for (value, &byte) in row.iter_mut().zip(pixels) {
                *value += f32::from(byte) * weight;
            }
        }
        for (pixel, span) in dest.zip(&columns) {
            let start = span.start * 3;
            let samples = &row[start..start + span.weights.len() * 3 + 1];
            pixel.0 = horizontal(samples, &span.weights);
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
        let expected = resize_rgb(&source, tw, th);
        assert_eq!(resize(&source, tw, th).as_raw(), expected.as_raw());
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
        assert!(resize_rgb(&source, tw, th) == reference, "portable {w}x{h}");
        assert!(resize(&source, tw, th) == reference, "dispatched {w}x{h}");
    }
}
