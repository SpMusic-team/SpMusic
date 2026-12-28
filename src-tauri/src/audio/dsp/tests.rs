use super::*;
use rodio::buffer::SamplesBuffer;

fn flat() -> Input {
    Input {
        eq: true,
        tone: true,
        limiter: true,
        mix: Mix {
            speed: 1.,
            ..Mix::default()
        },
        ..Input::default()
    }
}
fn signal(hz: f64, len: usize) -> Vec<i16> {
    (0..len)
        .flat_map(|i| {
            let s = (4000. * (i as f64 * 2. * PI * hz / 48000.).sin()) as i16;
            [s, s]
        })
        .collect()
}
fn render(input: Input, data: Vec<i16>) -> Vec<i16> {
    let bus = Arc::new(Bus::default());
    bus.publish(input).unwrap();
    wrap(Box::new(SamplesBuffer::new(2, 48000, data)), bus).collect()
}
fn rms(data: &[i16]) -> f64 {
    (data.iter().map(|&v| (v as f64).powi(2)).sum::<f64>() / data.len() as f64).sqrt()
}

#[test]
fn neutral_is_transparent_and_mono_sources_are_centered() {
    let mut data = signal(440., 4096);
    data.extend([i16::MIN, i16::MAX, i16::MAX, i16::MIN]);
    assert_eq!(render(flat(), data.clone()), data);
    let mono = Box::new(SamplesBuffer::new(1, 44100, vec![12i16, -300, 678]));
    assert_eq!(
        wrap(mono, Arc::default()).collect::<Vec<_>>(),
        [12, 12, -300, -300, 678, 678]
    );
}
#[test]
fn invalid_update_preserves_current_chain_and_rebuild_inherits_it() {
    let bus = Arc::new(Bus::default());
    let make = || {
        wrap(
            Box::new(SamplesBuffer::new(2, 44100, vec![123i16; 4096])),
            bus.clone(),
        )
    };
    let mut live = make();
    assert_eq!(live.next(), Some(123));
    let mut cfg = flat();
    cfg.mix.balance = 1.;
    bus.publish(cfg).unwrap();
    let mut bad = flat();
    bad.curve.bands = vec![Band::default(); 33];
    assert!(bus.publish(bad).is_err());
    let mut bad = flat();
    bad.mix.speed = f64::NAN;
    assert!(bus.publish(bad).is_err());
    assert_eq!(live.skip(799).take(2).collect::<Vec<_>>(), [0, 123]);
    assert_eq!(make().take(2).collect::<Vec<_>>(), [0, 123]);
}
#[test]
fn boost_matches_gain_at_center_and_respects_channel() {
    for filter in [2, 3, 6] {
        let mut cfg = flat();
        cfg.curve.bands.push(Band {
            filter,
            hz: 1000.,
            gain: 6.,
            q: 1.5,
            channel: 1,
        });
        let data = signal(1000., 4800);
        let result = render(cfg, data.clone());
        for i in (2000..data.len()).step_by(2) {
            assert!((result[i] as f64 - data[i] as f64 * 10f64.powf(6. / 20.)).abs() < 3.);
            assert_eq!(result[i + 1], data[i + 1]);
        }
    }
}
#[test]
fn low_high_pass_shelves_graphic_and_tone_have_measurable_response() {
    let gain = |filter, hz| {
        let mut cfg = flat();
        cfg.curve.bands.push(Band {
            filter,
            hz: 1000.,
            gain: if filter < 2 { 0. } else { 6. },
            q: 0.707,
            channel: 0,
        });
        let data = signal(hz, 4800);
        rms(&render(cfg, data.clone())[2000..]) / rms(&data[2000..])
    };
    assert!(gain(0, 100.) > 0.95 && gain(0, 8000.) < 0.03);
    assert!(gain(1, 100.) < 0.03 && gain(1, 8000.) > 0.95);
    assert!(gain(4, 100.) > 1.9 && gain(5, 8000.) > 1.9);
    let mut cfg = flat();
    cfg.curve.graphic = true;
    cfg.curve.bands.push(Band {
        filter: 2,
        hz: 1000.,
        gain: -6.,
        q: 1.,
        channel: 0,
    });
    assert!(rms(&render(cfg, signal(1000., 4800))) < 1500.);
    for hz in [40., 16000.] {
        let mut cfg = flat();
        cfg.eq = false;
        cfg.curve.bass = 80.;
        cfg.curve.treble = 80.;
        assert!(rms(&render(cfg, signal(hz, 4800))) > 8000.);
    }
}
#[test]
fn stereo_mono_and_linked_limiter() {
    let mut cfg = flat();
    cfg.mix.mono = true;
    assert_eq!(render(cfg, vec![1000, 500]), [750, 750]);
    let mut cfg = flat();
    cfg.mix.stereo = 100.;
    assert_eq!(render(cfg, vec![1000, 500]), [1250, 250]);
    let mut cfg = flat();
    cfg.curve.gain = 12.;
    let y = render(cfg, vec![20000, 10000]);
    assert_eq!(y[0], 32767);
    assert!((y[1] - 16384).abs() <= 1);
}
#[test]
fn reverb_has_delayed_energy_and_seek_drops_history() {
    let mut cfg = flat();
    cfg.reverb = true;
    cfg.room = [0.7, 0.1, 0.3, 0.5, 0.6, 0.5, 0.6];
    let mut x = vec![0i16; 48000];
    x[0] = 22000;
    let bus = Arc::new(Bus::default());
    bus.publish(cfg).unwrap();
    let mut output = wrap(Box::new(SamplesBuffer::new(2, 48000, x)), bus);
    assert_eq!(output.next(), Some(8800));
    assert!(output.by_ref().skip(3800).take(6000).any(|v| v != 0));
    output.try_seek(Duration::from_millis(150)).unwrap();
    assert!(output.all(|v| v == 0));
}
#[test]
fn tempo_changes_duration_preserves_pitch_and_channel_alignment() {
    for speed in [0.5, 0.83, 1.25, 1.5, 2.] {
        let mut cfg = flat();
        cfg.mix.tempo = true;
        cfg.mix.speed = speed;
        let y = render(cfg, signal(440., 48000));
        assert!(
            (y.len() as f64 - 96000. / speed).abs() < 3.,
            "{speed} {}",
            y.len()
        );
        assert!(y.chunks_exact(2).all(|pair| pair[0] == pair[1]));
        let crossings = y.windows(3).filter(|x| x[0] <= 0 && x[2] > 0).count() / 2;
        let hz = crossings as f64 * 96000. / y.len() as f64;
        assert!((hz - 440.).abs() < 6., "speed {speed} pitch {hz}");
    }
}
#[test]
fn tempo_handles_partial_hops_and_midstream_changes() {
    for frames in [1, 10, 383, 384, 768, 769, 1400, 2000] {
        for speed in [0.5, 0.99, 1.01, 2.0] {
            let mut cfg = flat();
            cfg.mix.tempo = true;
            cfg.mix.speed = speed;
            let out = render(cfg, signal(220., frames));
            assert!((out.len() as f64 - 2. * frames as f64 / speed).abs() < 3.);
        }
    }
    let bus = Arc::new(Bus::default());
    let mut source = wrap(
        Box::new(SamplesBuffer::new(2, 48000, signal(440., 48000))),
        bus.clone(),
    );
    for speed in [1.0, 0.5, 1.0, 2.0, 1.0] {
        let mut cfg = flat();
        cfg.mix.tempo = true;
        cfg.mix.speed = speed;
        bus.publish(cfg).unwrap();
        assert_eq!(source.by_ref().take(6000).count(), 6000);
    }
    source.try_seek(Duration::from_millis(250)).unwrap();
    assert_eq!(source.count(), 72000);
}
